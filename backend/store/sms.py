"""Sends bill links by SMS. Messages are saved first and sent after commit."""
import logging

import requests
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from core.models import PlatformSettings
from core.tenancy import tenant_transaction

from .models import SmsMessage

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 4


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
    response.raise_for_status()
    body = response.json()
    if body.get("type") != "success":
        raise ValueError(str(body.get("message") or "SMS provider refused the message"))


PROVIDERS = {"console": _send_console, "msg91": _send_msg91}


def send_message(shop_id, message_id):
    with tenant_transaction(shop_id):
        message = (
            SmsMessage.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("sale__shop")
            .filter(pk=message_id, status=SmsMessage.Status.QUEUED)
            .first()
        )
        if message is None:
            return
        message.attempts += 1
        try:
            PROVIDERS[settings.SMS_PROVIDER](message, message.sale)
        except (requests.RequestException, ValueError, KeyError) as error:
            logger.warning("SMS %s failed (attempt %s): %s", message.pk, message.attempts, error)
            message.error = type(error).__name__ + ": " + str(error)[:150]
            if message.attempts >= MAX_ATTEMPTS:
                message.status = SmsMessage.Status.FAILED
        else:
            message.status = SmsMessage.Status.SENT
            message.sent_at = timezone.now()
            message.error = ""
        message.save()


def send_after_commit(shop_id, message_id):
    transaction.on_commit(lambda: send_message(shop_id, message_id), robust=True)
