import logging

from django.core.cache import InvalidCacheBackendError, caches
from rest_framework.throttling import ScopedRateThrottle

logger = logging.getLogger(__name__)


class SafeScopedRateThrottle(ScopedRateThrottle):
    """Scoped rate throttle backed by the isolated 'throttle' cache alias.

    Fails open on cache outages so a transient Redis blip does not 500 every request.
    """

    def __init__(self):
        super().__init__()
        try:
            self.cache = caches['throttle']
        except InvalidCacheBackendError:
            self.cache = caches['default']

    def allow_request(self, request, view):
        try:
            return super().allow_request(request, view)
        except Exception:
            logger.warning("Throttle cache unavailable; allowing request", exc_info=True)
            return True
