import secrets

from django.contrib.auth import password_validation
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import serializers

from .api import PhoneField
from .models import (
    ActivityLog,
    Plan,
    PlatformSettings,
    Shop,
    ShopType,
    Subscription,
    TemplateCategory,
    TemplateProduct,
    User,
)

PROFILE_FIELDS = [
    "name", "phone", "address", "city", "state", "pincode", "gst_enabled", "gstin", "prices_include_tax",
    "round_off", "upi_id", "google_review_url", "bill_footer", "low_stock_default",
]


class ShopProfileSerializer(serializers.ModelSerializer):
    type_name = serializers.CharField(source="shop_type.name", read_only=True)

    class Meta:
        model = Shop
        fields = ["id", "type_name", *PROFILE_FIELDS]

    def validate_pincode(self, value):
        if value and not (value.isascii() and value.isdigit() and len(value) == 6):
            raise serializers.ValidationError("Enter a 6-digit PIN code.")
        return value

    def to_internal_value(self, data):
        data = dict(data)
        if isinstance(data.get("gstin"), str):
            data["gstin"] = data["gstin"].strip().upper()
        return super().to_internal_value(data)


class ShopTypeSerializer(serializers.ModelSerializer):
    shop_count = serializers.IntegerField(read_only=True)
    category_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = ShopType
        fields = ["id", "name", "name_hi", "icon", "sort", "is_active", "shop_count", "category_count"]


class TemplateProductSerializer(serializers.ModelSerializer):
    class Meta:
        model = TemplateProduct
        fields = ["id", "category", "name", "name_hi", "unit", "sort"]

    def validate_unit(self, value):
        from store.models import UNITS

        if value not in UNITS:
            raise serializers.ValidationError("Choose a unit from the list.")
        return value


class TemplateCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = TemplateCategory
        fields = ["id", "shop_type", "parent", "name", "name_hi", "icon", "sort"]
        validators = []  # duplicate names are checked below with a clear message

    def validate(self, attrs):
        def value(key):
            return attrs[key] if key in attrs else getattr(self.instance, key, None)

        parent = value("parent")
        if parent:
            if parent.shop_type_id != value("shop_type").pk:
                raise serializers.ValidationError("The main category belongs to another shop type.")
            if parent.parent_id or parent == self.instance:
                raise serializers.ValidationError("Choose a main category, not a subcategory.")
            if self.instance and self.instance.children.exists():
                raise serializers.ValidationError("Move its subcategories first.")
        same = TemplateCategory.objects.filter(shop_type=value("shop_type"), parent=parent, name=value("name"))
        if self.instance:
            same = same.exclude(pk=self.instance.pk)
        if same.exists():
            raise serializers.ValidationError({"name": ["This category already exists."]})
        return attrs


class PlanSerializer(serializers.ModelSerializer):
    class Meta:
        model = Plan
        fields = ["id", "name", "description", "price", "duration_days", "sms_per_month", "is_active"]


class SubscriptionSerializer(serializers.ModelSerializer):
    shop_name = serializers.CharField(source="shop.name", read_only=True)
    plan_name = serializers.CharField(source="plan.name", read_only=True)
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0, required=False)

    class Meta:
        model = Subscription
        fields = [
            "id", "shop", "shop_name", "plan", "plan_name", "starts_on", "ends_on", "amount", "method",
            "reference", "cancelled", "created_at",
        ]
        read_only_fields = ["starts_on", "ends_on", "cancelled"]

    def create(self, data):
        return Subscription.start(**data)


class SettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlatformSettings
        fields = ["app_name", "support_phone", "grace_days", "sms_enabled", "announcement"]


class ActivitySerializer(serializers.ModelSerializer):
    actor = serializers.CharField(source="actor.name", default="")
    shop = serializers.CharField(source="shop.name", default="")

    class Meta:
        model = ActivityLog
        fields = ["id", "actor", "shop", "action", "detail", "created_at"]


def new_password():
    """Eight digits: easy to read out over the phone. Sign-in attempts are limited."""
    return f"{secrets.randbelow(10**8):08d}"


class AdminShopSerializer(serializers.ModelSerializer):
    owner_name = serializers.CharField(source="owner.name", max_length=120)
    owner_phone = PhoneField(source="owner.phone")
    type_name = serializers.CharField(source="shop_type.name", read_only=True)
    plan = serializers.PrimaryKeyRelatedField(
        queryset=Plan.objects.filter(is_active=True), write_only=True, required=False, allow_null=True
    )
    ends_on = serializers.DateField(read_only=True)
    status = serializers.CharField(read_only=True)
    sales_total = serializers.DecimalField(max_digits=20, decimal_places=2, read_only=True)
    sales_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Shop
        fields = [
            "id", "shop_type", "type_name", "is_active", "created_at", "owner_name", "owner_phone", "plan",
            "ends_on", "status", "sales_total", "sales_count", *PROFILE_FIELDS,
        ]
        read_only_fields = ["is_active"]

    def validate_owner_phone(self, value):
        users = User.objects.filter(phone=value)
        if self.instance:
            users = users.exclude(shop=self.instance)
        if not value or users.exists():
            raise serializers.ValidationError("Another account already uses this mobile number.")
        return value

    @transaction.atomic
    def create(self, data):
        from store.sync import copy_template_categories

        owner, plan = data.pop("owner"), data.pop("plan", None)
        data.setdefault("phone", owner["phone"])
        shop = Shop.objects.create(**data)
        self.password = new_password()
        User.objects.create_user(
            owner["phone"], self.password, name=owner["name"], role=User.Role.OWNER, shop=shop
        )
        copy_template_categories(shop)
        if plan:
            Subscription.start(shop, plan, method="free" if plan.price == 0 else "cash")
        return shop

    @transaction.atomic
    def update(self, shop, data):
        owner = data.pop("owner", {})
        data.pop("plan", None)
        for key, value in owner.items():
            setattr(shop.owner, key, value)
        if owner:
            shop.owner.save(update_fields=list(owner))
        return super().update(shop, data)


def check_password_strength(value, user):
    try:
        password_validation.validate_password(value, user)
    except DjangoValidationError as error:
        raise serializers.ValidationError({"password": error.messages}) from error
