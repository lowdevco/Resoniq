import logging
from urllib.parse import urlsplit

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from resoniq.throttling import SafeScopedRateThrottle

from .models import Room, code_generator
from .serializers import CreateRoomSerializers, Roomserializers, UpdateRoomSerializers

logger = logging.getLogger(__name__)

SIMPLE_FORM_TYPES = frozenset({
    'application/x-www-form-urlencoded',
    'multipart/form-data',
    'text/plain',
})


def create_room(host, mode, attempts=5):
    for attempt in range(attempts):
        try:
            with transaction.atomic():
                return Room.objects.create(code=code_generator(), host=host, mode=mode)
        except IntegrityError:
            if attempt == attempts - 1 or Room.objects.filter(host=host).exists():
                raise


def normalize_code(code):
    return code.strip().upper() if isinstance(code, str) else None


def notify_room(code, event):
    channel_layer = get_channel_layer()
    if channel_layer is None:
        return
    try:
        async_to_sync(channel_layer.group_send)(f'room_{code}', event)
    except Exception:
        # DB mutation already committed; log rather than turning a Redis blip into 500.
        logger.exception("Failed to broadcast %s to room %s", event.get('type'), code)


def ensure_session(request):
    key = request.session.session_key
    if not key or not request.session.exists(key):
        request.session.create()
    else:
        # Mark accessed so HeaderSessionMiddleware echoes verified keys for WS fallback.
        request.session.accessed = True
    return request.session.session_key


def error(message, code):
    return Response({'error': message}, status=code)


def _origin_from_url(url):
    if not isinstance(url, str) or not url:
        return None
    parsed = urlsplit(url.strip())
    if not parsed.scheme or not parsed.netloc:
        return None
    return f'{parsed.scheme}://{parsed.netloc}'.rstrip('/').lower()


def _allowed_origins(request):
    allowed = {o.rstrip('/').lower() for o in settings.CORS_ALLOWED_ORIGINS}
    try:
        host = request.get_host()
    except Exception:
        host = ''
    if host:
        allowed.add(f'{request.scheme}://{host}'.lower())
    return allowed


def check_csrf(request):
    """Defend cookie-authenticated state-changing endpoints against cross-site form POSTs.

    DRF's SessionAuthentication skips CSRF for anonymous sessions, so with SameSite=None
    cookies we enforce Origin/Referer matching and reject origin-less cookie-only forms.
    """
    origin = request.headers.get('Origin')
    if origin is not None:
        parsed = _origin_from_url(origin)
        if not parsed or parsed not in _allowed_origins(request):
            return error('Cross-site request forbidden.', status.HTTP_403_FORBIDDEN)
        return None

    referer = request.headers.get('Referer')
    if referer is not None:
        parsed = _origin_from_url(referer)
        if not parsed or parsed not in _allowed_origins(request):
            return error('Cross-site request forbidden.', status.HTTP_403_FORBIDDEN)
        return None

    content_type = (request.content_type or '').split(';')[0].strip().lower()
    has_cookie = settings.SESSION_COOKIE_NAME in request.COOKIES
    has_header_key = bool(request.headers.get('X-Session-Key'))
    if content_type in SIMPLE_FORM_TYPES and has_cookie and not has_header_key:
        return error('Cross-site request forbidden.', status.HTTP_403_FORBIDDEN)
    return None


class CreateRoomView(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_create'

    def post(self, request, format=None):
        blocked = check_csrf(request)
        if blocked is not None:
            return blocked
        serializer = CreateRoomSerializers(data=request.data)
        if not serializer.is_valid():
            return error('Invalid room settings', status.HTTP_400_BAD_REQUEST)
        mode = serializer.validated_data.get('mode', Room.Mode.LISTENING)
        host = ensure_session(request)

        now = timezone.now()
        room = Room.objects.filter(host=host).first()
        if room is not None:
            room.mode = mode
            room.last_active_at = now
            room.save(update_fields=['mode', 'last_active_at'])
            notify_room(room.code, {'type': 'room_updated', 'mode': room.mode})
            created = False
        else:
            try:
                room = create_room(host, mode)
                created = True
            except IntegrityError:
                # Concurrent double-click POST by the same host: reuse the room created by the winner.
                room = Room.objects.filter(host=host).first()
                if room is None:
                    raise
                room.mode = mode
                room.last_active_at = now
                room.save(update_fields=['mode', 'last_active_at'])
                notify_room(room.code, {'type': 'room_updated', 'mode': room.mode})
                created = False

        request.session['room_code'] = room.code
        return Response(
            Roomserializers(room).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class GetRoomView(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_lookup'

    def get(self, request, format=None):
        code = normalize_code(request.GET.get('code'))
        if not code:
            return error('Code not provided', status.HTTP_400_BAD_REQUEST)

        room = Room.objects.filter(code=code).first()
        if room is None:
            return error('Room not found', status.HTTP_404_NOT_FOUND)

        # Guests arriving by link land here first; they need a session to control Open parties.
        session_key = ensure_session(request)
        data = Roomserializers(room).data
        data['is_host'] = session_key == room.host
        return Response(data, status=status.HTTP_200_OK)


class JoinRoomView(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_mutate'

    def post(self, request, format=None):
        blocked = check_csrf(request)
        if blocked is not None:
            return blocked
        code = normalize_code(request.data.get('code'))
        if not code:
            return error('Code not provided', status.HTTP_400_BAD_REQUEST)

        if not Room.objects.filter(code=code).exists():
            return error('Room not found', status.HTTP_404_NOT_FOUND)

        ensure_session(request)
        request.session['room_code'] = code
        return Response({'message': 'Room joined!', 'code': code}, status=status.HTTP_200_OK)


class UserInRoom(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_lookup'

    def get(self, request, format=None):
        key = request.session.session_key
        if not key or not request.session.exists(key):
            return Response({'code': None}, status=status.HTTP_200_OK)
        request.session.accessed = True
        return Response({'code': request.session.get('room_code')}, status=status.HTTP_200_OK)


class LeaveRoom(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_mutate'

    def post(self, request, format=None):
        blocked = check_csrf(request)
        if blocked is not None:
            return blocked

        raw_code = request.data.get('code') if hasattr(request.data, 'get') else None
        code = normalize_code(raw_code) or None

        session_key = request.session.session_key
        if session_key and request.session.exists(session_key):
            if code is None or request.session.get('room_code') == code:
                request.session.pop('room_code', None)
        else:
            session_key = None

        notify_code = None
        notify_event = None
        if session_key:
            from room.services import members_event, promote_next_host

            query = {'host': session_key}
            if code is not None:
                query['code'] = code

            with transaction.atomic():
                room = Room.objects.select_for_update().filter(**query).first()
                if room is not None:
                    # Hand the room to someone still listening; close it only if nobody is.
                    if promote_next_host(room):
                        notify_code = room.code
                        notify_event = {'type': 'relay', 'payload': members_event(room)}
                    else:
                        notify_code = room.code
                        room.delete()
                        notify_event = {'type': 'room_closed'}

        if notify_code and notify_event:
            notify_room(notify_code, notify_event)
        return Response({'message': 'Success'}, status=status.HTTP_200_OK)


class UpdateRoom(APIView):
    throttle_classes = [SafeScopedRateThrottle]
    throttle_scope = 'room_mutate'

    def patch(self, request, format=None):
        blocked = check_csrf(request)
        if blocked is not None:
            return blocked
        serializer = UpdateRoomSerializers(data=request.data)
        if not serializer.is_valid():
            return error('Invalid room settings', status.HTTP_400_BAD_REQUEST)

        code = normalize_code(serializer.validated_data['code'])
        with transaction.atomic():
            room = Room.objects.select_for_update().filter(code=code).first()
            if room is None:
                return error('Room not found', status.HTTP_404_NOT_FOUND)

            if not request.session.session_key or room.host != request.session.session_key:
                return error('You are not the host of this room.', status.HTTP_403_FORBIDDEN)

            room.mode = serializer.validated_data.get('mode', room.mode)
            room.last_active_at = timezone.now()
            room.save(update_fields=['mode', 'last_active_at'])

        notify_room(room.code, {'type': 'room_updated', 'mode': room.mode})
        return Response(Roomserializers(room).data, status=status.HTTP_200_OK)


class Health(APIView):
    authentication_classes = []

    def get(self, request, format=None):
        response = Response({'status': 'ok'}, status=status.HTTP_200_OK)
        response['Cache-Control'] = 'no-store'
        return response
