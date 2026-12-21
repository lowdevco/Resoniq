import time

from django.apps import AppConfig
from django.db import OperationalError
from django.db.backends.signals import connection_created


def _configure_sqlite(sender, connection, **kwargs):
    if connection.vendor != 'sqlite':
        return
    name = str(connection.settings_dict.get('NAME') or '')
    if not name or name == ':memory:' or 'mode=memory' in name:
        return
    with connection.cursor() as cursor:
        cursor.execute('PRAGMA busy_timeout = 20000;')
        cursor.execute('PRAGMA synchronous = NORMAL;')
        row = cursor.execute('PRAGMA journal_mode;').fetchone()
        if row and str(row[0]).lower() == 'wal':
            return
        for attempt in range(3):
            try:
                cursor.execute('PRAGMA journal_mode = WAL;')
                break
            except OperationalError:
                if attempt == 2:
                    raise
                time.sleep(0.05 * (attempt + 1))


class ApiConfig(AppConfig):
    name = 'api'

    def ready(self):
        connection_created.connect(_configure_sqlite)
