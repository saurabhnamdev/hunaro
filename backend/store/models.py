import uuid

from django.db import models

from core.models import Shop

UNITS = [
    "pcs", "kg", "g", "ltr", "ml", "pkt", "box", "dozen", "bottle",
    "strip", "pair", "set", "m", "bag", "roll",
]


class TenantModel(models.Model):
    """Base for all shop-owned rows. Tables also have row-level security."""

    shop = models.ForeignKey(Shop, models.CASCADE, related_name="+")

    class Meta:
        abstract = True


class SyncedModel(TenantModel):
    """Rows that are copied to the shop's devices."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    version = models.BigIntegerField(default=0)
    deleted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class ShopState(models.Model):
    """One counter per shop. Locking this row puts a shop's writes in order."""

    shop = models.OneToOneField(Shop, models.CASCADE, primary_key=True, related_name="+")
    version = models.BigIntegerField(default=0)


class Device(TenantModel):
    id = models.UUIDField(primary_key=True)
    code = models.CharField(max_length=3)
    label = models.CharField(max_length=80, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["shop", "code"], name="uniq_device_code")]


class Category(SyncedModel):
    parent = models.ForeignKey("self", models.SET_NULL, null=True, blank=True, related_name="children")
    name = models.CharField(max_length=80)
    name_hi = models.CharField(max_length=80, blank=True)
    icon = models.CharField(max_length=8, blank=True)
    sort = models.IntegerField(default=0)

    class Meta:
        indexes = [models.Index(fields=["shop", "version"], name="category_sync")]


class Product(SyncedModel):
    category = models.ForeignKey(Category, models.SET_NULL, null=True, blank=True, related_name="products")
    name = models.CharField(max_length=120)
    name_hi = models.CharField(max_length=120, blank=True)
    unit = models.CharField(max_length=10, default="pcs")
    barcode = models.CharField(max_length=40, blank=True)
    # Prices may be left empty so products can be added a little at a time.
    purchase_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    selling_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    hsn = models.CharField(max_length=8, blank=True)
    # False until a quantity is entered for the first time.
    track_stock = models.BooleanField(default=False)
    stock = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    low_stock_at = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    photo = models.CharField(max_length=200, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["shop", "version"], name="product_sync"),
            models.Index(fields=["shop", "barcode"], name="product_barcode"),
        ]


class Customer(SyncedModel):
    name = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=10)

    class Meta:
        indexes = [models.Index(fields=["shop", "version"], name="customer_sync")]
        constraints = [
            models.UniqueConstraint(
                fields=["shop", "phone"], condition=models.Q(deleted=False), name="uniq_customer_phone"
            )
        ]


class Sale(SyncedModel):
    class Status(models.TextChoices):
        DONE = "done"
        CANCELLED = "cancelled"

    class Payment(models.TextChoices):
        CASH = "cash"
        UPI = "upi"
        CARD = "card"
        OTHER = "other"

    device = models.ForeignKey(Device, models.PROTECT, null=True, related_name="+")
    number = models.CharField(max_length=16)
    sold_at = models.DateTimeField()
    customer = models.ForeignKey(Customer, models.SET_NULL, null=True, blank=True, related_name="sales")
    customer_name = models.CharField(max_length=120, blank=True)
    customer_phone = models.CharField(max_length=10, blank=True)
    subtotal = models.DecimalField(max_digits=14, decimal_places=2)
    discount_type = models.CharField(max_length=7, default="amount")
    discount_value = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    discount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    taxable = models.DecimalField(max_digits=14, decimal_places=2)
    tax = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    round_off = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=14, decimal_places=2)
    payment = models.CharField(max_length=10, choices=Payment.choices, default=Payment.CASH)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DONE)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    share_token = models.CharField(max_length=43, unique=True)
    # Tax settings at the time of sale, so old bills never change.
    gst_enabled = models.BooleanField(default=False)
    gstin = models.CharField(max_length=15, blank=True)
    prices_include_tax = models.BooleanField(default=True)

    class Meta:
        indexes = [
            models.Index(fields=["shop", "version"], name="sale_sync"),
            models.Index(fields=["shop", "sold_at"], name="sale_by_date"),
        ]
        constraints = [models.UniqueConstraint(fields=["shop", "number"], name="uniq_bill_number")]


class SaleItem(TenantModel):
    sale = models.ForeignKey(Sale, models.CASCADE, related_name="items")
    product = models.ForeignKey(Product, models.SET_NULL, null=True, blank=True, related_name="+")
    line = models.PositiveIntegerField()
    name = models.CharField(max_length=120)
    unit = models.CharField(max_length=10)
    hsn = models.CharField(max_length=8, blank=True)
    qty = models.DecimalField(max_digits=12, decimal_places=3)
    price = models.DecimalField(max_digits=12, decimal_places=2)
    cost_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    gross = models.DecimalField(max_digits=14, decimal_places=2)
    discount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    taxable = models.DecimalField(max_digits=14, decimal_places=2)
    tax = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=14, decimal_places=2)

    class Meta:
        ordering = ["line"]


class StockMovement(TenantModel):
    """Every stock change. Product.stock is always the sum of these."""

    class Reason(models.TextChoices):
        OPENING = "opening"
        PURCHASE = "purchase"
        COUNT = "count"
        DAMAGE = "damage"
        SALE = "sale"
        CANCEL = "cancel"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    product = models.ForeignKey(Product, models.CASCADE, related_name="movements")
    delta = models.DecimalField(max_digits=14, decimal_places=3)
    balance = models.DecimalField(max_digits=14, decimal_places=3)
    reason = models.CharField(max_length=10, choices=Reason.choices)
    sale = models.ForeignKey(Sale, models.SET_NULL, null=True, blank=True, related_name="movements")
    note = models.CharField(max_length=120, blank=True)
    happened_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["shop", "-created_at"], name="movement_recent")]


class SyncOp(TenantModel):
    """Result of each operation, so a repeated request changes nothing."""

    op_id = models.UUIDField()
    device = models.ForeignKey(Device, models.SET_NULL, null=True, related_name="+")
    type = models.CharField(max_length=30)
    result = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["shop", "op_id"], name="uniq_sync_op")]


class SmsMessage(TenantModel):
    class Status(models.TextChoices):
        QUEUED = "queued"
        SENDING = "sending"
        SENT = "sent"
        FAILED = "failed"
        # The provider did not answer in time. It may have been sent, so it is not repeated.
        UNKNOWN = "unknown"

    sale = models.ForeignKey(Sale, models.CASCADE, related_name="sms")
    phone = models.CharField(max_length=10)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED)
    attempts = models.PositiveIntegerField(default=0)
    error = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)


TENANT_TABLES = [
    "store_shopstate", "store_device", "store_category", "store_product", "store_customer",
    "store_sale", "store_saleitem", "store_stockmovement", "store_syncop", "store_smsmessage",
]
