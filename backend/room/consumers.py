import asyncio
import json
import time

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.contrib.sessions.backends.db import SessionStore
from django.utils import timezone

from . import services
from .services import (  # noqa: F401  (re-exported for tests)
    clean_position,
    clean_track,
    state_event,
)

ROOM_NOT_FOUND = 4404
CONTROL_EVENTS = ('play_song', 'pause_song', 'seek_song')
QUEUE_EVENTS = ('next_song', 'queue_add', 'queue_remove', 'queue_move')
HOST_GRACE_SECONDS = 15

RATE_LIMIT_MESSAGES = 20
RATE_LIMIT_WINDOW = 5.0

# Keeps pending host-promotion tasks alive until they finish.
_background_tasks = set()

db = database_sync_to_async


@db
def session_exists(key):
    return SessionStore().exists(key)


def relayed(payload):
    return {'type': 'relay', 'payload': payload}


class RoomConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.room_code = self.scope['url_route']['kwargs']['room_code'].upper()
        self.room_group_name = f'room_{self.room_code}'
        self.joined = False
        self.recent_messages = []
        self.auth_key = None
        self.name = ''

        room = await db(services.get_room)(self.room_code)
        await self.accept()
        if room is None:
            await self.close(code=ROOM_NOT_FOUND)
            return

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await db(services.add_connection)(room, self.channel_name, self.session_key)
        self.joined = True

        await self.send_json({'type': 'welcome', 'you': self.member_id})
        await self.send_json({'type': 'room_updated', 'mode': room.mode})
        if room.current_track:
            await self.sync_song(state_event(room))
        await self.send_json(services.queue_event(room))
        await self.send_json({'type': 'chat_history', 'messages': room.chat})
        await self.broadcast_members()

    async def disconnect(self, close_code):
        if not self.joined:
            return
        self.joined = False

        await db(services.remove_connection)(self.channel_name, self.room_code)
        await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
        await self.broadcast_members()

        room = await db(services.get_room)(self.room_code)
        if room is not None and self.session_key and room.host == self.session_key:
            task = asyncio.create_task(self.promote_after_grace(room.host))
            _background_tasks.add(task)
            task.add_done_callback(_background_tasks.discard)

    async def promote_after_grace(self, old_host):
        # Wait so a host who just refreshes the page keeps the room.
        # shortcut: lost if the server restarts during the wait; a returning
        # host or the next connection then keeps things as they are.
        await asyncio.sleep(HOST_GRACE_SECONDS)
        room = await db(services.promote_if_host_gone)(self.room_code, old_host)
        if room is not None:
            await self.broadcast_members()

    @property
    def session_key(self):
        session = self.scope.get('session')
        cookie_key = session.session_key if session is not None else None
        return cookie_key or self.auth_key

    @property
    def member_id(self):
        return services.public_id(self.session_key or f'anon:{self.channel_name}')

    @property
    def display_name(self):
        return self.name or 'Listener'

    def rate_limited(self):
        now = time.monotonic()
        self.recent_messages = [t for t in self.recent_messages if now - t < RATE_LIMIT_WINDOW]
        if len(self.recent_messages) >= RATE_LIMIT_MESSAGES:
            return True
        self.recent_messages.append(now)
        return False

    async def send_json(self, data):
        await self.send(text_data=json.dumps(data))

    async def group(self, event):
        await self.channel_layer.group_send(self.room_group_name, event)

    async def broadcast_members(self):
        event = await db(services.members_for)(self.room_code)
        if event is not None:
            await self.group(relayed(event))

    async def broadcast_room(self, room, track_changed=True):
        if track_changed:
            await self.group(state_event(room))
        await self.group(relayed(services.queue_event(room)))

    async def receive(self, text_data=None, bytes_data=None):
        try:
            data = json.loads(text_data)
        except (TypeError, ValueError):
            return
        if not isinstance(data, dict):
            return

        event_type = data.get('type')
        if event_type == 'ping':
            await self.send_json({'type': 'pong'})
            return
        if self.rate_limited():
            return

        handler = getattr(self, f'on_{event_type}', None) if isinstance(event_type, str) else None
        if handler is not None:
            await handler(data)

    # --- identity -----------------------------------------------------------

    async def on_hello(self, data):
        """First message from the client: optional session (for browsers that
        block the cross-site cookie) and display name."""
        key = data.get('session')
        new_key = None
        if (not self.session_key and isinstance(key, str) and 0 < len(key) <= 64
                and await session_exists(key)):
            self.auth_key = new_key = key
        self.name = services.clean_text(data.get('name'), services.MAX_NAME_LENGTH)
        await db(services.update_connection)(self.channel_name, new_key, self.name)
        await self.send_json({'type': 'welcome', 'you': self.member_id})
        await self.broadcast_members()

    on_auth = on_hello  # older clients

    async def on_set_name(self, data):
        self.name = services.clean_text(data.get('name'), services.MAX_NAME_LENGTH)
        await db(services.update_connection)(self.channel_name, name=self.name)
        await self.broadcast_members()

    async def on_transfer_host(self, data):
        room = await db(services.transfer_host)(
            self.room_code, self.session_key, data.get('to'))
        if room is not None:
            await self.broadcast_members()

    # --- playback -----------------------------------------------------------

    async def controllable_room(self):
        room = await db(services.get_room)(self.room_code)
        if room is None:
            await self.close(code=ROOM_NOT_FOUND)
            return None
        return room if room.can_control(self.session_key) else None

    async def on_play_song(self, data):
        if await self.controllable_room() is None:
            return
        event_type = data['type']
        is_playing = event_type == 'play_song' or (
            event_type == 'seek_song' and bool(data.get('isPlaying')))
        replaces = data.get('replaces')
        room = await db(services.save_state)(
            self.room_code, clean_track(data.get('track')),
            clean_position(data.get('currentTime')), is_playing,
            replaces if isinstance(replaces, str) else None)
        if room is not None:
            await self.broadcast_room(room)

    on_pause_song = on_play_song
    on_seek_song = on_play_song

    async def on_next_song(self, data):
        if await self.controllable_room() is None:
            return
        replaces = data.get('replaces')
        room = await db(services.play_next)(
            self.room_code, replaces if isinstance(replaces, str) else None)
        if room is not None:
            await self.broadcast_room(room)

    async def on_queue_add(self, data):
        # One track, or a whole playlist/album in one message ("tracks").
        raw = data.get('tracks') if isinstance(data.get('tracks'), list) else [data.get('track')]
        tracks = [t for t in map(clean_track, raw[:services.QUEUE_LIMIT]) if t is not None]
        if not tracks or await self.controllable_room() is None:
            return
        room = await db(services.queue_add)(
            self.room_code, tracks, self.display_name, bool(data.get('next')))
        if room is not None:
            await self.broadcast_room(room, track_changed=False)

    async def on_queue_remove(self, data):
        if await self.controllable_room() is None:
            return
        room = await db(services.queue_remove)(self.room_code, data.get('id'))
        if room is not None:
            await self.broadcast_room(room, track_changed=False)

    async def on_queue_move(self, data):
        if await self.controllable_room() is None:
            return
        room = await db(services.queue_move)(self.room_code, data.get('id'), data.get('to'))
        if room is not None:
            await self.broadcast_room(room, track_changed=False)

    async def on_vote_skip(self, data):
        if not self.session_key:
            return
        room, skipped = await db(services.vote_skip)(self.room_code, self.member_id)
        if room is not None:
            await self.broadcast_room(room, track_changed=skipped)

    # --- social -------------------------------------------------------------

    async def on_chat(self, data):
        text = services.clean_text(data.get('text'), services.MAX_CHAT_LENGTH)
        if not text or not self.session_key:
            return
        message = await db(services.add_chat)(
            self.room_code, self.member_id, self.display_name, text)
        if message is not None:
            await self.group(relayed({'type': 'chat', 'message': message}))

    async def on_reaction(self, data):
        emoji = data.get('emoji')
        if emoji not in services.REACTIONS or not self.session_key:
            return
        await self.group(relayed({
            'type': 'reaction', 'emoji': emoji,
            'from': {'id': self.member_id, 'name': self.display_name}}))

    # --- group handlers -----------------------------------------------------

    async def sync_song(self, event):
        position = event['position']
        if event['isPlaying']:
            position += max(0.0, timezone.now().timestamp() - event['updatedAt'])
        await self.send_json({
            'type': 'sync_song',
            'track': event['track'],
            'currentTime': position,
            'isPlaying': event['isPlaying'],
        })

    async def relay(self, event):
        await self.send_json(event['payload'])

    async def room_updated(self, event):
        await self.send_json({'type': 'room_updated', 'mode': event['mode']})

    async def room_closed(self, event):
        await self.send_json({'type': 'room_closed'})
        await self.close(code=ROOM_NOT_FOUND)
