import re
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError

_REVIEW_HOSTS = re.compile(
    r"^(g\.page|g\.co|goo\.gl|maps\.app\.goo\.gl|(www\.|maps\.|search\.)?google\.(com|co\.in))$"
)


def normalize_phone(value):
    """Return a 10-digit Indian mobile number, or raise ValidationError."""
    digits = re.sub(r"[\s\-()+]", "", str(value or ""))
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if not re.fullmatch(r"[6-9][0-9]{9}", digits):
        raise ValidationError("Enter a valid 10-digit mobile number.")
    return digits


def validate_google_review_url(value):
    try:
        parts = urlsplit(value)
    except ValueError as error:
        raise ValidationError("This link is not valid.") from error
    if parts.scheme != "https" or not _REVIEW_HOSTS.match((parts.hostname or "").lower()):
        raise ValidationError("Paste the review link copied from Google (it starts with https://).")
    if parts.username or parts.password:
        raise ValidationError("This link is not valid.")


def validate_gstin(value):
    if not re.fullmatch(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]", value):
        raise ValidationError("Enter a valid 15-character GSTIN.")


def validate_upi_id(value):
    if not re.fullmatch(r"[A-Za-z0-9._\-]{2,256}@[A-Za-z][A-Za-z0-9.\-]{1,64}", value):
        raise ValidationError("Enter a valid UPI ID, for example name@bank.")
