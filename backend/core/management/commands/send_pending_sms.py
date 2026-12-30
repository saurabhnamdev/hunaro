import logging
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from store.sms import send_waiting, sms_available

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Send queued bill SMS. With --loop it keeps running."

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true")

    def handle(self, *args, **options):
        while True:
            try:
                if sms_available():
                    send_waiting()
            except Exception:
                if not options["loop"]:
                    raise
                logger.exception("Sending SMS failed; trying again shortly")
            if not options["loop"]:
                return
            close_old_connections()
            time.sleep(3)
