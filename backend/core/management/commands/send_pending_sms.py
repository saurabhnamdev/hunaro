from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from core.tenancy import bypass_transaction
from store.models import SmsMessage
from store.sms import send_message, sms_available


class Command(BaseCommand):
    help = "Retry bill SMS that could not be sent. Run every few minutes."

    def handle(self, *args, **options):
        if not sms_available():
            return
        now = timezone.now()
        with bypass_transaction():
            waiting = list(
                SmsMessage.objects.filter(
                    status="queued", created_at__lt=now - timedelta(minutes=1), created_at__gt=now - timedelta(days=1)
                ).values_list("shop_id", "pk")[:500]
            )
        for shop_id, pk in waiting:
            send_message(shop_id, pk)
