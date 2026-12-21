from unittest.mock import AsyncMock, patch

from django.core.cache import caches
from django.contrib.sessions.models import Session
from django.test import TestCase

from .models import Room


class RoomListRemovedTests(TestCase):
    def test_room_list_endpoint_is_gone(self):
        self.assertEqual(self.client.get('/api/home/').status_code, 404)


class RoomApiTests(TestCase):
    def setUp(self):
        caches['throttle'].clear()

    def create(self, **body):
        body = {'mode': 'open', **body}
        return self.client.post('/api/create-room', body, content_type='application/json')

    def test_room_details_do_not_expose_host_session(self):
        code = self.create().json()['code']
        data = self.client.get('/api/get-room', {'code': code}).json()
        self.assertNotIn('host', data)
        self.assertTrue(data['is_host'])
        self.assertEqual(data['mode'], 'open')

    def test_codes_are_case_insensitive(self):
        code = self.create().json()['code']
        response = self.client.get('/api/get-room', {'code': code.lower()})
        self.assertEqual(response.status_code, 200)

    def test_invalid_mode_is_rejected(self):
        self.assertEqual(self.create(mode='chaos').status_code, 400)

    def test_only_host_can_update_mode(self):
        code = self.create(mode='listening').json()['code']
        other = self.client_class()
        response = other.patch('/api/update-room', {'code': code, 'mode': 'open'},
                               content_type='application/json')
        self.assertEqual(response.status_code, 403)
        response = self.client.patch('/api/update-room', {'code': code, 'mode': 'open'},
                                     content_type='application/json')
        self.assertEqual(response.json()['mode'], 'open')

    def test_code_collision_is_retried(self):
        Room.objects.create(code='AAAAAA', host='someone-else')
        with patch('api.views.code_generator', side_effect=['AAAAAA', 'BBBBBB']):
            response = self.create()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()['code'], 'BBBBBB')

    def test_create_room_concurrent_integrity_error_reuses_existing_room(self):
        existing = self.create(mode='listening').json()
        with patch('api.views.create_room') as create_mock:
            from django.db import IntegrityError
            create_mock.side_effect = IntegrityError('duplicate host')
            # Simulate the race where filter() missed before create_room raised.
            with patch('api.views.Room.objects.filter') as filter_mock:
                room_obj = Room.objects.get(code=existing['code'])
                filter_mock.return_value.first.side_effect = [None, room_obj]
                response = self.create(mode='open')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['code'], existing['code'])
        self.assertEqual(response.json()['mode'], 'open')

    def test_missing_and_invalid_room_do_not_create_sessions(self):
        before = Session.objects.count()
        self.assertEqual(self.client.get('/api/get-room').status_code, 400)
        self.assertEqual(self.client.get('/api/get-room', {'code': 'NOPE'}).status_code, 404)
        self.assertEqual(self.client.post('/api/join-room', {'code': 'NOPE'},
                                          content_type='application/json').status_code, 404)
        self.assertEqual(self.client.post('/api/create-room', {'mode': 'bad'},
                                          content_type='application/json').status_code, 400)
        self.assertEqual(self.client.get('/api/user-in-room').json(), {'code': None})
        self.assertEqual(Session.objects.count(), before)

    def test_cross_site_form_post_and_foreign_origin_are_rejected(self):
        code = self.create(mode='open').json()['code']

        # Foreign Origin header (e.g., cross-site form POST in modern browsers)
        res = self.client.post('/api/leave-room', headers={'Origin': 'https://evil.example'})
        self.assertEqual(res.status_code, 403)
        self.assertTrue(Room.objects.filter(code=code).exists())

        # Sandboxed iframe Origin: null
        res = self.client.post('/api/leave-room', headers={'Origin': 'null'})
        self.assertEqual(res.status_code, 403)

        # Foreign Referer header
        res = self.client.post('/api/leave-room', headers={'Referer': 'https://evil.example/page'})
        self.assertEqual(res.status_code, 403)

        # Cookie-only simple form POST with no Origin/Referer
        res = self.client.post('/api/leave-room', {'x': '1'})
        self.assertEqual(res.status_code, 403)
        self.assertTrue(Room.objects.filter(code=code).exists())

    def test_leave_room_survives_channel_layer_failure(self):
        code = self.create(mode='open').json()['code']
        with patch('api.views.get_channel_layer') as layer_mock, \
                self.assertLogs('api.views', level='ERROR'):
            layer_mock.return_value.group_send = AsyncMock(side_effect=RuntimeError('redis down'))
            res = self.client.post('/api/leave-room', content_type='application/json')
        self.assertEqual(res.status_code, 200)
        self.assertFalse(Room.objects.filter(code=code).exists())

    def test_leave_room_with_code_does_not_close_other_hosted_room(self):
        hosted_code = self.create(mode='open').json()['code']
        other_room = Room.objects.create(code='OTHER1', host='another-host')
        self.assertEqual(
            self.client.post('/api/join-room', {'code': other_room.code},
                             content_type='application/json').status_code,
            200,
        )

        # Leaving OTHER1 as a guest must NOT touch hosted_code.
        res = self.client.post('/api/leave-room', {'code': other_room.code},
                               content_type='application/json')
        self.assertEqual(res.status_code, 200)
        self.assertTrue(Room.objects.filter(code=hosted_code).exists())

        # Leaving another random code leaves session room_code intact when it doesn't match.
        self.client.post('/api/join-room', {'code': hosted_code}, content_type='application/json')
        self.client.post('/api/leave-room', {'code': 'NOPE99'}, content_type='application/json')
        self.assertEqual(self.client.get('/api/user-in-room').json()['code'], hosted_code)

        # Leaving hosted_code explicitly closes hosted_code.
        res = self.client.post('/api/leave-room', {'code': hosted_code},
                               content_type='application/json')
        self.assertEqual(res.status_code, 200)
        self.assertFalse(Room.objects.filter(code=hosted_code).exists())
        self.assertIsNone(self.client.get('/api/user-in-room').json()['code'])

    def test_create_room_is_rate_limited(self):
        from rest_framework.throttling import ScopedRateThrottle
        with patch.dict(ScopedRateThrottle.THROTTLE_RATES, {'room_create': '2/min'}):
            codes = [self.create().status_code for _ in range(3)]
        self.assertEqual(codes[:2], [201, 200])
        self.assertEqual(codes[2], 429)


class HealthTests(TestCase):
    def test_health_is_ok_without_a_session(self):
        response = self.client.get('/api/health')
        self.assertEqual(response.json(), {'status': 'ok'})
        self.assertNotIn('sessionid', response.cookies)

    def test_health_does_not_echo_bogus_session_header(self):
        response = self.client.get('/api/health', headers={'X-Session-Key': 'bogus-key'})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('X-Session-Key', response)


class HeaderSessionTests(TestCase):
    """Safari drops the cross-site cookie; the session must survive via header."""

    def setUp(self):
        caches['throttle'].clear()

    def test_host_is_recognised_by_header_without_cookie(self):
        response = self.client.post('/api/create-room', {'mode': 'listening'},
                                    content_type='application/json')
        key = response['X-Session-Key']
        code = response.json()['code']

        cookieless = self.client_class()
        data = cookieless.get('/api/get-room', {'code': code},
                              headers={'X-Session-Key': key}).json()
        self.assertTrue(data['is_host'])
        self.assertFalse(self.client_class().get('/api/get-room', {'code': code}).json()['is_host'])

    def test_empty_cookie_falls_back_to_session_header(self):
        response = self.client.post('/api/create-room', {'mode': 'listening'},
                                    content_type='application/json')
        key = response['X-Session-Key']
        code = response.json()['code']

        client = self.client_class()
        client.cookies['sessionid'] = ''
        data = client.get('/api/get-room', {'code': code},
                          headers={'X-Session-Key': key}).json()
        self.assertTrue(data['is_host'])

    def test_link_visitor_gets_a_session(self):
        code = self.client.post('/api/create-room', content_type='application/json').json()['code']
        response = self.client_class().get('/api/get-room', {'code': code})
        self.assertTrue(response['X-Session-Key'])
