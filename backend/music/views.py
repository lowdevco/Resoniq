import hashlib
import logging
import queue
import re
import threading
from functools import partial

import requests
from django.core.cache import cache
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from ytmusicapi import YTMusic

from resoniq.throttling import SafeScopedRateThrottle

logger = logging.getLogger(__name__)

YTMUSIC_TIMEOUT_SECONDS = 10
MAX_CONCURRENT_YTMUSIC = 6
SEMAPHORE_WAIT_SECONDS = 1.0


class UpstreamBusyError(Exception):
    pass


class _YTMusicPool:
    """Bounded pool of YTMusic clients (one requests.Session per in-flight call).

    Django ASGI runs each HTTP request in a short-lived thread, so a single shared
    requests.Session is not thread-safe while threading.local() would leak/churn a
    new session on every request. The pool reuses up to MAX_CONCURRENT_YTMUSIC
    clients and fails fast when saturated.
    """

    def __init__(self, size=MAX_CONCURRENT_YTMUSIC, timeout=YTMUSIC_TIMEOUT_SECONDS):
        self._size = size
        self._timeout = timeout
        self._available = queue.LifoQueue(maxsize=size)
        self._created = 0
        self._lock = threading.Lock()
        self._slots = threading.BoundedSemaphore(size)

    def _new_client(self):
        session = requests.Session()
        session.request = partial(session.request, timeout=self._timeout)
        return YTMusic(requests_session=session)

    def call(self, method_name, *args, **kwargs):
        # Allow unittest.mock.patch('music.views.ytmusic.<method>', ...) to intercept cleanly.
        if method_name in self.__dict__:
            return self.__dict__[method_name](*args, **kwargs)

        if not self._slots.acquire(timeout=SEMAPHORE_WAIT_SECONDS):
            raise UpstreamBusyError("Music upstream concurrency limit reached")

        client = None
        try:
            try:
                client = self._available.get_nowait()
            except queue.Empty:
                with self._lock:
                    if self._created < self._size:
                        self._created += 1
                        client = self._new_client()
                if client is None:
                    client = self._available.get(timeout=SEMAPHORE_WAIT_SECONDS)
            return getattr(client, method_name)(*args, **kwargs)
        finally:
            if client is not None:
                try:
                    self._available.put_nowait(client)
                except queue.Full:
                    pass
            self._slots.release()

    def search(self, *args, **kwargs):
        return self.call('search', *args, **kwargs)

    def get_artist(self, *args, **kwargs):
        return self.call('get_artist', *args, **kwargs)

    def get_album(self, *args, **kwargs):
        return self.call('get_album', *args, **kwargs)

    def get_watch_playlist(self, *args, **kwargs):
        return self.call('get_watch_playlist', *args, **kwargs)

    def get_lyrics(self, *args, **kwargs):
        return self.call('get_lyrics', *args, **kwargs)

    def get_search_suggestions(self, *args, **kwargs):
        return self.call('get_search_suggestions', *args, **kwargs)


ytmusic = _YTMusicPool()

MAX_QUERY_LENGTH = 200
CACHE_SECONDS = 10 * 60
EMPTY_CACHE_SECONDS = 60
BROWSE_CACHE_SECONDS = 60 * 60
LYRICS_CACHE_SECONDS = 24 * 60 * 60
ID_PATTERN = re.compile(r'[A-Za-z0-9_-]{1,64}')
NOT_FOUND = 'not-found'  # a plain string so it survives the cache


def cache_get(key):
    try:
        return cache.get(key)
    except Exception:
        logger.warning("Cache get failed for %s", key, exc_info=True)
        return None


def cache_set(key, value, ttl):
    try:
        cache.set(key, value, ttl)
    except Exception:
        logger.warning("Cache set failed for %s", key, exc_info=True)


def best_thumbnail(thumbnails):
    if not isinstance(thumbnails, list) or not thumbnails:
        return None
    last = thumbnails[-1]
    return last.get('url') if isinstance(last, dict) else None


def square_art(thumbnails):
    """Cover art, asking Google's image server for a sharper copy than the 120px default."""
    url = best_thumbnail(thumbnails)
    return re.sub(r'=w\d+-h\d+', '=w544-h544', url, count=1) if url else url


def format_track(song, thumbnail=None, album=None):
    """Flat track shape shared by search, artist and album pages."""
    artists = [a for a in (song.get('artists') or []) if isinstance(a, dict)]
    song_album = song.get('album')
    if isinstance(song_album, dict):
        album = {'name': song_album.get('name'), 'id': song_album.get('id')}
    track = {
        'videoId': song.get('videoId'),
        'title': song.get('title'),
        'artist': ', '.join(a['name'] for a in artists if a.get('name')),
        'artistId': next((a['id'] for a in artists if a.get('id')), None),
        'duration': song.get('duration') or song.get('length'),
        'thumbnail': square_art(song.get('thumbnails') or song.get('thumbnail')) or thumbnail,
    }
    if album:
        track['album'] = album.get('name')
        track['albumId'] = album.get('id')
    return track


def search_songs(query):
    results = ytmusic.call('search', query, filter="songs") or []

    seen_ids = set()
    songs = []

    for song in results:
        if not isinstance(song, dict):
            continue
        video_id = song.get("videoId")
        if not video_id or video_id in seen_ids:
            continue

        thumbnails = song.get("thumbnails")
        if not isinstance(thumbnails, list) or not thumbnails:
            continue

        best_thumb = thumbnails[-1]
        if not isinstance(best_thumb, dict):
            continue
        width = best_thumb.get("width")
        height = best_thumb.get("height")
        width = 1 if width is None else width
        height = 1 if not height else height

        # Official studio tracks have square album art (~1:1 aspect ratio)
        # Unofficial YouTube videos/mixes have 16:9 or 4:3 thumbnails.
        try:
            if abs(float(width) / float(height) - 1.0) > 0.1:
                continue
        except (TypeError, ValueError, ZeroDivisionError):
            continue

        if not best_thumb.get("url"):
            continue

        seen_ids.add(video_id)
        songs.append(format_track(song))

        if len(songs) >= 30:
            break

    return songs


def get_artist(artist_id):
    data = ytmusic.call('get_artist', artist_id) or {}

    def releases(section):
        items = (data.get(section) or {}).get('results') or []
        return [{
            'id': item.get('browseId'),
            'title': item.get('title'),
            'year': item.get('year'),
            'thumbnail': square_art(item.get('thumbnails')),
        } for item in items if isinstance(item, dict) and item.get('browseId')]

    song_items = (data.get('songs') or {}).get('results') or []
    return {
        'id': artist_id,
        'name': data.get('name'),
        'description': data.get('description'),
        'thumbnail': best_thumbnail(data.get('thumbnails')),
        'songs': [format_track(s) for s in song_items
                  if isinstance(s, dict) and s.get('videoId')],
        'albums': releases('albums'),
        'singles': releases('singles'),
    }


def get_album(album_id):
    data = ytmusic.call('get_album', album_id) or {}
    thumbnail = square_art(data.get('thumbnails'))
    artists = [a for a in (data.get('artists') or []) if isinstance(a, dict)]
    album = {'name': data.get('title'), 'id': album_id}
    return {
        'id': album_id,
        'title': data.get('title'),
        'type': data.get('type'),
        'year': data.get('year'),
        'description': data.get('description'),
        'artist': ', '.join(a['name'] for a in artists if a.get('name')),
        'artistId': next((a['id'] for a in artists if a.get('id')), None),
        'thumbnail': thumbnail,
        'tracks': [format_track(t, thumbnail, album) for t in (data.get('tracks') or [])
                   if isinstance(t, dict) and t.get('videoId') and t.get('isAvailable', True)],
    }


RADIO_SIZE = 25


def get_radio(video_id):
    """Songs YouTube Music would play after this one (its "radio"), minus the song itself."""
    data = ytmusic.call('get_watch_playlist', video_id, limit=RADIO_SIZE + 1) or {}
    tracks = data.get('tracks') or []
    return [format_track(t) for t in tracks
            if isinstance(t, dict) and t.get('videoId') and t['videoId'] != video_id][:RADIO_SIZE]


def get_lyrics(video_id):
    watch = ytmusic.call('get_watch_playlist', video_id) or {}
    browse_id = watch.get('lyrics')
    if not browse_id:
        return NOT_FOUND
    lyrics = ytmusic.call('get_lyrics', browse_id) or {}
    if not lyrics.get('lyrics'):
        return NOT_FOUND
    return {'lyrics': lyrics['lyrics'], 'source': lyrics.get('source')}


def unavailable(message):
    return Response({'error': message}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class SearchSong(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = "search"

    def get(self, request, format=None):
        query = ' '.join((request.GET.get("q") or "").split())

        if not query:
            return Response(
                {"error": "No search query provided"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if len(query) > MAX_QUERY_LENGTH:
            return Response(
                {"error": "Search query is too long"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        digest = hashlib.sha256(query.lower().encode()).hexdigest()
        cache_key = f"music-search:{digest}"
        songs = cache_get(cache_key)
        if songs is not None:
            return Response(songs)

        try:
            songs = search_songs(query)
        except UpstreamBusyError:
            logger.warning("Song search rejected: upstream busy")
            return unavailable("Search is busy right now. Please try again shortly.")
        except Exception:
            logger.exception("Song search failed for query %r", query)
            return unavailable("Search is temporarily unavailable. Please try again.")

        ttl = CACHE_SECONDS if songs else EMPTY_CACHE_SECONDS
        cache_set(cache_key, songs, ttl)
        return Response(songs)


MAX_SUGGEST_LENGTH = 100
SUGGEST_CACHE_SECONDS = 60 * 60


class SuggestView(APIView):
    """Search-as-you-type completions. Failures return an empty list: suggestions are optional."""
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = "suggest"

    def get(self, request, format=None):
        query = ' '.join((request.GET.get('q') or '').split()).lower()
        if not query or len(query) > MAX_SUGGEST_LENGTH:
            return Response([])
        cache_key = f"music-suggest:{hashlib.sha256(query.encode()).hexdigest()}"
        suggestions = cache_get(cache_key)
        if suggestions is None:
            try:
                raw = ytmusic.call('get_search_suggestions', query) or []
                suggestions = [s for s in raw if isinstance(s, str)][:8]
            except UpstreamBusyError:
                logger.warning("Suggestions skipped: upstream busy")
                return Response([])
            except Exception:
                logger.warning("Suggestions failed for %r", query, exc_info=True)
                return Response([])
            if suggestions:
                cache_set(cache_key, suggestions, SUGGEST_CACHE_SECONDS)
            else:
                cache_set(cache_key, suggestions, EMPTY_CACHE_SECONDS)
        return Response(suggestions)


class BrowseView(APIView):
    """Cached, validated lookup of one YouTube Music item by id."""
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = "browse"
    kind = ''
    loader = None
    ttl = BROWSE_CACHE_SECONDS

    def get(self, request, item_id, format=None):
        if not ID_PATTERN.fullmatch(item_id):
            return Response({'error': 'Invalid id'}, status=status.HTTP_400_BAD_REQUEST)

        cache_key = f'music-{self.kind}:{item_id}'
        data = cache_get(cache_key)
        if data is None:
            try:
                data = type(self).loader(item_id)
            except UpstreamBusyError:
                logger.warning("Loading %s %s skipped: upstream busy", self.kind, item_id)
                return unavailable(f"{self.kind.capitalize()} lookup is busy. Please try again shortly.")
            except Exception:
                logger.exception("Loading %s %s failed", self.kind, item_id)
                return unavailable(f"Couldn't load this {self.kind}. Please try again.")
            ttl = EMPTY_CACHE_SECONDS if data == [] else self.ttl
            cache_set(cache_key, data, ttl)

        if data == NOT_FOUND:
            return Response({'error': f'No {self.kind} found'}, status=status.HTTP_404_NOT_FOUND)
        return Response(data)


class ArtistView(BrowseView):
    kind = 'artist'
    loader = get_artist


class AlbumView(BrowseView):
    kind = 'album'
    loader = get_album


class RadioView(BrowseView):
    kind = 'radio'
    loader = get_radio
    ttl = 6 * 60 * 60


class LyricsView(BrowseView):
    kind = 'lyrics'
    loader = get_lyrics
    ttl = LYRICS_CACHE_SECONDS
