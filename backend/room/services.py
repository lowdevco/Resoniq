"""Room state changes. Everything here is synchronous DB code; the consumer
wraps it with database_sync_to_async. Edits to the JSON lists lock the room
row so concurrent guests can't overwrite each other's changes."""

import hashlib
import math
import random
import re
import secrets
import time
from urllib.parse import urlsplit

from django.db import IntegrityError, OperationalError, connection, transaction
from django.utils import timezone

from api.models import Room, RoomConnection

MAX_POSITION = 24 * 60 * 60
TRACK_FIELDS = ('videoId', 'title', 'artist', 'artistId', 'album', 'albumId', 'duration', 'thumbnail')
ID_FIELDS = ('videoId', 'artistId', 'albumId')
ID_PATTERN = re.compile(r'[A-Za-z0-9_-]{1,64}')
MAX_FIELD_LENGTH = 500
MAX_NAME_LENGTH = 32
MAX_CHAT_LENGTH = 300
QUEUE_LIMIT = 100
CHAT_HISTORY = 50
REACTIONS = ('🔥', '❤️', '😂', '👏', '🎉', '😮')


def _safe_thumbnail(url):
    if not isinstance(url, str):
        return None
    url = url.strip()[:MAX_FIELD_LENGTH]
    parsed = urlsplit(url)
    if parsed.scheme.lower() not in ('http', 'https') or not parsed.netloc:
        return None
    return url


def clean_track(track):
    if not isinstance(track, dict):
        return None
    video_id = track.get('videoId')
    if not isinstance(video_id, str) or not ID_PATTERN.fullmatch(video_id):
        return None
    cleaned = {}
    for field in TRACK_FIELDS:
        value = track.get(field)
        if value is None:
            continue
        if field == 'thumbnail':
            safe = _safe_thumbnail(value)
            if safe is not None:
                cleaned[field] = safe
        elif field in ID_FIELDS:
            if isinstance(value, str) and ID_PATTERN.fullmatch(value):
                cleaned[field] = value
        elif isinstance(value, (str, int, float)) and not isinstance(value, bool):
            cleaned[field] = str(value)[:MAX_FIELD_LENGTH]
    return cleaned if 'videoId' in cleaned else None


def clean_position(value):
    parsed = clean_position_optional(value)
    return 0.0 if parsed is None else parsed


def clean_position_optional(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value):
        return None
    return min(max(value, 0.0), MAX_POSITION)


def clean_text(value, limit):
    if not isinstance(value, str):
        return ''
    return ' '.join(value.split())[:limit]


def public_id(key):
    # Session keys are credentials; clients only ever see this hash.
    return hashlib.sha256(key.encode()).hexdigest()[:12] if key else ''


def member_key(connection):
    return connection.session_key or f'anon:{connection.channel_name}'


# --- events -----------------------------------------------------------------

def state_event(room):
    return {
        'type': 'sync_song',
        'track': room.current_track,
        'position': room.position,
        'isPlaying': room.is_playing,
        'updatedAt': room.state_updated_at.timestamp(),
    }


def queue_event(room):
    return {'type': 'queue_state', 'queue': room.queue, 'votes': len(room.skip_votes)}


def _retry_sqlite_lock(fn, attempts=5):
    for attempt in range(attempts):
        try:
            return fn()
        except OperationalError as exc:
            msg = str(exc).lower()
            if (connection.vendor != 'sqlite'
                    or ('locked' not in msg and 'busy' not in msg)
                    or attempt == attempts - 1):
                raise
            time.sleep(0.02 * (attempt + 1) + random.uniform(0, 0.02))


def members_event(room):
    members = {}
    for conn in room.connections.order_by('connected_at'):
        key = member_key(conn)
        member = members.setdefault(key, {
            'id': public_id(key),
            'name': 'Listener',
            'isHost': bool(conn.session_key) and conn.session_key == room.host,
            'authenticated': bool(conn.session_key),
        })
        if conn.display_name:
            member['name'] = conn.display_name
    return {'type': 'members', 'members': list(members.values()), 'hostId': public_id(room.host)}


# --- connections ------------------------------------------------------------

def get_room(code):
    return Room.objects.filter(code=code).first()


def add_connection(room_code, channel_name, session_key, name='',
                   max_per_room=None, max_per_session=None):
    """Atomically register a WebSocket connection against the room.

    Returns (room, status) where status is 'ok', 'not_found', or 'full'.
    """
    def _op():
        with transaction.atomic():
            room = _locked(room_code)
            if room is None:
                return None, 'not_found'
            if max_per_room is not None and room.connections.count() >= max_per_room:
                return None, 'full'
            if (session_key and max_per_session is not None
                    and room.connections.filter(session_key=session_key).count() >= max_per_session):
                return None, 'full'
            RoomConnection.objects.create(
                room=room, channel_name=channel_name, session_key=session_key or '',
                display_name=name)
            room.last_active_at = timezone.now()
            room.save(update_fields=['last_active_at'])
            return room, 'ok'

    return _retry_sqlite_lock(_op)


def update_connection(channel_name, session_key=None, name=None):
    fields = {}
    if session_key is not None:
        fields['session_key'] = session_key
    if name is not None:
        fields['display_name'] = name
    if fields:
        _retry_sqlite_lock(lambda: RoomConnection.objects.filter(channel_name=channel_name).update(**fields))


def remove_connection(channel_name, room_code):
    """Delete connection and prune the departing member's skip vote if they left completely.

    Returns (room, members_payload, queue_payload_or_none).
    """
    def _op():
        with transaction.atomic():
            conn = RoomConnection.objects.filter(channel_name=channel_name).first()
            departing_key = conn.session_key if conn is not None else ''
            if conn is not None:
                conn.delete()

            room = _locked(room_code)
            if room is None:
                return None, None, None

            room.last_active_at = timezone.now()
            update_fields = ['last_active_at']
            votes_changed = False
            if departing_key and not room.connections.filter(session_key=departing_key).exists():
                voter = public_id(departing_key)
                if voter in room.skip_votes:
                    room.skip_votes = [v for v in room.skip_votes if v != voter]
                    update_fields.append('skip_votes')
                    votes_changed = True
            room.save(update_fields=update_fields)
            return room, members_event(room), (queue_event(room) if votes_changed else None)

    return _retry_sqlite_lock(_op)


def members_for(code):
    room = get_room(code)
    return members_event(room) if room else None


def host_is_connected(room):
    return room.connections.filter(session_key=room.host).exists()


# --- host -------------------------------------------------------------------

def promote_next_host(room):
    """Hand the room to the longest-connected other member. Returns True if done."""
    candidates = (room.connections.exclude(session_key='').exclude(session_key=room.host)
                  .order_by('connected_at').values_list('session_key', flat=True))
    for candidate in dict.fromkeys(candidates):
        if set_host(room, candidate):
            return True
    return False


def set_host(room, session_key):
    try:
        with transaction.atomic():
            updated = Room.objects.filter(pk=room.pk).update(host=session_key)
    except IntegrityError:
        return False  # they already host another room
    if not updated:
        return False
    room.host = session_key
    return True


def transfer_host(code, current_host, target_id):
    """Returns (room, error_message)."""
    if not current_host or not isinstance(target_id, str):
        return None, None

    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None or room.host != current_host:
                return None, None
            for key in room.connections.exclude(session_key='').values_list('session_key', flat=True):
                if public_id(key) == target_id and key != current_host:
                    if set_host(room, key):
                        return room, None
                    return None, "That listener is already hosting another room."
        return None, None

    return _retry_sqlite_lock(_op)


def promote_if_host_gone(code, old_host):
    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None or room.host != old_host or host_is_connected(room):
                return None
            return room if promote_next_host(room) else None

    return _retry_sqlite_lock(_op)


# --- playback & queue -------------------------------------------------------

def _locked(code):
    return Room.objects.select_for_update().filter(code=code).first()


def _start_track(room, track, position=0.0, is_playing=True):
    """Returns True if skip_votes were cleared."""
    votes_cleared = False
    if track is not None:
        if (room.current_track or {}).get('videoId') != track['videoId']:
            votes_cleared = bool(room.skip_votes)
            room.skip_votes = []
        room.current_track = track
    room.position = position
    room.is_playing = is_playing
    room.state_updated_at = timezone.now()
    room.last_active_at = room.state_updated_at
    return votes_cleared


def _current_id(room):
    return (room.current_track or {}).get('videoId')


def save_state(code, track, position, is_playing, replaces=None):
    """Returns (room, queue_changed)."""
    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None:
                return None, False
            # Every client hits "track ended" at once; only the first may advance.
            # Also lets pause/seek reject stale commands from a previous track.
            if replaces is not None and _current_id(room) != replaces:
                return None, False
            if track is None and not room.current_track:
                return None, False
            track_changed = track is not None and _current_id(room) != track['videoId']
            pos = (0.0 if track_changed else room.position) if position is None else position
            votes_cleared = _start_track(room, track, pos, is_playing)
            room.save()
            return room, votes_cleared

    return _retry_sqlite_lock(_op)


def play_next(code, replaces=None):
    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None or not room.queue:
                return None
            if replaces is not None and _current_id(room) != replaces:
                return None
            item = room.queue.pop(0)
            _start_track(room, item['track'])
            room.skip_votes = []
            room.save()
            return room

    return _retry_sqlite_lock(_op)


def queue_add(code, tracks, added_by, play_next_up=False, added_by_id=''):
    """Returns (room, added_count, truncated_count)."""
    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None:
                return None, 0, 0
            remaining = max(0, QUEUE_LIMIT - len(room.queue))
            accepted = tracks[:remaining]
            truncated = max(0, len(tracks) - len(accepted))
            if not accepted:
                return room, 0, truncated
            items = [{
                'id': secrets.token_hex(4),
                'track': t,
                'addedBy': added_by,
                'addedById': added_by_id,
            } for t in accepted]
            room.queue = items + room.queue if play_next_up else room.queue + items
            room.last_active_at = timezone.now()
            room.save(update_fields=['queue', 'last_active_at'])
            return room, len(accepted), truncated

    return _retry_sqlite_lock(_op)


def queue_remove(code, item_id):
    if not isinstance(item_id, str):
        return None

    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None:
                return None
            before = len(room.queue)
            room.queue = [item for item in room.queue if item.get('id') != item_id]
            if len(room.queue) == before:
                return None
            if not room.queue:
                room.skip_votes = []
            room.last_active_at = timezone.now()
            room.save(update_fields=['queue', 'skip_votes', 'last_active_at'])
            return room

    return _retry_sqlite_lock(_op)


def queue_move(code, item_id, to_index):
    if not isinstance(item_id, str) or isinstance(to_index, bool) or not isinstance(to_index, int):
        return None

    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None:
                return None
            index = next((i for i, item in enumerate(room.queue) if item.get('id') == item_id), None)
            if index is None:
                return None
            item = room.queue.pop(index)
            room.queue.insert(min(max(to_index, 0), len(room.queue)), item)
            room.last_active_at = timezone.now()
            room.save(update_fields=['queue', 'last_active_at'])
            return room

    return _retry_sqlite_lock(_op)


def vote_skip(code, voter):
    """Returns (room, skipped). Skips once more than half of authenticated members voted."""
    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None or not room.queue or not room.current_track:
                return None, False
            if voter not in room.skip_votes:
                room.skip_votes.append(voter)
            # Only authenticated members can vote, so exclude anonymous connections from denominator.
            members = set(
                room.connections.exclude(session_key='').values_list('session_key', flat=True)
            )
            if members and len(room.skip_votes) * 2 > len(members):
                item = room.queue.pop(0)
                _start_track(room, item['track'])
                room.skip_votes = []
                room.save()
                return room, True
            room.last_active_at = timezone.now()
            room.save(update_fields=['skip_votes', 'last_active_at'])
            return room, False

    return _retry_sqlite_lock(_op)


# --- chat -------------------------------------------------------------------

def add_chat(code, sender_id, sender_name, text):
    message = {
        'id': secrets.token_hex(4),
        'from': {'id': sender_id, 'name': sender_name},
        'text': text,
        'ts': timezone.now().timestamp(),
    }

    def _op():
        with transaction.atomic():
            room = _locked(code)
            if room is None:
                return None
            room.chat = (room.chat + [message])[-CHAT_HISTORY:]
            room.last_active_at = timezone.now()
            room.save(update_fields=['chat', 'last_active_at'])
        return message

    return _retry_sqlite_lock(_op)
