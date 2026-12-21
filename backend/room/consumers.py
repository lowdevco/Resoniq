import asyncio
import json
import logging
import time

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.contrib.sessions.backends.db import SessionStore
from django.db import OperationalError
from django.utils import timezone

from . import services
from .services import (  # noqa: F401  (re-exported for tests)
    clean_position,
    clean_position_optional,
    clean_track,
    state_event,
)

ROOM_NOT_FOUND = 4404
ROOM_FULL = 4429
ROOM_BUSY = 4503
CONTROL_EVENTS = ('play_song', 'pause_song', 'seek_song')
QUEUE_EVENTS = ('next_song', 'queue_add', 'queue_remove', 'queue_move')
HOST_GRACE_SECONDS = 15

RATE_LIMIT_MESSAGES = 20
RATE_LIMIT_WINDOW = 5.0
PING_RATE_LIMIT_MESSAGES = 10
PING_RATE_LIMIT_WINDOW = 10.0
MAX_MESSAGE_BYTES = 64 * 1024
MAX_CONNECTIONS_PER_ROOM = 50
MAX_CONNECTIONS_PER_SESSION = 10
MAX_HELLO_AUTH_ATTEMPTS = 5
AUTH_REQUIRED_ERROR = {
    'type': 'error',
    'code': 'auth_required',
    'message': 'Enable cookies or site storage to chat, react, and vote to skip.',
}

logger = logging.getLogger(__name__)

HANDLERS = {
    'hello': 'on_hello',
    'auth': 'on_hello',  # older clients
    'set_name': 'on_set_name',
    'transfer_host': 'on_transfer_host',
    'play_song': 'on_play_song',
    'pause_song': 'on_pause_song',
    'seek_song': 'on_seek_song',
    'next_song': 'on_next_song',
    'queue_add': 'on_queue_add',
    'queue_remove': 'on_queue_remove',
    'queue_move': 'on_queue_move',
    'vote_skip': 'on_vote_skip',
    'chat': 'on_chat',
    'reaction': 'on_reaction',
}

# Keeps pending host-promotion tasks alive and lets reconnects cancel superseded ones.
_background_tasks = set()
_pending_promotions = {}

db = database_sync_to_async


@db
def session_exists(key):
    return services._retry_sqlite_lock(lambda: bool(key) and SessionStore().exists(key))


def relayed(payload):
    return {'type': 'relay', 'payload': payload}


def _cancel_pending_promotion(room_code, host_key):
    if not host_key:
        return
    task = _pending_promotions.pop((room_code, host_key), None)
    if task is not None and not task.done():
        task.cancel()


class RoomConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.room_code = self.scope['url_route']['kwargs']['room_code'].upper()
        self.room_group_name = f'room_{self.room_code}'
        self.joined = False
        self.recent_messages = []
        self.recent_pings = []
        self.cookie_key = None
        self.auth_key = None
        self.hello_auth_attempts = 0
        self.name = ''

        # Validate any session cookie against the DB: Channels' SessionMiddleware
        # only constructs SessionStore(key) without checking existence.
        session = self.scope.get('session')
        raw_cookie_key = session.session_key if session is not None else None
        if isinstance(raw_cookie_key, str) and 0 < len(raw_cookie_key) <= 64:
            try:
                if await session_exists(raw_cookie_key):
                    self.cookie_key = raw_cookie_key
            except OperationalError:
                logger.warning("Session lookup hit DB lock during WS connect", exc_info=True)

        await self.accept()

        try:
            room, add_status = await db(services.add_connection)(
                self.room_code, self.channel_name, self.session_key, '',
                MAX_CONNECTIONS_PER_ROOM, MAX_CONNECTIONS_PER_SESSION)
        except OperationalError:
            logger.exception("DB busy during WS connect to room %s", self.room_code)
            await self.close(code=ROOM_BUSY)
            return
        if add_status == 'not_found':
            await self.close(code=ROOM_NOT_FOUND)
            return
        if add_status == 'full':
            await self.close(code=ROOM_FULL)
            return

        _cancel_pending_promotion(self.room_code, self.session_key)
        try:
            await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        except Exception:
            await db(services.remove_connection)(self.channel_name, self.room_code)
            raise
        self.joined = True

        await self.send_json({
            'type': 'welcome',
            'you': self.member_id,
            'authenticated': bool(self.session_key),
        })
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

        room, members_payload, queue_payload = await db(services.remove_connection)(
            self.channel_name, self.room_code)
        await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
        if members_payload is not None:
            await self.group(relayed(members_payload))
        if queue_payload is not None:
            await self.group(relayed(queue_payload))

        if room is not None and self.session_key and room.host == self.session_key:
            key = (self.room_code, room.host)
            _cancel_pending_promotion(*key)
            task = asyncio.create_task(self.promote_after_grace(room.host))
            _pending_promotions[key] = task
            _background_tasks.add(task)
            task.add_done_callback(_background_tasks.discard)

    async def promote_after_grace(self, old_host):
        # Wait so a host who just refreshes the page keeps the room.
        # shortcut: lost if the server restarts during the wait; startup
        # cleanup_rooms --reset-connections clears orphaned DB rows.
        key = (self.room_code, old_host)
        current = asyncio.current_task()
        try:
            await asyncio.sleep(HOST_GRACE_SECONDS)
            if _pending_promotions.get(key) is not current:
                return
            room = await db(services.promote_if_host_gone)(self.room_code, old_host)
            if room is not None:
                await self.broadcast_members()
        except asyncio.CancelledError:
            return
        finally:
            if _pending_promotions.get(key) is current:
                _pending_promotions.pop(key, None)

    @property
    def session_key(self):
        return self.cookie_key or self.auth_key

    @property
    def member_id(self):
        return services.public_id(self.session_key or f'anon:{self.channel_name}')

    @property
    def display_name(self):
        return self.name or 'Listener'

    def _window_limited(self, timestamps, limit, window):
        now = time.monotonic()
        kept = [t for t in timestamps if now - t < window]
        if len(kept) >= limit:
            return True, kept
        kept.append(now)
        return False, kept

    def rate_limited(self):
        limited, self.recent_messages = self._window_limited(
            self.recent_messages, RATE_LIMIT_MESSAGES, RATE_LIMIT_WINDOW)
        return limited

    def ping_rate_limited(self):
        limited, self.recent_pings = self._window_limited(
            self.recent_pings, PING_RATE_LIMIT_MESSAGES, PING_RATE_LIMIT_WINDOW)
        return limited

    async def send_json(self, data):
        await self.send(text_data=json.dumps(data))

    async def group(self, event):
        await self.channel_layer.group_send(self.room_group_name, event)

    async def broadcast_members(self):
        event = await db(services.members_for)(self.room_code)
        if event is not None:
            await self.group(relayed(event))

    async def broadcast_room(self, room, track_changed=True, queue_changed=True):
        if track_changed:
            await self.group(state_event(room))
        if queue_changed:
            await self.group(relayed(services.queue_event(room)))

    async def receive(self, text_data=None, bytes_data=None):
        if not isinstance(text_data, str) or len(text_data) > MAX_MESSAGE_BYTES:
            return
        if len(text_data.encode('utf-8')) > MAX_MESSAGE_BYTES:
            return
        try:
            data = json.loads(text_data)
        except (TypeError, ValueError):
            return
        if not isinstance(data, dict):
            return

        event_type = data.get('type')
        if event_type == 'ping':
            if self.ping_rate_limited():
                return
            await self.send_json({'type': 'pong'})
            return
        if self.rate_limited():
            return

        handler_name = HANDLERS.get(event_type) if isinstance(event_type, str) else None
        if handler_name is not None:
            await getattr(self, handler_name)(data)

    # --- identity -----------------------------------------------------------

    async def on_hello(self, data):
        """First message from the client: optional session (for browsers that
        block the cross-site cookie) and display name."""
        key = data.get('session')
        new_key = None
        if (not self.session_key and self.hello_auth_attempts < MAX_HELLO_AUTH_ATTEMPTS
                and isinstance(key, str) and 0 < len(key) <= 64 and key.strip() == key):
            self.hello_auth_attempts += 1
            if await session_exists(key):
                self.auth_key = new_key = key
                _cancel_pending_promotion(self.room_code, new_key)
        self.name = services.clean_text(data.get('name'), services.MAX_NAME_LENGTH)
        await db(services.update_connection)(self.channel_name, new_key, self.name)
        await self.send_json({
            'type': 'welcome',
            'you': self.member_id,
            'authenticated': bool(self.session_key),
        })
        await self.broadcast_members()

    on_auth = on_hello  # older clients

    async def on_set_name(self, data):
        self.name = services.clean_text(data.get('name'), services.MAX_NAME_LENGTH)
        await db(services.update_connection)(self.channel_name, name=self.name)
        await self.broadcast_members()

    async def on_transfer_host(self, data):
        room, err = await db(services.transfer_host)(
            self.room_code, self.session_key, data.get('to'))
        if room is not None:
            await self.broadcast_members()
        elif err:
            await self.send_json({
                'type': 'error',
                'code': 'transfer_failed',
                'message': err,
            })

    # --- playback -----------------------------------------------------------

    async def controllable_room(self):
        room = await db(services.get_room)(self.room_code)
        if room is None:
            await self.close(code=ROOM_NOT_FOUND)
            return None
        if room.can_control(self.session_key):
            return room
        if room.mode == room.Mode.OPEN and not self.session_key:
            await self.send_json(AUTH_REQUIRED_ERROR)
        return None

    async def on_play_song(self, data):
        if await self.controllable_room() is None:
            return
        event_type = data['type']
        is_playing = event_type == 'play_song' or (
            event_type == 'seek_song' and bool(data.get('isPlaying')))
        replaces = data.get('replaces')
        room, queue_changed = await db(services.save_state)(
            self.room_code, clean_track(data.get('track')),
            clean_position_optional(data.get('currentTime')), is_playing,
            replaces if isinstance(replaces, str) else None)
        if room is not None:
            await self.broadcast_room(room, track_changed=True, queue_changed=queue_changed)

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
        if await self.controllable_room() is None:
            return
        # One track, or a whole playlist/album in one message ("tracks").
        raw = data.get('tracks') if isinstance(data.get('tracks'), list) else [data.get('track')]
        tracks = []
        extra_dropped = 0
        for item in raw[:services.QUEUE_LIMIT * 2]:
            cleaned = clean_track(item)
            if cleaned is not None:
                if len(tracks) < services.QUEUE_LIMIT:
                    tracks.append(cleaned)
                else:
                    extra_dropped += 1
        if len(raw) > services.QUEUE_LIMIT * 2:
            extra_dropped += len(raw) - services.QUEUE_LIMIT * 2
        if not tracks:
            return
        room, added_count, truncated = await db(services.queue_add)(
            self.room_code, tracks, self.display_name, bool(data.get('next')), self.member_id)
        if room is None:
            return
        if added_count > 0:
            await self.broadcast_room(room, track_changed=False)
        total_dropped = truncated + extra_dropped
        if added_count == 0:
            await self.send_json({
                'type': 'error',
                'code': 'queue_full',
                'message': f'Queue is full (max {services.QUEUE_LIMIT} tracks).',
            })
        elif total_dropped > 0:
            await self.send_json({
                'type': 'error',
                'code': 'queue_full',
                'message': f'Added {added_count} track(s); queue limit is {services.QUEUE_LIMIT}.',
            })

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
            await self.send_json(AUTH_REQUIRED_ERROR)
            return
        room, skipped = await db(services.vote_skip)(self.room_code, self.member_id)
        if room is not None:
            await self.broadcast_room(room, track_changed=skipped)

    # --- social -------------------------------------------------------------

    async def on_chat(self, data):
        text = services.clean_text(data.get('text'), services.MAX_CHAT_LENGTH)
        if not text:
            return
        if not self.session_key:
            await self.send_json(AUTH_REQUIRED_ERROR)
            return
        message = await db(services.add_chat)(
            self.room_code, self.member_id, self.display_name, text)
        if message is not None:
            await self.group(relayed({'type': 'chat', 'message': message}))

    async def on_reaction(self, data):
        emoji = data.get('emoji')
        if emoji not in services.REACTIONS:
            return
        if not self.session_key:
            await self.send_json(AUTH_REQUIRED_ERROR)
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
