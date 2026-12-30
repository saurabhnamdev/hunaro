import uuid
from datetime import timedelta

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

from .validators import (
    normalize_phone,
    validate_google_review_url,
    validate_gstin,
    validate_upi_id,
)


class ShopType(models.Model):
    name = models.CharField(max_length=60, unique=True)
    name_hi = models.CharField(max_length=60, blank=True)
    icon = models.CharField(max_length=8, default="🏪")
    sort = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["sort", "name"]

    def __str__(self):
        return self.name


class TemplateCategory(models.Model):
    """Ready-made category, copied into each new shop of this type."""

    shop_type = models.ForeignKey(ShopType, models.CASCADE, related_name="categories")
    parent = models.ForeignKey("self", models.CASCADE, null=True, blank=True, related_name="children")
    name = models.CharField(max_length=80)
    name_hi = models.CharField(max_length=80, blank=True)
    icon = models.CharField(max_length=8, blank=True)
    sort = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["shop_type", "parent", "name"],
                name="uniq_template_category",
                nulls_distinct=False,
            )
        ]


class TemplateProduct(models.Model):
    """Ready-made product a shopkeeper can add with one tap."""

    category = models.ForeignKey(TemplateCategory, models.CASCADE, related_name="products")
    name = models.CharField(max_length=120)
    name_hi = models.CharField(max_length=120, blank=True)
    unit = models.CharField(max_length=10, default="pcs")
    sort = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort", "id"]


class Plan(models.Model):
    name = models.CharField(max_length=60, unique=True)
    description = models.CharField(max_length=200, blank=True)
    price = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(0)])
    duration_days = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(3660)])
    sms_per_month = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["price", "id"]


class PlatformSettings(models.Model):
    app_name = models.CharField(max_length=60, default="Dukaan Saathi")
    support_phone = models.CharField(max_length=20, blank=True)
    grace_days = models.PositiveIntegerField(default=7, validators=[MaxValueValidator(90)])
    sms_enabled = models.BooleanField(default=True)
    announcement = models.CharField(max_length=300, blank=True)

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


class Shop(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=120)
    shop_type = models.ForeignKey(ShopType, models.PROTECT, related_name="shops")
    phone = models.CharField(max_length=15, blank=True)
    address = models.CharField(max_length=300, blank=True)
    city = models.CharField(max_length=80, blank=True)
    state = models.CharField(max_length=80, blank=True)
    pincode = models.CharField(max_length=6, blank=True)
    gst_enabled = models.BooleanField(default=False)
    gstin = models.CharField(max_length=15, blank=True, validators=[validate_gstin])
    prices_include_tax = models.BooleanField(default=True)
    round_off = models.BooleanField(default=True)
    upi_id = models.CharField(max_length=120, blank=True, validators=[validate_upi_id])
    google_review_url = models.URLField(
        max_length=500, blank=True, validators=[validate_google_review_url]
    )
    bill_footer = models.CharField(max_length=200, blank=True)
    low_stock_default = models.DecimalField(
        max_digits=10, decimal_places=3, default=5, validators=[MinValueValidator(0)]
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.name

    def access(self):
        """Subscription state: active, grace, expired or none."""
        ends_on = (
            self.subscriptions.filter(cancelled=False, starts_on__lte=timezone.localdate())
            .aggregate(end=models.Max("ends_on"))["end"]
        )
        return access_state(ends_on, PlatformSettings.load().grace_days)

    def current_subscription(self):
        today = timezone.localdate()
        return (
            self.subscriptions.filter(cancelled=False, starts_on__lte=today)
            .select_related("plan")
            .order_by("-ends_on")
            .first()
        )


def access_state(ends_on, grace_days):
    if ends_on is None:
        return {"status": "none", "ends_on": None, "write_until": None, "can_write": False}
    today = timezone.localdate()
    write_until = ends_on + timedelta(days=grace_days)
    if today <= ends_on:
        status = "active"
    elif today <= write_until:
        status = "grace"
    else:
        status = "expired"
    return {
        "status": status,
        "ends_on": ends_on.isoformat(),
        "write_until": write_until.isoformat(),
        "can_write": status in ("active", "grace"),
    }


class Subscription(models.Model):
    class Method(models.TextChoices):
        CASH = "cash"
        UPI = "upi"
        BANK = "bank"
        FREE = "free"

    shop = models.ForeignKey(Shop, models.CASCADE, related_name="subscriptions")
    plan = models.ForeignKey(Plan, models.PROTECT, related_name="subscriptions")
    starts_on = models.DateField()
    ends_on = models.DateField()
    amount = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(0)])
    method = models.CharField(max_length=10, choices=Method.choices, default=Method.CASH)
    reference = models.CharField(max_length=80, blank=True)
    cancelled = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    @classmethod
    def start(cls, shop, plan, amount=None, method=Method.CASH, reference=""):
        """Add a paid period, starting after any period that is still running."""
        Shop.objects.select_for_update().get(pk=shop.pk)
        today = timezone.localdate()
        last_end = (
            shop.subscriptions.filter(cancelled=False).aggregate(end=models.Max("ends_on"))["end"]
        )
        starts_on = last_end + timedelta(days=1) if last_end and last_end >= today else today
        return cls.objects.create(
            shop=shop,
            plan=plan,
            starts_on=starts_on,
            ends_on=starts_on + timedelta(days=plan.duration_days - 1),
            amount=plan.price if amount is None else amount,
            method=method,
            reference=reference,
        )


class UserManager(BaseUserManager):
    def create_user(self, phone, password, **extra):
        user = self.model(phone=normalize_phone(phone), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, phone, password, **extra):
        return self.create_user(phone, password, role=User.Role.ADMIN, **extra)


class User(AbstractBaseUser):
    class Role(models.TextChoices):
        ADMIN = "admin"
        OWNER = "owner"

    phone = models.CharField(max_length=10, unique=True)
    name = models.CharField(max_length=120)
    role = models.CharField(max_length=10, choices=Role.choices)
    shop = models.OneToOneField(Shop, models.CASCADE, null=True, blank=True, related_name="owner")
    is_active = models.BooleanField(default=True)
    # Raised to end every existing session of this user.
    token_version = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)

    USERNAME_FIELD = "phone"
    REQUIRED_FIELDS = ["name"]
    objects = UserManager()

    class Meta:
        constraints = [
            models.CheckConstraint(
                name="owner_has_shop",
                condition=models.Q(role="admin", shop__isnull=True)
                | models.Q(role="owner", shop__isnull=False),
            )
        ]

    def end_sessions(self):
        self.token_version += 1
        self.save(update_fields=["token_version"])


class ActivityLog(models.Model):
    """What the Super Admin changed, and when."""

    actor = models.ForeignKey(User, models.SET_NULL, null=True)
    shop = models.ForeignKey(Shop, models.CASCADE, null=True, blank=True)
    action = models.CharField(max_length=60)
    detail = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
