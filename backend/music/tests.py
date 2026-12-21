from unittest.mock import patch

from django.core.cache import cache, caches
from django.test import TestCase
from rest_framework.throttling import ScopedRateThrottle

from . import views as music_views

SONG = {
    'videoId': 'abc',
    'title': 'Song',
    'artists': [{'name': 'Artist'}],
    'duration': '3:00',
    'thumbnails': [{'url': 'http://img', 'width': 120, 'height': 120}],
}


class SearchSongTests(TestCase):
    def setUp(self):
        cache.clear()
        caches['throttle'].clear()

    def test_errors_do_not_leak_exception_text(self):
        error = RuntimeError('secret internal detail')
        with patch('music.views.ytmusic.search', side_effect=error), \
                self.assertLogs('music.views', level='ERROR'):
            response = self.client.get('/music/search', {'q': 'hello'})
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('secret internal detail', response.content.decode())

    def test_results_are_cached(self):
        with patch('music.views.ytmusic.search', return_value=[SONG]) as search:
            first = self.client.get('/music/search', {'q': 'Hello'})
            second = self.client.get('/music/search', {'q': 'hello '})
        self.assertEqual(first.json(), second.json())
        self.assertEqual(first.json()[0]['videoId'], 'abc')
        search.assert_called_once()

    def test_query_length_is_limited(self):
        response = self.client.get('/music/search', {'q': 'x' * 201})
        self.assertEqual(response.status_code, 400)

    def test_search_is_rate_limited(self):
        with patch.dict(ScopedRateThrottle.THROTTLE_RATES, {'search': '2/min'}), \
                patch('music.views.ytmusic.search', return_value=[]):
            codes = [self.client.get('/music/search', {'q': f'q{i}'}).status_code
                     for i in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    def test_throttle_survives_default_cache_clear(self):
        with patch.dict(ScopedRateThrottle.THROTTLE_RATES, {'search': '1/min'}), \
                patch('music.views.ytmusic.search', return_value=[SONG]):
            self.assertEqual(self.client.get('/music/search', {'q': 'first'}).status_code, 200)
            cache.clear()  # simulates default cache eviction under /music/suggest load
            self.assertEqual(self.client.get('/music/search', {'q': 'second'}).status_code, 429)

    def test_search_collapses_whitespace_and_handles_null_dimensions(self):
        bad_thumb = {**SONG, 'videoId': 'nullw',
                     'thumbnails': [{'url': 'http://img', 'width': None, 'height': None}]}
        with patch('music.views.ytmusic.search', return_value=[bad_thumb, SONG]) as search:
            first = self.client.get('/music/search', {'q': 'foo   bar'}).json()
            second = self.client.get('/music/search', {'q': 'foo bar'}).json()
        self.assertEqual([s['videoId'] for s in first], ['nullw', 'abc'])
        self.assertEqual(first, second)
        search.assert_called_once()

    def test_empty_search_and_radio_use_short_ttl(self):
        with patch('music.views.ytmusic.search', return_value=[]), \
                patch('music.views.cache_set') as cset:
            self.assertEqual(self.client.get('/music/search', {'q': 'nothing'}).json(), [])
        self.assertEqual(cset.call_args.args[2], music_views.EMPTY_CACHE_SECONDS)

        with patch('music.views.ytmusic.get_watch_playlist', return_value={'tracks': []}), \
                patch('music.views.cache_set') as cset:
            self.assertEqual(self.client.get('/music/radio/seed1').json(), [])
        self.assertEqual(cset.call_args.args[2], music_views.EMPTY_CACHE_SECONDS)

    def test_upstream_busy_returns_503(self):
        with patch('music.views.ytmusic.search', side_effect=music_views.UpstreamBusyError), \
                self.assertLogs('music.views', level='WARNING'):
            self.assertEqual(self.client.get('/music/search', {'q': 'busy'}).status_code, 503)


ARTIST = {
    'name': 'Brandy',
    'description': 'Singer',
    'thumbnails': [{'url': 'http://artist'}],
    'songs': {'results': [{**SONG, 'album': {'name': 'Afro', 'id': 'MPRalb'}}]},
    'albums': {'results': [{'title': 'Afro', 'browseId': 'MPRalb', 'year': '2004',
                            'thumbnails': [{'url': 'http://cover'}]}]},
}
ALBUM = {
    'title': 'Afro', 'type': 'Album', 'year': '2004',
    'artists': [{'name': 'Brandy', 'id': 'UCbrandy'}],
    'thumbnails': [{'url': 'http://cover'}],
    'tracks': [{**SONG, 'thumbnails': None, 'album': 'Afro'},
               {**SONG, 'videoId': 'gone', 'isAvailable': False}],
}


class BrowseTests(TestCase):
    def setUp(self):
        cache.clear()
        caches['throttle'].clear()

    def test_search_links_artist_and_album(self):
        song = {**SONG, 'artists': [{'name': 'Artist', 'id': 'UCart'}],
                'album': {'name': 'Afro', 'id': 'MPRalb'}}
        with patch('music.views.ytmusic.search', return_value=[song]):
            track = self.client.get('/music/search', {'q': 'x'}).json()[0]
        self.assertEqual((track['artistId'], track['album'], track['albumId']),
                         ('UCart', 'Afro', 'MPRalb'))

    def test_artist_page(self):
        with patch('music.views.ytmusic.get_artist', return_value=ARTIST) as get:
            data = self.client.get('/music/artist/UCbrandy').json()
            self.client.get('/music/artist/UCbrandy')
        get.assert_called_once()
        self.assertEqual(data['name'], 'Brandy')
        self.assertEqual(data['songs'][0]['albumId'], 'MPRalb')
        self.assertEqual(data['albums'][0], {'id': 'MPRalb', 'title': 'Afro', 'year': '2004',
                                             'thumbnail': 'http://cover'})

    def test_album_tracks_use_album_art_and_skip_unavailable(self):
        with patch('music.views.ytmusic.get_album', return_value=ALBUM):
            data = self.client.get('/music/album/MPRalb').json()
        self.assertEqual(len(data['tracks']), 1)
        track = data['tracks'][0]
        self.assertEqual((track['thumbnail'], track['albumId'], data['artistId']),
                         ('http://cover', 'MPRalb', 'UCbrandy'))

    def test_bad_ids_are_rejected(self):
        self.assertEqual(self.client.get('/music/artist/bad%20id').status_code, 400)
        self.assertEqual(self.client.get('/music/artist/abc%0A').status_code, 400)
        self.assertEqual(self.client.get('/music/album/' + 'x' * 65).status_code, 400)

    def test_artist_handles_null_results_lists(self):
        payload = {'name': 'X', 'songs': {'results': None}, 'albums': {'results': None}}
        with patch('music.views.ytmusic.get_artist', return_value=payload):
            data = self.client.get('/music/artist/UCnull').json()
        self.assertEqual(data['songs'], [])
        self.assertEqual(data['albums'], [])

    def test_lyrics_found_and_missing(self):
        with patch('music.views.ytmusic.get_watch_playlist', return_value={'lyrics': 'MPLY'}), \
                patch('music.views.ytmusic.get_lyrics',
                      return_value={'lyrics': 'la la', 'source': 'Source: X'}):
            self.assertEqual(self.client.get('/music/lyrics/abc').json()['lyrics'], 'la la')
        with patch('music.views.ytmusic.get_watch_playlist', return_value={'lyrics': None}) as w:
            self.assertEqual(self.client.get('/music/lyrics/nolyr').status_code, 404)
            self.assertEqual(self.client.get('/music/lyrics/nolyr').status_code, 404)
        w.assert_called_once()

    def test_upstream_failure_is_503(self):
        with patch('music.views.ytmusic.get_album', side_effect=RuntimeError('x')), \
                self.assertLogs('music.views', level='ERROR'):
            self.assertEqual(self.client.get('/music/album/MPRalb').status_code, 503)


class SuggestTests(TestCase):
    def setUp(self):
        cache.clear()
        caches['throttle'].clear()

    def test_suggestions_are_normalised_and_cached(self):
        with patch('music.views.ytmusic.get_search_suggestions',
                   return_value=['ed sheeran', 'ed sheeran songs']) as get:
            first = self.client.get('/music/suggest', {'q': '  Ed   She '}).json()
            self.client.get('/music/suggest', {'q': 'ed she'})
        self.assertEqual(first, ['ed sheeran', 'ed sheeran songs'])
        get.assert_called_once_with('ed she')

    def test_empty_long_or_failing_queries_return_nothing(self):
        self.assertEqual(self.client.get('/music/suggest').json(), [])
        self.assertEqual(self.client.get('/music/suggest', {'q': 'x' * 101}).json(), [])
        with patch('music.views.ytmusic.get_search_suggestions', side_effect=RuntimeError):
            response = self.client.get('/music/suggest', {'q': 'boom'})
        self.assertEqual((response.status_code, response.json()), (200, []))


class RadioTests(TestCase):
    def setUp(self):
        cache.clear()
        caches['throttle'].clear()

    def test_radio_drops_the_seed_and_reads_watch_fields(self):
        watch = {'tracks': [
            {'videoId': 'seed', 'title': 'Seed', 'artists': []},
            {'videoId': 'n1', 'title': 'Next', 'length': '3:10',
             'artists': [{'name': 'B', 'id': 'UCb'}],
             'thumbnail': [{'url': 'https://lh3.googleusercontent.com/x=w60-h60-l90-rj'}]},
        ]}
        with patch('music.views.ytmusic.get_watch_playlist', return_value=watch) as get:
            data = self.client.get('/music/radio/seed').json()
            self.client.get('/music/radio/seed')
        get.assert_called_once()
        self.assertEqual([t['videoId'] for t in data], ['n1'])
        self.assertEqual((data[0]['duration'], data[0]['artistId']), ('3:10', 'UCb'))
        self.assertIn('=w544-h544', data[0]['thumbnail'])
