import os
import tempfile
from pathlib import Path

os.environ["SMS_PROVIDER"] = "console"
from .settings import *  # noqa: F403

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
MEDIA_ROOT = Path(tempfile.mkdtemp(prefix="shopapp-test-"))
PUBLIC_BASE_URL = "https://bills.example.test"
HTTPS = True
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"none": {"class": "logging.NullHandler"}},
    "root": {"handlers": ["none"]},
    "loggers": {"django": {"handlers": ["none"], "propagate": False}},
}
