from django.conf import settings

SESSION_HEADER = 'X-Session-Key'
MAX_KEY_LENGTH = 64


class HeaderSessionMiddleware:
    """Lets the session travel in a header when the browser blocks the
    cross-site session cookie (Safari, strict tracking protection).
    Must sit before SessionMiddleware."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        key = request.headers.get(SESSION_HEADER, '')
        cookie = settings.SESSION_COOKIE_NAME
        if key and len(key) <= MAX_KEY_LENGTH and not request.COOKIES.get(cookie):
            request.COOKIES[cookie] = key

        response = self.get_response(request)

        session = getattr(request, 'session', None)
        # Only echo once the view actually touched or created the session so endpoints
        # like /api/health don't reflect unvalidated bogus headers back to clients.
        if (session is not None and session.session_key
                and (session.modified or session.accessed)):
            response[SESSION_HEADER] = session.session_key
        return response
