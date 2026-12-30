"""Sends bill links by SMS.

Requests only save a message. The send_pending_sms command delivers them, so a
slow provider never holds up billing.
"""
import logging
from datetime import timedelta

import requests
from django.conf import settings
from django.utils import timezone
from urllib3.exceptions import MaxRetryError

from core.models import PlatformSettings
from core.tenancy import bypass_transaction, tenant_transaction

from .models import SmsMessage

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 4


class NotSent(Exception):
    """The message certainly did not go out."""

    def __init__(self, reason, retry):
        super().__init__(reason)
        self.retry = retry


def bill_url(sale):
    return f"{settings.PUBLIC_BASE_URL}/b/{sale.share_token}"


def sms_available():
    return settings.SMS_PROVIDER != "none" and PlatformSettings.load().sms_enabled


def sms_left(shop):
    subscription = shop.current_subscription()
    if not subscription:
        return 0
    month_start = timezone.localtime().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used = (
        SmsMessage.objects.filter(shop=shop, created_at__gte=month_start)
        .exclude(status=SmsMessage.Status.FAILED)
        .count()
    )
    return max(0, subscription.plan.sms_per_month - used)


def _send_console(message, sale):
    logger.info("SMS to %s: %s bill Rs %s %s", message.phone, sale.shop.name, sale.total, bill_url(sale))


def _send_msg91(message, sale):
    """MSG91 Flow API. The DLT template uses ##shop##, ##amount## and ##link##."""
    try:
        response = requests.post(
            "https://control.msg91.com/api/v5/flow/",
            headers={"authkey": settings.MSG91_AUTH_KEY},
            json={
                "template_id": settings.MSG91_TEMPLATE_ID,
                "recipients": [{
                    "mobiles": f"91{message.phone}",
                    "shop": sale.shop.name[:30],
                    "amount": str(sale.total),
                    "link": bill_url(sale),
                }],
            },
            timeout=8,
        )
    except requests.ConnectionError as error:
        # MaxRetryError means no connection was made. Anything else may have arrived.
        if isinstance(error, requests.ConnectTimeout) or (error.args and isinstance(error.args[0], MaxRetryError)):
            raise NotSent("Could not connect to the SMS provider", retry=True) from error
        raise
    if response.status_code == 429 or response.status_code >= 500:
        raise NotSent(f"SMS provider error {response.status_code}", retry=True)
    try:
        body = response.json()
    except ValueError:
        body = None
    if not response.ok or not isinstance(body, dict) or body.get("type") != "success":
        raise NotSent(f"SMS provider refused: {response.status_code} {str(body)[:120]}", retry=False)


PROVIDERS = {"console": _send_console, "msg91": _send_msg91}


def send_message(shop_id, message_id):
    """Deliver one message at most once. No transaction is open during the network call."""
    with tenant_transaction(shop_id):
        message = (
            SmsMessage.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("sale__shop")
            .filter(pk=message_id, status=SmsMessage.Status.QUEUED)
            .first()
        )
        if message is None:
            return
        message.status = SmsMessage.Status.SENDING
        message.attempts += 1
        message.save()
    try:
        PROVIDERS[settings.SMS_PROVIDER](message, message.sale)
    except NotSent as error:
        again = error.retry and message.attempts < MAX_ATTEMPTS
        message.status = SmsMessage.Status.QUEUED if again else SmsMessage.Status.FAILED
        message.error = str(error)[:200]
    except Exception as error:
        logger.exception("SMS %s may or may not have been sent", message.pk)
        message.status = SmsMessage.Status.UNKNOWN
        message.error = type(error).__name__
    else:
        message.status, message.sent_at, message.error = SmsMessage.Status.SENT, timezone.now(), ""
    with tenant_transaction(shop_id):
        message.save()


def send_waiting():
    """Send everything that is queued. Failed attempts wait longer each time."""
    now = timezone.now()
    with bypass_transaction():
        # A process that stopped half-way leaves "sending" behind. Never repeat those.
        SmsMessage.objects.filter(status="sending", created_at__lt=now - timedelta(minutes=30)).update(status="unknown")
        rows = SmsMessage.objects.filter(status="queued", created_at__gt=now - timedelta(days=1)).order_by("pk")
        waiting = [
            (m.shop_id, m.pk) for m in rows[:200]
            if m.attempts == 0 or m.created_at < now - timedelta(minutes=5 * m.attempts)
        ]
    for shop_id, pk in waiting:
        send_message(shop_id, pk)
    return len(waiting)
