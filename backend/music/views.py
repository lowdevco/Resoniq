import hashlib
import logging
import re

from django.core.cache import cache
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from ytmusicapi import YTMusic

logger = logging.getLogger(__name__)
ytmusic = YTMusic()

MAX_QUERY_LENGTH = 200
CACHE_SECONDS = 10 * 60
BROWSE_CACHE_SECONDS = 60 * 60
LYRICS_CACHE_SECONDS = 24 * 60 * 60
ID_PATTERN = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
NOT_FOUND = 'not-found'  # a plain string so it survives the cache


def best_thumbnail(thumbnails):
    return (thumbnails or [{}])[-1].get('url')


def square_art(thumbnails):
    """Cover art, asking Google's image server for a sharper copy than the 120px default."""
    url = best_thumbnail(thumbnails)
    return re.sub(r'=w\d+-h\d+', '=w544-h544', url, count=1) if url else url


def format_track(song, thumbnail=None, album=None):
    """Flat track shape shared by search, artist and album pages."""
    artists = song.get('artists') or []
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
    results = ytmusic.search(query, filter="songs")

    seen_ids = set()
    songs = []

    for song in results:
        video_id = song.get("videoId")
        if not video_id or video_id in seen_ids:
            continue

        thumbnails = song.get("thumbnails", [])
        if not thumbnails:
            continue

        best_thumb = thumbnails[-1]
        width = best_thumb.get("width", 1)
        height = best_thumb.get("height", 1) or 1

        # Official studio tracks have square album art (~1:1 aspect ratio)
        # Unofficial YouTube videos/mixes have 16:9 or 4:3 thumbnails.
        if abs(width / height - 1.0) > 0.1:
            continue

        if not best_thumb.get("url"):
            continue

        seen_ids.add(video_id)
        songs.append(format_track(song))

        if len(songs) >= 30:
            break

    return songs


def get_artist(artist_id):
    data = ytmusic.get_artist(artist_id)

    def releases(section):
        return [{
            'id': item.get('browseId'),
            'title': item.get('title'),
            'year': item.get('year'),
            'thumbnail': square_art(item.get('thumbnails')),
        } for item in (data.get(section) or {}).get('results', []) if item.get('browseId')]

    return {
        'id': artist_id,
        'name': data.get('name'),
        'description': data.get('description'),
        'thumbnail': best_thumbnail(data.get('thumbnails')),
        'songs': [format_track(s) for s in (data.get('songs') or {}).get('results', [])
                  if s.get('videoId')],
        'albums': releases('albums'),
        'singles': releases('singles'),
    }


def get_album(album_id):
    data = ytmusic.get_album(album_id)
    thumbnail = square_art(data.get('thumbnails'))
    artists = data.get('artists') or []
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
        'tracks': [format_track(t, thumbnail, album) for t in data.get('tracks') or []
                   if t.get('videoId') and t.get('isAvailable', True)],
    }


RADIO_SIZE = 25


def get_radio(video_id):
    """Songs YouTube Music would play after this one (its "radio"), minus the song itself."""
    tracks = ytmusic.get_watch_playlist(video_id, limit=RADIO_SIZE + 1).get('tracks') or []
    return [format_track(t) for t in tracks
            if t.get('videoId') and t['videoId'] != video_id][:RADIO_SIZE]


def get_lyrics(video_id):
    browse_id = ytmusic.get_watch_playlist(video_id).get('lyrics')
    if not browse_id:
        return NOT_FOUND
    lyrics = ytmusic.get_lyrics(browse_id) or {}
    if not lyrics.get('lyrics'):
        return NOT_FOUND
    return {'lyrics': lyrics['lyrics'], 'source': lyrics.get('source')}


def unavailable(message):
    return Response({'error': message}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class SearchSong(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "search"

    def get(self, request, format=None):
        query = (request.GET.get("q") or "").strip()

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
        songs = cache.get(cache_key)
        if songs is not None:
            return Response(songs)

        try:
            songs = search_songs(query)
        except Exception:
            logger.exception("Song search failed for query %r", query)
            return unavailable("Search is temporarily unavailable. Please try again.")

        cache.set(cache_key, songs, CACHE_SECONDS)
        return Response(songs)


MAX_SUGGEST_LENGTH = 100
SUGGEST_CACHE_SECONDS = 60 * 60


class SuggestView(APIView):
    """Search-as-you-type completions. Failures return an empty list: suggestions are optional."""
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "suggest"

    def get(self, request, format=None):
        query = ' '.join((request.GET.get('q') or '').split()).lower()
        if not query or len(query) > MAX_SUGGEST_LENGTH:
            return Response([])
        cache_key = f"music-suggest:{hashlib.sha256(query.encode()).hexdigest()}"
        suggestions = cache.get(cache_key)
        if suggestions is None:
            try:
                suggestions = [s for s in ytmusic.get_search_suggestions(query) if isinstance(s, str)][:8]
            except Exception:
                logger.warning("Suggestions failed for %r", query, exc_info=True)
                return Response([])
            cache.set(cache_key, suggestions, SUGGEST_CACHE_SECONDS)
        return Response(suggestions)


class BrowseView(APIView):
    """Cached, validated lookup of one YouTube Music item by id."""
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "browse"
    kind = ''
    loader = None
    ttl = BROWSE_CACHE_SECONDS

    def get(self, request, item_id, format=None):
        if not ID_PATTERN.match(item_id):
            return Response({'error': 'Invalid id'}, status=status.HTTP_400_BAD_REQUEST)

        cache_key = f'music-{self.kind}:{item_id}'
        data = cache.get(cache_key)
        if data is None:
            try:
                data = type(self).loader(item_id)
            except Exception:
                logger.exception("Loading %s %s failed", self.kind, item_id)
                return unavailable(f"Couldn't load this {self.kind}. Please try again.")
            cache.set(cache_key, data, self.ttl)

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
