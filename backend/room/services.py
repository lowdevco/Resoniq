"""Room state changes. Everything here is synchronous DB code; the consumer
wraps it with database_sync_to_async. Edits to the JSON lists lock the room
row so concurrent guests can't overwrite each other's changes."""

import hashlib
import math
import secrets

from django.db import IntegrityError, transaction
from django.utils import timezone

from api.models import Room, RoomConnection

MAX_POSITION = 24 * 60 * 60
TRACK_FIELDS = ('videoId', 'title', 'artist', 'artistId', 'album', 'albumId', 'duration', 'thumbnail')
MAX_FIELD_LENGTH = 500
MAX_NAME_LENGTH = 32
MAX_CHAT_LENGTH = 300
QUEUE_LIMIT = 100
CHAT_HISTORY = 50
REACTIONS = ('🔥', '❤️', '😂', '👏', '🎉', '😮')


def clean_track(track):
    if not isinstance(track, dict):
        return None
    video_id = track.get('videoId')
    if not isinstance(video_id, str) or not 0 < len(video_id) <= 32:
        return None
    cleaned = {}
    for field in TRACK_FIELDS:
        value = track.get(field)
        if value is not None:
            cleaned[field] = str(value)[:MAX_FIELD_LENGTH]
    return cleaned


def clean_position(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(value):
        return 0.0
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


def members_event(room):
    members = {}
    for connection in room.connections.order_by('connected_at'):
        key = member_key(connection)
        member = members.setdefault(key, {
            'id': public_id(key),
            'name': 'Listener',
            'isHost': connection.session_key == room.host,
        })
        if connection.display_name:
            member['name'] = connection.display_name
    return {'type': 'members', 'members': list(members.values()), 'hostId': public_id(room.host)}


# --- connections ------------------------------------------------------------

def get_room(code):
    return Room.objects.filter(code=code).first()


def add_connection(room, channel_name, session_key, name=''):
    RoomConnection.objects.create(
        room=room, channel_name=channel_name, session_key=session_key or '',
        display_name=name)
    Room.objects.filter(pk=room.pk).update(last_active_at=timezone.now())


def update_connection(channel_name, session_key=None, name=None):
    fields = {}
    if session_key is not None:
        fields['session_key'] = session_key
    if name is not None:
        fields['display_name'] = name
    RoomConnection.objects.filter(channel_name=channel_name).update(**fields)


def remove_connection(channel_name, room_code):
    RoomConnection.objects.filter(channel_name=channel_name).delete()
    Room.objects.filter(code=room_code).update(last_active_at=timezone.now())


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
            Room.objects.filter(pk=room.pk).update(host=session_key)
    except IntegrityError:
        return False  # they already host another room
    room.host = session_key
    return True


def transfer_host(code, current_host, target_id):
    room = get_room(code)
    if room is None or room.host != current_host:
        return None
    for key in room.connections.exclude(session_key='').values_list('session_key', flat=True):
        if public_id(key) == target_id and key != current_host:
            return room if set_host(room, key) else None
    return None


def promote_if_host_gone(code, old_host):
    room = get_room(code)
    if room is None or room.host != old_host or host_is_connected(room):
        return None
    return room if promote_next_host(room) else None


# --- playback & queue -------------------------------------------------------

def _locked(code):
    return Room.objects.select_for_update().filter(code=code).first()


def _start_track(room, track, position=0.0, is_playing=True):
    if track is not None:
        if (room.current_track or {}).get('videoId') != track['videoId']:
            room.skip_votes = []
        room.current_track = track
    room.position = position
    room.is_playing = is_playing
    room.state_updated_at = timezone.now()
    room.last_active_at = room.state_updated_at


def _current_id(room):
    return (room.current_track or {}).get('videoId')


def save_state(code, track, position, is_playing, replaces=None):
    with transaction.atomic():
        room = _locked(code)
        if room is None:
            return None
        # Every client hits "track ended" at once; only the first may advance.
        if replaces is not None and _current_id(room) != replaces:
            return None
        if track is None and not room.current_track:
            return None
        _start_track(room, track, position, is_playing)
        room.save()
        return room


def play_next(code, replaces=None):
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


def queue_add(code, tracks, added_by, play_next_up=False):
    with transaction.atomic():
        room = _locked(code)
        if room is None:
            return None
        tracks = tracks[:QUEUE_LIMIT - len(room.queue)]
        if not tracks:
            return None
        items = [{'id': secrets.token_hex(4), 'track': t, 'addedBy': added_by} for t in tracks]
        room.queue = items + room.queue if play_next_up else room.queue + items
        room.save(update_fields=['queue'])
        return room


def queue_remove(code, item_id):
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
        room.save(update_fields=['queue', 'skip_votes'])
        return room


def queue_move(code, item_id, to_index):
    with transaction.atomic():
        room = _locked(code)
        if room is None or not isinstance(to_index, int):
            return None
        index = next((i for i, item in enumerate(room.queue) if item.get('id') == item_id), None)
        if index is None:
            return None
        item = room.queue.pop(index)
        room.queue.insert(min(max(to_index, 0), len(room.queue)), item)
        room.save(update_fields=['queue'])
        return room


def vote_skip(code, voter):
    """Returns (room, skipped). Skips once more than half the members voted."""
    with transaction.atomic():
        room = _locked(code)
        if room is None or not room.queue or not room.current_track:
            return None, False
        if voter not in room.skip_votes:
            room.skip_votes.append(voter)
        members = {member_key(c) for c in room.connections.all()}
        if len(room.skip_votes) * 2 > len(members):
            item = room.queue.pop(0)
            _start_track(room, item['track'])
            room.skip_votes = []
            room.save()
            return room, True
        room.save(update_fields=['skip_votes'])
        return room, False


# --- chat -------------------------------------------------------------------

def add_chat(code, sender_id, sender_name, text):
    message = {
        'id': secrets.token_hex(4),
        'from': {'id': sender_id, 'name': sender_name},
        'text': text,
        'ts': timezone.now().timestamp(),
    }
    with transaction.atomic():
        room = _locked(code)
        if room is None:
            return None
        room.chat = (room.chat + [message])[-CHAT_HISTORY:]
        room.save(update_fields=['chat'])
    return message
