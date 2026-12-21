from datetime import timedelta

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from api.models import Room, RoomConnection


class Command(BaseCommand):
    help = "Delete rooms nobody is connected to and that have been idle for a while."

    def add_arguments(self, parser):
        parser.add_argument(
            '--hours', type=float, default=24,
            help="Delete empty rooms idle for longer than this (default: 24).")
        parser.add_argument(
            '--reset-connections', action='store_true',
            help="Forget all recorded WebSocket connections first. Only safe at "
                 "startup of a single-instance deployment, when none can be open.")
        parser.add_argument(
            '--stale-connection-hours', type=float, default=None,
            help="Optional: delete RoomConnection rows older than this many hours.")

    def handle(self, *args, hours, reset_connections, stale_connection_hours, **options):
        if reset_connections:
            deleted, _ = RoomConnection.objects.all().delete()
            self.stdout.write(f"Cleared {deleted} stale connection(s).")
        elif stale_connection_hours is not None:
            conn_cutoff = timezone.now() - timedelta(hours=stale_connection_hours)
            deleted, _ = RoomConnection.objects.filter(connected_at__lt=conn_cutoff).delete()
            self.stdout.write(f"Cleared {deleted} connection(s) older than {stale_connection_hours}h.")

        cutoff = timezone.now() - timedelta(hours=hours)
        stale = Room.objects.filter(last_active_at__lt=cutoff, connections__isnull=True)
        deleted, _ = stale.delete()
        self.stdout.write(f"Deleted {deleted} idle room record(s).")

        call_command('clearsessions')
        self.stdout.write("Cleared expired sessions.")
