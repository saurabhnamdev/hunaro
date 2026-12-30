"""Applies operations sent by shop devices and lists changes for them."""
import logging
from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DatabaseError, IntegrityError, InterfaceError, OperationalError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers

from core.api import PhoneField, first_message
from core.models import PlatformSettings

from .billing import Line, compute_bill
from .models import (
    UNITS,
    Category,
    Customer,
    Device,
    Product,
    Sale,
    SaleItem,
    ShopState,
    SmsMessage,
    StockMovement,
    SyncOp,
)

logger = logging.getLogger(__name__)

MAX_SMS_PER_BILL = 3
PULL_LIMIT = 500
PULL_SALES_DAYS = 30


class Rejected(Exception):
    """The operation can never succeed. The device keeps it for the owner to see."""

    def __init__(self, message, code="rejected"):
        super().__init__(message)
        self.message = message
        self.code = code


def next_version(shop):
    """Lock the shop's counter and return a new version number.

    The lock is held until commit, so versions become visible in order and
    stock updates of one shop never run at the same time.
    """
    state = ShopState.objects.select_for_update().get(shop=shop)
    state.version += 1
    state.save(update_fields=["version"])
    return state.version


def paise(value):
    return int((value * 100).to_integral_value())


def rupees(value):
    return Decimal(value) / 100


# ---- Input validation -------------------------------------------------------



class NameField(serializers.CharField):
    """One line of text."""

    def to_internal_value(self, data):
        return " ".join(super().to_internal_value(data).split())


MONEY = {"max_digits": 12, "decimal_places": 2, "min_value": Decimal(0)}
# Up to 99,99,999.999, which keeps every total inside its database column.
QTY = {"max_digits": 10, "decimal_places": 3}


class CategoryIn(serializers.Serializer):
    id = serializers.UUIDField()
    parent = serializers.UUIDField(allow_null=True, required=False)
    name = NameField(max_length=80, required=False)
    name_hi = NameField(max_length=80, allow_blank=True, required=False)
    icon = serializers.CharField(max_length=8, allow_blank=True, required=False)
    sort = serializers.IntegerField(required=False, min_value=0, max_value=1_000_000)


class ProductIn(serializers.Serializer):
    id = serializers.UUIDField()
    category = serializers.UUIDField(allow_null=True, required=False)
    name = NameField(max_length=120, required=False)
    name_hi = NameField(max_length=120, allow_blank=True, required=False)
    unit = serializers.ChoiceField(choices=UNITS, required=False)
    barcode = serializers.CharField(max_length=40, allow_blank=True, required=False)
    purchase_price = serializers.DecimalField(**MONEY, allow_null=True, required=False)
    selling_price = serializers.DecimalField(**MONEY, allow_null=True, required=False)
    tax_rate = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal(0), max_value=Decimal(100), required=False
    )
    hsn = serializers.RegexField(r"^\d{0,8}$", allow_blank=True, required=False)
    low_stock_at = serializers.DecimalField(
        **QTY, min_value=Decimal(0), allow_null=True, required=False
    )
    opening_stock = serializers.DecimalField(
        **QTY, min_value=Decimal(0), allow_null=True, required=False
    )


class StockIn(serializers.Serializer):
    id = serializers.UUIDField()
    product = serializers.UUIDField()
    delta = serializers.DecimalField(**QTY)
    reason = serializers.ChoiceField(choices=["purchase", "count", "damage"])
    note = serializers.CharField(max_length=120, allow_blank=True, required=False, default="")
    purchase_price = serializers.DecimalField(**MONEY, allow_null=True, required=False)
    at = serializers.DateTimeField()


class CustomerIn(serializers.Serializer):
    id = serializers.UUIDField()
    name = NameField(max_length=120, allow_blank=True, required=False, default="")
    phone = PhoneField()


class SaleItemIn(serializers.Serializer):
    product = serializers.UUIDField(allow_null=True, required=False, default=None)
    name = NameField(max_length=120)
    unit = serializers.ChoiceField(choices=UNITS, default="pcs")
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))
    price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal(0))
    tax_rate = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal(0), max_value=Decimal(100), default=Decimal(0)
    )


class SaleIn(serializers.Serializer):
    id = serializers.UUIDField()
    number = serializers.RegexField(r"^\d{4}-[A-Z]{1,3}-\d{5,6}$")
    share_token = serializers.RegexField(r"^[A-Za-z0-9_-]{22,43}$")
    sold_at = serializers.DateTimeField()
    customer_name = NameField(max_length=120, allow_blank=True, default="")
    customer_phone = PhoneField(allow_blank=True, default="")
    discount_type = serializers.ChoiceField(choices=["amount", "percent"], default="amount")
    discount_value = serializers.DecimalField(**MONEY, default=Decimal(0))
    payment = serializers.ChoiceField(choices=Sale.Payment.choices, default="cash")
    gst_enabled = serializers.BooleanField(default=False)
    prices_include_tax = serializers.BooleanField(default=True)
    round_off = serializers.BooleanField(default=True)
    total = serializers.DecimalField(max_digits=14, decimal_places=2)
    items = SaleItemIn(many=True, allow_empty=False, max_length=300)


class SaleRefIn(serializers.Serializer):
    id = serializers.UUIDField()


class SmsIn(serializers.Serializer):
    sale = serializers.UUIDField()
    phone = PhoneField()


# ---- Operations -------------------------------------------------------------


def _own(model, shop, pk, message="This item no longer exists."):
    row = model.objects.filter(shop=shop, pk=pk).first() if pk else None
    if row is None:
        raise Rejected(message, "not_found")
    return row


def move_stock(shop, product, delta, reason, version, at, sale=None, note="", pk=None):
    """Change stock and record why. The caller already holds the shop lock."""
    product.refresh_from_db(fields=["stock", "track_stock"])
    product.stock += delta
    if abs(product.stock) >= Decimal(10) ** 11:
        raise Rejected("The quantity is too large.")
    product.track_stock = True
    product.version = version
    product.save(update_fields=["stock", "track_stock", "version"])
    extra = {"id": pk} if pk else {}
    StockMovement.objects.create(
        shop=shop, product=product, delta=delta, balance=product.stock,
        reason=reason, sale=sale, note=note, happened_at=at, **extra,
    )


def save_category(ctx, data):
    shop = ctx["shop"]
    pk = data.pop("id")
    row = Category.objects.filter(shop=shop, pk=pk).first()
    if row is None:
        if not data.get("name"):
            raise Rejected("Enter a category name.")
        row = Category(id=pk, shop=shop)
    if "parent" in data:
        parent_id = data.pop("parent")
        parent = _own(Category, shop, parent_id, "The main category no longer exists.") if parent_id else None
        if parent and parent.deleted:
            parent = None  # deleted on another phone; keep the subcategory visible
        if parent and (parent.pk == row.pk or parent.parent_id):
            raise Rejected("A subcategory cannot contain another category.")
        if parent and Category.objects.filter(shop=shop, parent=row, deleted=False).exists():
            raise Rejected("Move its subcategories first.")
        row.parent = parent
    for key, value in data.items():
        setattr(row, key, value)
    row.deleted = False
    row.version = ctx["version"]
    row.save(force_insert=row._state.adding)


def delete_category(ctx, data):
    """Products and subcategories move up to the parent. Nothing else is deleted."""
    shop, version = ctx["shop"], ctx["version"]
    row = _own(Category, shop, data["id"])
    Product.objects.filter(shop=shop, category=row).update(category=row.parent_id, version=version)
    Category.objects.filter(shop=shop, parent=row).update(parent=None, version=version)
    row.deleted, row.version = True, version
    row.save(update_fields=["deleted", "version"])


def save_product(ctx, data):
    shop = ctx["shop"]
    pk = data.pop("id")
    opening = data.pop("opening_stock", None)
    row = Product.objects.filter(shop=shop, pk=pk).first()
    is_new = row is None
    if is_new:
        if not data.get("name"):
            raise Rejected("Enter the product name.")
        row = Product(id=pk, shop=shop)
    if "category" in data:
        category_id = data.pop("category")
        # A category deleted on another phone must not block saving the product.
        row.category = Category.objects.filter(shop=shop, pk=category_id, deleted=False).first()
    for key, value in data.items():
        setattr(row, key, value)
    row.deleted = False
    row.version = ctx["version"]
    row.save(force_insert=is_new)
    if is_new and opening is not None:
        move_stock(shop, row, opening, "opening", ctx["version"], timezone.now())


def delete_product(ctx, data):
    row = _own(Product, ctx["shop"], data["id"])
    row.deleted, row.version = True, ctx["version"]
    row.save(update_fields=["deleted", "version"])


def adjust_stock(ctx, data):
    product = _own(Product, ctx["shop"], data["product"])
    if data.get("purchase_price") is not None:
        product.purchase_price = data["purchase_price"]
        product.save(update_fields=["purchase_price"])
    move_stock(
        ctx["shop"], product, data["delta"], data["reason"], ctx["version"],
        min(data["at"], timezone.now()), note=data["note"], pk=data["id"],
    )


def save_customer(ctx, data):
    """Customers are unique by phone, even if two phones added the same person."""
    shop = ctx["shop"]
    row = Customer.objects.filter(shop=shop, pk=data["id"]).first()
    same_phone = Customer.objects.filter(shop=shop, phone=data["phone"]).order_by("deleted").first()
    if row and same_phone and row.pk != same_phone.pk and not same_phone.deleted:
        raise Rejected("Another customer already has this mobile number.")
    is_new = not (row or same_phone)
    row = row or same_phone or Customer(id=data["id"], shop=shop)
    row.phone = data["phone"]
    row.name = data["name"] or row.name
    row.deleted = False
    row.version = ctx["version"]
    row.save(force_insert=is_new)
    # May differ from the device's id when the phone number was already saved.
    return {"row_id": str(row.pk)}


def delete_customer(ctx, data):
    row = _own(Customer, ctx["shop"], data["id"])
    row.deleted, row.version = True, ctx["version"]
    row.save(update_fields=["deleted", "version"])


def financial_year(moment):
    """April to March in India: 15 May 2026 gives "2627"."""
    day = timezone.localtime(moment)
    start = day.year if day.month >= 4 else day.year - 1
    return f"{start % 100:02d}{(start + 1) % 100:02d}"


def _free_number(shop, device, year):
    prefix = f"{year}-{device.code}-"
    numbers = Sale.objects.filter(shop=shop, number__startswith=prefix).values_list("number", flat=True)
    last = max((int(number.rsplit("-", 1)[1]) for number in numbers), default=0)
    return f"{prefix}{last + 1:05d}"


def last_numbers(shop, device):
    """Highest bill number used by a device in each financial year."""
    result = {}
    rows = Sale.objects.filter(shop=shop, number__regex=rf"^\d{{4}}-{device.code}-").values_list(
        "number", flat=True
    )
    for number in rows:
        year, _, sequence = number.split("-")
        result[year] = max(result.get(year, 0), int(sequence))
    return result


def create_sale(ctx, data):
    shop, device, version = ctx["shop"], ctx["device"], ctx["version"]
    if Sale.objects.filter(shop=shop, pk=data["id"]).exists():
        # Same bill under a new operation id. The sale is already recorded.
        return {"number": Sale.objects.get(pk=data["id"]).number}

    sold_at = min(data["sold_at"], timezone.now())
    number = data["number"]
    if number.split("-")[1] != device.code or Sale.objects.filter(shop=shop, number=number).exists():
        number = _free_number(shop, device, financial_year(sold_at))

    items = data["items"]
    lines = [
        Line(price=paise(i["price"]), qty=int(i["qty"] * 1000), tax_bp=int(i["tax_rate"] * 100))
        for i in items
    ]
    bill = compute_bill(
        lines, data["discount_type"], paise(data["discount_value"]),
        data["gst_enabled"], data["prices_include_tax"], data["round_off"],
    )
    if rupees(bill.total) != data["total"]:
        logger.warning("Bill %s: device total %s, server total %s", data["id"], data["total"], rupees(bill.total))
    if bill.total >= 10**13:
        raise Rejected("The bill amount is too large.")

    customer = None
    if data["customer_phone"]:
        customer = (
            Customer.objects.filter(shop=shop, phone=data["customer_phone"]).order_by("deleted").first()
        )
        name = data["customer_name"]
        if customer is None:
            customer = Customer.objects.create(
                shop=shop, phone=data["customer_phone"], name=name, version=version
            )
        elif customer.deleted or (name and name != customer.name):
            customer.name, customer.deleted, customer.version = name or customer.name, False, version
            customer.save(update_fields=["name", "deleted", "version"])

    sale = Sale.objects.create(
        id=data["id"], shop=shop, device=device, version=version, number=number, sold_at=sold_at,
        customer=customer, customer_name=data["customer_name"] or (customer.name if customer else ""),
        customer_phone=data["customer_phone"], subtotal=rupees(bill.subtotal),
        discount_type=data["discount_type"], discount_value=data["discount_value"],
        discount=rupees(bill.discount), taxable=rupees(bill.taxable), tax=rupees(bill.tax),
        round_off=rupees(bill.round_off), total=rupees(bill.total), payment=data["payment"],
        share_token=data["share_token"], gst_enabled=data["gst_enabled"],
        gstin=shop.gstin if data["gst_enabled"] else "", prices_include_tax=data["prices_include_tax"],
    )
    products = {
        p.pk: p for p in Product.objects.filter(shop=shop, pk__in=[i["product"] for i in items if i["product"]])
    }
    rows = []
    for index, (item, line) in enumerate(zip(items, lines, strict=True), start=1):
        product = products.get(item["product"])
        rows.append(SaleItem(
            shop=shop, sale=sale, product=product, line=index, name=item["name"], unit=item["unit"],
            hsn=product.hsn if product else "", qty=item["qty"], price=item["price"],
            cost_price=product.purchase_price if product else None, gross=rupees(line.gross),
            discount=rupees(line.discount), tax_rate=item["tax_rate"] if data["gst_enabled"] else 0,
            taxable=rupees(line.taxable), tax=rupees(line.tax), total=rupees(line.total),
        ))
        if product and product.track_stock:
            move_stock(shop, product, -item["qty"], "sale", version, sold_at, sale=sale)
    SaleItem.objects.bulk_create(rows)
    return {"number": number}


def cancel_sale(ctx, data):
    shop, version = ctx["shop"], ctx["version"]
    sale = _own(Sale, shop, data["id"], "This bill was not found.")
    # Devices guess the new stock at once. Sending every product again corrects a wrong guess,
    # for example when the item was not being counted at the time of the sale.
    Product.objects.filter(shop=shop, pk__in=sale.items.values("product")).update(version=version)
    if sale.status == Sale.Status.CANCELLED:
        sale.version = version
        sale.save(update_fields=["version"])
        return
    now = timezone.now()
    sale.status, sale.cancelled_at, sale.version = Sale.Status.CANCELLED, now, version
    sale.save(update_fields=["status", "cancelled_at", "version"])
    for movement in sale.movements.filter(shop=shop, reason="sale").select_related("product"):
        move_stock(shop, movement.product, -movement.delta, "cancel", version, now, sale=sale)


def queue_sms(ctx, data):
    from .sms import sms_available, sms_left

    shop = ctx["shop"]
    sale = _own(Sale, shop, data["sale"], "This bill was not found.")
    if not sms_available():
        raise Rejected("SMS is not switched on. Share by WhatsApp or your phone's SMS.", "sms_off")
    if sms_left(shop) <= 0:
        raise Rejected("This month's SMS are finished. Share by WhatsApp instead.", "sms_limit")
    if SmsMessage.objects.filter(shop=shop, sale=sale).count() >= MAX_SMS_PER_BILL:
        raise Rejected("This bill was already sent 3 times.", "sms_repeat")
    SmsMessage.objects.create(shop=shop, sale=sale, phone=data["phone"])


OPERATIONS = {
    "category.save": (CategoryIn, save_category),
    "category.delete": (SaleRefIn, delete_category),
    "product.save": (ProductIn, save_product),
    "product.delete": (SaleRefIn, delete_product),
    "stock.adjust": (StockIn, adjust_stock),
    "customer.save": (CustomerIn, save_customer),
    "customer.delete": (SaleRefIn, delete_customer),
    "sale.create": (SaleIn, create_sale),
    "sale.cancel": (SaleRefIn, cancel_sale),
    "sms.send": (SmsIn, queue_sms),
}


class OpIn(serializers.Serializer):
    id = serializers.UUIDField()
    type = serializers.CharField(max_length=30)
    data = serializers.DictField()


class PushIn(serializers.Serializer):
    device = serializers.UUIDField()
    ops = OpIn(many=True, max_length=50)


def storable(text):
    """Drop characters PostgreSQL cannot store."""
    return text.replace("\x00", "").encode("utf-8", "ignore").decode()


def apply_operation(shop, device, op):
    """Run one operation once. Returns {status: ok|rejected, ...}."""
    # Taking the lock first means a parallel copy of this request waits here
    # and then finds the stored result below.
    version = next_version(shop)
    done = SyncOp.objects.filter(shop=shop, op_id=op["id"]).first()
    if done:
        return done.result
    try:
        with transaction.atomic():
            if op["type"] not in OPERATIONS:
                raise Rejected("Please update the app.", "unknown_operation")
            input_class, handler = OPERATIONS[op["type"]]
            payload = input_class(data=op["data"])
            payload.is_valid(raise_exception=True)
            ctx = {"shop": shop, "device": device, "version": version}
            extra = handler(ctx, payload.validated_data)
            result = {"status": "ok", **(extra if isinstance(extra, dict) else {})}
    except Rejected as error:
        result = {"status": "rejected", "code": error.code, "message": error.message}
    except serializers.ValidationError as error:
        result = {"status": "rejected", "code": "invalid", "message": first_message(error.detail)}
    except DjangoValidationError as error:
        result = {"status": "rejected", "code": "invalid", "message": error.messages[0]}
    except IntegrityError:
        logger.exception("Operation %s (%s) conflicts with existing data", op["id"], op["type"])
        result = {"status": "rejected", "code": "conflict", "message": "This entry clashes with existing data."}
    except DatabaseError as error:
        # Connection problems and deadlocks must be retried. Value problems are permanent.
        if isinstance(error, (OperationalError, InterfaceError)):
            raise
        logger.exception("Operation %s (%s) has an unusable value", op["id"], op["type"])
        result = {"status": "rejected", "code": "invalid", "message": "One of the values is not valid."}
    except Exception:
        # A fault in one operation must not block everything queued behind it.
        logger.exception("Operation %s (%s) failed", op["id"], op["type"])
        result = {"status": "rejected", "code": "error", "message": "Something went wrong. Please try again."}
    if "message" in result:
        result["message"] = storable(result["message"])
    SyncOp.objects.create(shop=shop, device=device, op_id=op["id"], type=op["type"], result=result)
    return result


# ---- Devices ----------------------------------------------------------------


def _letters(number):
    """1 = A, 26 = Z, 27 = AA, ..."""
    text = ""
    while number:
        number, remainder = divmod(number - 1, 26)
        text = chr(65 + remainder) + text
    return text


def register_device(shop, device_id, label):
    next_version(shop)  # lock, so two devices cannot get the same code
    device = Device.objects.filter(shop=shop, pk=device_id).first()
    if device is None:
        count = Device.objects.filter(shop=shop).count()
        if count >= 18278:  # ZZZ
            raise Rejected("Too many devices.")
        device = Device.objects.create(id=device_id, shop=shop, code=_letters(count + 1), label=label)
    return device


# ---- Pull -------------------------------------------------------------------


class CategoryOut(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "parent", "name", "name_hi", "icon", "sort", "deleted"]


class ProductOut(serializers.ModelSerializer):
    class Meta:
        model = Product
        fields = [
            "id", "category", "name", "name_hi", "unit", "barcode", "purchase_price", "selling_price",
            "tax_rate", "hsn", "track_stock", "stock", "low_stock_at", "photo", "deleted",
        ]


class CustomerOut(serializers.ModelSerializer):
    class Meta:
        model = Customer
        fields = ["id", "name", "phone", "deleted"]


class SaleItemOut(serializers.ModelSerializer):
    class Meta:
        model = SaleItem
        fields = [
            "product", "name", "unit", "hsn", "qty", "price", "gross", "discount", "tax_rate",
            "taxable", "tax", "total",
        ]


class SaleOut(serializers.ModelSerializer):
    items = SaleItemOut(many=True)

    class Meta:
        model = Sale
        fields = [
            "id", "number", "sold_at", "customer_name", "customer_phone", "subtotal", "discount_type",
            "discount_value", "discount", "taxable", "tax", "round_off", "total", "payment", "status",
            "cancelled_at", "share_token", "gst_enabled", "gstin", "prices_include_tax", "items",
        ]


def changes_since(shop, since):
    """Rows changed after a version, in pages that never split one version."""
    sources = {
        "categories": (Category.objects.filter(shop=shop), CategoryOut),
        "products": (Product.objects.filter(shop=shop), ProductOut),
        "customers": (Customer.objects.filter(shop=shop), CustomerOut),
        "sales": (
            Sale.objects.filter(shop=shop).prefetch_related("items"), SaleOut,
        ),
    }
    # Read the counter first: anything committed later is picked up next time.
    cursor = ShopState.objects.get(shop=shop).version
    if since == 0:
        # A first download needs only recent bills. Later changes to older ones are still sent.
        rows, out = sources["sales"]
        sources["sales"] = (rows.filter(sold_at__gte=timezone.now() - timedelta(days=PULL_SALES_DAYS)), out)
        sources = {
            key: (rows.filter(deleted=False), out) for key, (rows, out) in sources.items()
        }
    pages, more = {}, False
    for key, (rows, _) in sources.items():
        ordered = rows.filter(version__gt=since, version__lte=cursor).order_by("version", "id")
        page = list(ordered[:PULL_LIMIT])
        if len(page) == PULL_LIMIT:
            last = page[-1].version
            page = [row for row in page if row.version < last] + list(ordered.filter(version=last))
            if last < cursor:
                cursor, more = last, True
        pages[key] = page
    return {
        "version": cursor,
        "more": more,
        **{
            key: sources[key][1]([row for row in page if row.version <= cursor], many=True).data
            for key, page in pages.items()
        },
    }


def shop_summary(shop):
    """Details a device needs for working offline."""
    from core.serializers import ShopProfileSerializer

    from .sms import sms_available, sms_left

    platform = PlatformSettings.load()
    return {
        "shop": ShopProfileSerializer(shop).data,
        "now": timezone.now(),
        "access": shop.access(),
        "sms": {"available": sms_available(), "left": sms_left(shop)},
        "app": {
            "name": platform.app_name,
            "support_phone": platform.support_phone,
            "announcement": platform.announcement,
        },
    }


def copy_template_categories(shop):
    """Give a new shop the ready-made categories of its type."""
    ShopState.objects.get_or_create(shop=shop)
    version = next_version(shop)
    created = {}
    templates = shop.shop_type.categories.order_by(F("parent").asc(nulls_first=True), "sort", "id")
    for item in templates:
        created[item.pk] = Category.objects.create(
            shop=shop, parent=created.get(item.parent_id), name=item.name, name_hi=item.name_hi,
            icon=item.icon, sort=item.sort, version=version,
        )
    return len(created)


