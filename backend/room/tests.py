import asyncio
from datetime import timedelta
from io import StringIO
from unittest.mock import patch

from channels.db import database_sync_to_async
from channels.testing import WebsocketCommunicator
from django.conf import settings
from django.contrib.sessions.backends.db import SessionStore
from django.core.management import call_command
from django.test import Client, TestCase, TransactionTestCase
from django.utils import timezone

from api.models import Room, RoomConnection
from resoniq.asgi import application
from room import consumers

ORIGIN = settings.CORS_ALLOWED_ORIGINS[0]
TRACK = {'videoId': 'abc', 'title': 'Song', 'artist': 'A', 'thumbnail': 'http://img'}
OTHER_TRACK = {'videoId': 'xyz', 'title': 'Other'}


@database_sync_to_async
def make_session():
    session = SessionStore()
    session.create()
    return session.session_key


@database_sync_to_async
def make_room(host, **kwargs):
    return Room.objects.create(host=host, **kwargs)


@database_sync_to_async
def reload(room):
    room.refresh_from_db()
    return room


@database_sync_to_async
def set_mode(room, mode):
    Room.objects.filter(pk=room.pk).update(mode=mode)


@database_sync_to_async
def connection_count():
    return RoomConnection.objects.count()


async def connect(code, session_key=None, origin=ORIGIN):
    headers = [(b'origin', origin.encode())]
    if session_key:
        cookie = f'{settings.SESSION_COOKIE_NAME}={session_key}'
        headers.append((b'cookie', cookie.encode()))
    communicator = WebsocketCommunicator(application, f'/ws/room/{code}/', headers=headers)
    connected, _ = await communicator.connect()
    return communicator, connected


async def recv(ws, event_type, timeout=1):
    """Next message of the given type, skipping others."""
    while True:
        msg = await ws.receive_json_from(timeout=timeout)
        if msg['type'] == event_type:
            return msg


async def quiet(ws, event_type, timeout=0.2):
    """True if no message of this type arrives. (A timed-out receive would
    cancel the consumer, so wait with receive_nothing.)"""
    while not await ws.receive_nothing(timeout):
        if (await ws.receive_json_from())['type'] == event_type:
            return False
    return True


class RoomConsumerTests(TransactionTestCase):
    async def join(self, room, session_key=None, *others):
        ws, connected = await connect(room.code, session_key)
        self.assertTrue(connected)
        ws.you = (await recv(ws, 'welcome'))['you']
        await recv(ws, 'members')
        for other in others:
            await recv(other, 'members')
        return ws

    async def setup_room(self, **room_kwargs):
        host = await make_session()
        room = await make_room(host, **room_kwargs)
        host_ws = await self.join(room, host)
        guest_ws = await self.join(room, await make_session(), host_ws)
        return room, host_ws, guest_ws

    async def close_all(self, *sockets):
        for ws in sockets:
            await ws.disconnect()

    async def test_unknown_room_is_closed_with_not_found_code(self):
        ws, connected = await connect('NOPE')
        self.assertTrue(connected)
        self.assertEqual(await ws.receive_output(), {'type': 'websocket.close', 'code': 4404})

    async def test_foreign_origin_is_rejected(self):
        room = await make_room(await make_session())
        _, connected = await connect(room.code, origin='https://evil.example')
        self.assertFalse(connected)

    async def test_members_track_connections(self):
        room, host_ws, guest_ws = await self.setup_room()
        self.assertEqual(await connection_count(), 2)
        await guest_ws.disconnect()
        msg = await recv(host_ws, 'members')
        self.assertEqual([m['id'] for m in msg['members']], [host_ws.you])
        self.assertEqual(msg['hostId'], host_ws.you)
        self.assertEqual(await connection_count(), 1)
        await host_ws.disconnect()

    async def test_session_keys_are_never_sent(self):
        room, host_ws, guest_ws = await self.setup_room()
        await guest_ws.send_json_to({'type': 'hello', 'name': 'Sam'})
        msg = await recv(host_ws, 'members')
        self.assertNotIn(room.host, str(msg))
        self.assertIn('Sam', [m['name'] for m in msg['members']])
        await self.close_all(host_ws, guest_ws)

    async def test_host_controls_are_broadcast_and_saved(self):
        room, host_ws, guest_ws = await self.setup_room()
        await host_ws.send_json_to(
            {'type': 'play_song', 'track': TRACK, 'currentTime': 5, 'isPlaying': True})
        msg = await recv(guest_ws, 'sync_song')
        self.assertEqual(msg['track'], TRACK)
        self.assertTrue(msg['isPlaying'])
        self.assertGreaterEqual(msg['currentTime'], 5)

        room = await reload(room)
        self.assertEqual(room.current_track, TRACK)
        self.assertTrue(room.is_playing)
        await self.close_all(host_ws, guest_ws)

    async def test_track_payload_is_sanitized(self):
        room, host_ws, guest_ws = await self.setup_room()
        await host_ws.send_json_to({
            'type': 'play_song',
            'track': {**TRACK, 'evil': 'x' * 10_000, 'title': 'y' * 10_000},
            'currentTime': 'not a number',
        })
        msg = await recv(guest_ws, 'sync_song')
        self.assertNotIn('evil', msg['track'])
        self.assertEqual(len(msg['track']['title']), 500)
        self.assertLess(msg['currentTime'], 1)
        await self.close_all(host_ws, guest_ws)

    async def test_late_joiner_receives_current_position(self):
        host = await make_session()
        room = await make_room(
            host, current_track=TRACK, position=30, is_playing=True,
            state_updated_at=timezone.now() - timedelta(seconds=10))
        ws, _ = await connect(room.code, await make_session())
        self.assertEqual(
            (await recv(ws, 'room_updated')), {'type': 'room_updated', 'mode': 'listening'})
        msg = await recv(ws, 'sync_song')
        self.assertEqual(msg['track'], TRACK)
        self.assertAlmostEqual(msg['currentTime'], 40, delta=1)
        await ws.disconnect()

    async def test_paused_position_does_not_advance(self):
        room = await make_room(
            await make_session(), current_track=TRACK, position=30, is_playing=False,
            state_updated_at=timezone.now() - timedelta(seconds=10))
        ws, _ = await connect(room.code)
        msg = await recv(ws, 'sync_song')
        self.assertEqual(msg['currentTime'], 30)
        self.assertFalse(msg['isPlaying'])
        await ws.disconnect()

    async def test_listening_party_guest_cannot_control(self):
        room, host_ws, guest_ws = await self.setup_room(mode=Room.Mode.LISTENING)
        for event in ('play_song', 'pause_song', 'seek_song', 'next_song'):
            await guest_ws.send_json_to(
                {'type': event, 'track': OTHER_TRACK, 'currentTime': 99})
        await guest_ws.send_json_to({'type': 'queue_add', 'track': OTHER_TRACK})
        self.assertTrue(await host_ws.receive_nothing())
        await self.close_all(host_ws, guest_ws)

    async def test_open_party_guest_can_change_song_and_seek(self):
        room, host_ws, guest_ws = await self.setup_room(mode=Room.Mode.OPEN)
        await guest_ws.send_json_to(
            {'type': 'play_song', 'track': OTHER_TRACK, 'currentTime': 0, 'isPlaying': True})
        msg = await recv(host_ws, 'sync_song')
        self.assertEqual(msg['track'], OTHER_TRACK)
        self.assertTrue(msg['isPlaying'])

        await guest_ws.send_json_to(
            {'type': 'seek_song', 'currentTime': 42, 'isPlaying': False})
        msg = await recv(host_ws, 'sync_song')
        self.assertEqual(msg['track'], OTHER_TRACK)
        self.assertEqual(msg['currentTime'], 42)
        await self.close_all(host_ws, guest_ws)

    async def test_anonymous_client_cannot_control_open_party(self):
        host = await make_session()
        room = await make_room(host, mode=Room.Mode.OPEN, current_track=TRACK)
        host_ws = await self.join(room, host)
        anon_ws = await self.join(room, None, host_ws)
        await anon_ws.send_json_to({'type': 'seek_song', 'track': OTHER_TRACK})
        await anon_ws.send_json_to({'type': 'chat', 'text': 'hi'})
        self.assertTrue(await host_ws.receive_nothing())
        await self.close_all(host_ws, anon_ws)

    async def test_mode_change_takes_effect_immediately(self):
        room, host_ws, guest_ws = await self.setup_room(mode=Room.Mode.OPEN)
        await set_mode(room, Room.Mode.LISTENING)
        await guest_ws.send_json_to({'type': 'play_song', 'track': OTHER_TRACK})
        self.assertTrue(await host_ws.receive_nothing())
        await self.close_all(host_ws, guest_ws)

    async def test_flooding_is_rate_limited(self):
        room = await make_room(await make_session())
        ws = await self.join(room, room.host)
        for i in range(30):
            await ws.send_json_to({'type': 'seek_song', 'track': TRACK, 'currentTime': i})
        received = 0
        while not await quiet(ws, 'sync_song', timeout=0.3):
            received += 1
        self.assertEqual(received, consumers.RATE_LIMIT_MESSAGES)
        await ws.disconnect()

    async def test_host_leaving_alone_closes_room(self):
        client = Client()
        await database_sync_to_async(client.post)(
            '/api/create-room', {'mode': 'open'}, content_type='application/json')
        host_key = client.session.session_key
        room = await database_sync_to_async(Room.objects.get)(host=host_key)
        watcher = await self.join(room, None)  # anonymous: can't take over

        await database_sync_to_async(client.post)('/api/leave-room')
        self.assertEqual(await recv(watcher, 'room_closed'), {'type': 'room_closed'})
        self.assertEqual(await watcher.receive_output(), {'type': 'websocket.close', 'code': 4404})

    async def test_host_leaving_hands_room_to_next_listener(self):
        client = Client()
        await database_sync_to_async(client.post)(
            '/api/create-room', {'mode': 'listening'}, content_type='application/json')
        host_key = client.session.session_key
        room = await database_sync_to_async(Room.objects.get)(host=host_key)
        guest_ws = await self.join(room, await make_session())

        await database_sync_to_async(client.post)('/api/leave-room')
        msg = await recv(guest_ws, 'members')
        self.assertEqual(msg['hostId'], guest_ws.you)
        await guest_ws.send_json_to({'type': 'play_song', 'track': TRACK})
        self.assertEqual((await recv(guest_ws, 'sync_song'))['track'], TRACK)
        await guest_ws.disconnect()

    async def test_host_dropping_promotes_after_grace(self):
        with patch.object(consumers, 'HOST_GRACE_SECONDS', 0):
            room, host_ws, guest_ws = await self.setup_room()
            old_host = room.host
            await host_ws.disconnect()
            msg = await recv(guest_ws, 'members')
            while msg['hostId'] != guest_ws.you:
                msg = await recv(guest_ws, 'members')
        self.assertNotEqual((await reload(room)).host, old_host)
        await guest_ws.disconnect()

    async def test_host_refresh_keeps_room(self):
        with patch.object(consumers, 'HOST_GRACE_SECONDS', 0.3):
            room, host_ws, guest_ws = await self.setup_room()
            old_host = room.host
            await host_ws.disconnect()
            host_ws = await self.join(room, old_host, guest_ws)
            await asyncio.sleep(0.5)
        self.assertEqual((await reload(room)).host, old_host)
        await self.close_all(host_ws, guest_ws)

    async def test_host_can_transfer(self):
        room, host_ws, guest_ws = await self.setup_room()
        await guest_ws.send_json_to({'type': 'transfer_host', 'to': host_ws.you})
        self.assertTrue(await quiet(host_ws, 'members'))
        await host_ws.send_json_to({'type': 'transfer_host', 'to': guest_ws.you})
        self.assertEqual((await recv(guest_ws, 'members'))['hostId'], guest_ws.you)
        await host_ws.send_json_to({'type': 'play_song', 'track': TRACK})
        self.assertTrue(await quiet(guest_ws, 'sync_song'))
        await self.close_all(host_ws, guest_ws)

    async def test_mode_update_is_pushed_to_listeners(self):
        client = Client()
        await database_sync_to_async(client.post)(
            '/api/create-room', {'mode': 'listening'}, content_type='application/json')
        host_key = client.session.session_key
        room = await database_sync_to_async(Room.objects.get)(host=host_key)
        guest_ws = await self.join(room, await make_session())

        await database_sync_to_async(client.patch)(
            '/api/update-room', {'code': room.code, 'mode': 'open'},
            content_type='application/json')
        self.assertEqual(
            await recv(guest_ws, 'room_updated'), {'type': 'room_updated', 'mode': 'open'})
        await guest_ws.disconnect()

    async def test_malformed_messages_are_ignored(self):
        room = await make_room(await make_session())
        ws = await self.join(room, room.host)
        await ws.send_to(text_data='not json')
        await ws.send_to(text_data='[1, 2]')
        await ws.send_json_to({'type': '__init__'})
        await ws.send_json_to({'type': 7})
        self.assertTrue(await ws.receive_nothing())
        await ws.send_json_to({'type': 'ping'})
        self.assertEqual(await ws.receive_json_from(), {'type': 'pong'})
        await ws.disconnect()

    async def test_hello_session_grants_host_control_without_cookie(self):
        room = await make_room(await make_session())
        guest_ws = await self.join(room, await make_session())
        host_ws = await self.join(room, None, guest_ws)
        await host_ws.send_json_to({'type': 'hello', 'session': room.host, 'name': 'DJ'})
        self.assertEqual((await recv(guest_ws, 'members'))['hostId'],
                         (await recv(host_ws, 'welcome'))['you'])
        await host_ws.send_json_to({'type': 'play_song', 'track': TRACK})
        self.assertEqual((await recv(guest_ws, 'sync_song'))['track'], TRACK)
        await self.close_all(host_ws, guest_ws)

    async def test_hello_with_unknown_session_is_ignored(self):
        room = await make_room(await make_session(), mode=Room.Mode.OPEN)
        host_ws = await self.join(room, room.host)
        anon_ws = await self.join(room, None, host_ws)
        await anon_ws.send_json_to({'type': 'auth', 'session': 'made-up'})
        await anon_ws.send_json_to({'type': 'play_song', 'track': OTHER_TRACK})
        self.assertTrue(await quiet(host_ws, 'sync_song'))
        await self.close_all(host_ws, anon_ws)

    async def test_only_first_auto_advance_wins(self):
        room, host_ws, guest_ws = await self.setup_room(
            mode=Room.Mode.OPEN, current_track=TRACK)
        await host_ws.send_json_to(
            {'type': 'play_song', 'track': OTHER_TRACK, 'replaces': 'abc'})
        await guest_ws.send_json_to(
            {'type': 'play_song', 'track': {'videoId': 'late'}, 'replaces': 'abc'})
        self.assertEqual((await recv(guest_ws, 'sync_song'))['track'], OTHER_TRACK)
        self.assertTrue(await quiet(guest_ws, 'sync_song'))
        self.assertEqual((await reload(room)).current_track, OTHER_TRACK)
        await self.close_all(host_ws, guest_ws)

    async def test_queue_add_play_next_reorder_remove(self):
        room, host_ws, guest_ws = await self.setup_room(current_track=TRACK)
        third = {'videoId': 'q3', 'title': 'Third'}
        await host_ws.send_json_to({'type': 'queue_add', 'track': OTHER_TRACK})
        await recv(guest_ws, 'queue_state')
        await host_ws.send_json_to({'type': 'queue_add', 'track': third, 'next': True})
        queue = (await recv(guest_ws, 'queue_state'))['queue']
        self.assertEqual([i['track']['videoId'] for i in queue], ['q3', 'xyz'])

        await host_ws.send_json_to({'type': 'queue_move', 'id': queue[0]['id'], 'to': 1})
        queue = (await recv(guest_ws, 'queue_state'))['queue']
        self.assertEqual([i['track']['videoId'] for i in queue], ['xyz', 'q3'])

        await host_ws.send_json_to({'type': 'queue_remove', 'id': queue[1]['id']})
        queue = (await recv(guest_ws, 'queue_state'))['queue']
        self.assertEqual([i['track']['videoId'] for i in queue], ['xyz'])
        await self.close_all(host_ws, guest_ws)

    async def test_queue_add_many_keeps_order_and_limit(self):
        room, host_ws, guest_ws = await self.setup_room(current_track=TRACK)
        tracks = [{'videoId': f'v{i}', 'title': str(i)} for i in range(150)]
        await host_ws.send_json_to({'type': 'queue_add', 'tracks': tracks})
        queue = (await recv(guest_ws, 'queue_state'))['queue']
        self.assertEqual(len(queue), 100)
        self.assertEqual(queue[0]['track']['videoId'], 'v0')
        await host_ws.send_json_to({'type': 'queue_add', 'tracks': tracks[:1]})
        self.assertTrue(await quiet(guest_ws, 'queue_state'))
        await self.close_all(host_ws, guest_ws)

    async def test_next_song_plays_from_queue_once(self):
        room, host_ws, guest_ws = await self.setup_room(
            mode=Room.Mode.OPEN, current_track=TRACK)
        await host_ws.send_json_to({'type': 'queue_add', 'track': OTHER_TRACK})
        await recv(guest_ws, 'queue_state')
        for ws in (host_ws, guest_ws):
            await ws.send_json_to({'type': 'next_song', 'replaces': 'abc'})
        self.assertEqual((await recv(guest_ws, 'sync_song'))['track'], OTHER_TRACK)
        self.assertEqual((await recv(guest_ws, 'queue_state'))['queue'], [])
        self.assertTrue(await quiet(guest_ws, 'sync_song'))
        await self.close_all(host_ws, guest_ws)

    async def test_vote_skip_needs_majority(self):
        room, host_ws, guest_ws = await self.setup_room(current_track=TRACK)
        third_ws = await self.join(room, await make_session(), host_ws, guest_ws)
        await host_ws.send_json_to({'type': 'queue_add', 'track': OTHER_TRACK})
        await recv(host_ws, 'queue_state')

        await guest_ws.send_json_to({'type': 'vote_skip'})
        await guest_ws.send_json_to({'type': 'vote_skip'})  # double vote counts once
        self.assertEqual((await recv(host_ws, 'queue_state'))['votes'], 1)
        self.assertTrue(await quiet(host_ws, 'sync_song'))

        await third_ws.send_json_to({'type': 'vote_skip'})
        self.assertEqual((await recv(host_ws, 'sync_song'))['track'], OTHER_TRACK)
        self.assertEqual((await recv(host_ws, 'queue_state'))['votes'], 0)
        await self.close_all(host_ws, guest_ws, third_ws)

    async def test_chat_is_broadcast_and_kept_for_late_joiners(self):
        room, host_ws, guest_ws = await self.setup_room()
        await guest_ws.send_json_to({'type': 'hello', 'name': '  Sam  '})
        await guest_ws.send_json_to({'type': 'chat', 'text': '  hello   there ' + 'x' * 1000})
        msg = (await recv(host_ws, 'chat'))['message']
        self.assertEqual(msg['from'], {'id': guest_ws.you, 'name': 'Sam'})
        self.assertTrue(msg['text'].startswith('hello there x'))
        self.assertEqual(len(msg['text']), 300)

        late_ws, _ = await connect(room.code, await make_session())
        history = await recv(late_ws, 'chat_history')
        self.assertEqual([m['id'] for m in history['messages']], [msg['id']])
        await self.close_all(host_ws, guest_ws, late_ws)

    async def test_reactions_are_whitelisted(self):
        room, host_ws, guest_ws = await self.setup_room()
        await guest_ws.send_json_to({'type': 'reaction', 'emoji': '<script>'})
        self.assertTrue(await quiet(host_ws, 'reaction'))
        await guest_ws.send_json_to({'type': 'reaction', 'emoji': '🔥'})
        self.assertEqual((await recv(host_ws, 'reaction'))['emoji'], '🔥')
        await self.close_all(host_ws, guest_ws)


class CleanupRoomsTests(TestCase):
    def test_deletes_only_idle_empty_rooms(self):
        old = timezone.now() - timedelta(hours=48)
        idle = Room.objects.create(host='a', last_active_at=old)
        busy = Room.objects.create(host='b', last_active_at=old)
        fresh = Room.objects.create(host='c')
        RoomConnection.objects.create(room=busy, channel_name='x')

        call_command('cleanup_rooms', stdout=StringIO())
        remaining = set(Room.objects.values_list('pk', flat=True))
        self.assertEqual(remaining, {busy.pk, fresh.pk})
        self.assertFalse(Room.objects.filter(pk=idle.pk).exists())

    def test_reset_connections(self):
        room = Room.objects.create(host='a')
        RoomConnection.objects.create(room=room, channel_name='x')
        call_command('cleanup_rooms', '--reset-connections', stdout=StringIO())
        self.assertFalse(RoomConnection.objects.exists())
