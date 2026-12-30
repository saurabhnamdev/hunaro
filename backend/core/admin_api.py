"""Super Admin API. Online only."""
from datetime import timedelta
from decimal import Decimal

from django.db.models import Count, F, Max, ProtectedError, Q, Sum
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from store.models import Product, Sale

from .api import IsAdmin, Pagination, clean_search
from .models import (
    ActivityLog,
    Plan,
    PlatformSettings,
    Shop,
    ShopType,
    Subscription,
    TemplateCategory,
    TemplateProduct,
    access_state,
)
from .serializers import (
    ActivitySerializer,
    AdminShopSerializer,
    PlanSerializer,
    SettingsSerializer,
    ShopTypeSerializer,
    SubscriptionSerializer,
    TemplateCategorySerializer,
    TemplateProductSerializer,
    check_password_strength,
    new_password,
)

ZERO = Decimal(0)


def record(request, action_name, detail="", shop=None):
    ActivityLog.objects.create(actor=request.user, shop=shop, action=action_name, detail=str(detail)[:300])


class LoggedViewSet(viewsets.ModelViewSet):
    """CRUD that writes to the activity log and explains blocked deletions."""

    permission_classes = [IsAdmin]
    http_method_names = ["get", "post", "patch", "delete"]
    pagination_class = None
    label = ""
    in_use_message = "This is in use, so it cannot be deleted. Switch it off instead."

    def perform_create(self, serializer):
        record(self.request, f"{self.label} added", getattr(serializer.save(), "name", ""))

    def perform_update(self, serializer):
        record(self.request, f"{self.label} changed", getattr(serializer.save(), "name", ""))

    def perform_destroy(self, instance):
        name = getattr(instance, "name", "")
        try:
            instance.delete()
        except ProtectedError as error:
            raise serializers.ValidationError(self.in_use_message) from error
        record(self.request, f"{self.label} deleted", name)


class ShopTypeViewSet(LoggedViewSet):
    label = "Shop type"
    serializer_class = ShopTypeSerializer
    queryset = ShopType.objects.annotate(
        shop_count=Count("shops", distinct=True), category_count=Count("categories", distinct=True)
    )


class TemplateCategoryViewSet(LoggedViewSet):
    label = "Ready-made category"
    serializer_class = TemplateCategorySerializer

    def get_queryset(self):
        rows = TemplateCategory.objects.all()
        shop_type = self.request.query_params.get("shop_type", "")
        return rows.filter(shop_type=shop_type) if shop_type.isdigit() else rows


class TemplateProductViewSet(LoggedViewSet):
    label = "Ready-made product"
    serializer_class = TemplateProductSerializer

    def get_queryset(self):
        rows = TemplateProduct.objects.all()
        shop_type = self.request.query_params.get("shop_type", "")
        return rows.filter(category__shop_type=shop_type) if shop_type.isdigit() else rows


class PlanViewSet(LoggedViewSet):
    label = "Plan"
    serializer_class = PlanSerializer
    queryset = Plan.objects.all()


class SubscriptionViewSet(mixins.CreateModelMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsAdmin]
    serializer_class = SubscriptionSerializer
    pagination_class = Pagination

    def get_queryset(self):
        rows = Subscription.objects.select_related("shop", "plan")
        shop = self.request.query_params.get("shop")
        if shop:
            rows = rows.filter(shop__in=Shop.objects.filter(pk=serializers.UUIDField().to_internal_value(shop)))
        return rows

    def perform_create(self, serializer):
        item = serializer.save()
        record(self.request, "Payment recorded", f"{item.plan.name}, ₹{item.amount}, until {item.ends_on}", item.shop)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        item = self.get_object()
        if not item.cancelled:
            item.cancelled = True
            item.save(update_fields=["cancelled"])
            record(request, "Subscription cancelled", f"{item.plan.name} until {item.ends_on}", item.shop)
        return Response(self.get_serializer(item).data)


def shops_with_status():
    today = timezone.localdate()
    return Shop.objects.select_related("owner", "shop_type").annotate(
        ends_on=Max(
            "subscriptions__ends_on",
            filter=Q(subscriptions__cancelled=False, subscriptions__starts_on__lte=today),
        )
    )


def add_status(shops):
    grace = PlatformSettings.load().grace_days
    for shop in shops:
        shop.status = access_state(shop.ends_on, grace)["status"]
    return shops


class ShopViewSet(
    mixins.CreateModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = [IsAdmin]
    http_method_names = ["get", "post", "patch"]
    serializer_class = AdminShopSerializer
    pagination_class = Pagination

    def get_queryset(self):
        rows = shops_with_status().order_by("-created_at")
        params = self.request.query_params
        search = clean_search(self.request)
        if search:
            rows = rows.filter(
                Q(name__icontains=search) | Q(owner__name__icontains=search)
                | Q(owner__phone__contains=search) | Q(city__icontains=search)
            )
        if params.get("shop_type", "").isdigit():
            rows = rows.filter(shop_type=params["shop_type"])
        if params.get("active") in ("0", "1"):
            rows = rows.filter(is_active=params["active"] == "1")
        today = timezone.localdate()
        if params.get("plan") == "ending":
            rows = rows.filter(ends_on__gte=today, ends_on__lte=today + timedelta(days=7))
        elif params.get("plan") == "ended":
            rows = rows.filter(Q(ends_on__lt=today) | Q(ends_on__isnull=True))
        return rows

    def list(self, request, *args, **kwargs):
        page = add_status(self.paginate_queryset(self.get_queryset()))
        return self.get_paginated_response(self.get_serializer(page, many=True).data)

    def retrieve(self, request, *args, **kwargs):
        return Response(self._detail(self.get_object()))

    def _detail(self, shop):
        shop = add_status([shops_with_status().get(pk=shop.pk)])[0]
        totals = Sale.objects.filter(shop=shop, status="done").aggregate(
            total=Coalesce(Sum("total"), ZERO), count=Count("id"), last=Max("sold_at")
        )
        shop.sales_total, shop.sales_count = totals["total"], totals["count"]
        return {
            **self.get_serializer(shop).data,
            "last_sale": totals["last"],
            "product_count": Product.objects.filter(shop=shop, deleted=False).count(),
        }

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        shop = serializer.save()
        record(request, "Shop added", shop.name, shop)
        # The password is shown once here and never stored in readable form.
        return Response({**self._detail(shop), "password": serializer.password}, status=201)

    def update(self, request, *args, **kwargs):
        shop = self.get_object()
        serializer = self.get_serializer(shop, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        record(request, "Shop changed", ", ".join(sorted(request.data)), shop)
        return Response(self._detail(shop))

    @action(detail=True, methods=["post"], url_path="set-active")
    def set_active(self, request, pk=None):
        shop = self.get_object()
        shop.is_active = serializers.BooleanField().to_internal_value(request.data.get("active"))
        shop.save(update_fields=["is_active"])
        record(request, "Shop switched on" if shop.is_active else "Shop switched off", "", shop)
        return Response(self._detail(shop))

    @action(detail=True, methods=["post"], url_path="reset-password")
    def reset_password(self, request, pk=None):
        shop = self.get_object()
        password = str(request.data.get("password") or "") or None
        if password:
            check_password_strength(password, shop.owner)
        password = password or new_password()
        shop.owner.set_password(password)
        shop.owner.token_version += 1
        shop.owner.save(update_fields=["password", "token_version"])
        record(request, "Password reset", "", shop)
        return Response({"password": password})


class SettingsView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        return Response(SettingsSerializer(PlatformSettings.load()).data)

    def patch(self, request):
        serializer = SettingsSerializer(PlatformSettings.load(), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        record(request, "Settings changed", ", ".join(sorted(request.data)))
        return Response(serializer.data)


class ActivityViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsAdmin]
    serializer_class = ActivitySerializer
    pagination_class = Pagination
    queryset = ActivityLog.objects.select_related("actor", "shop")


class DashboardView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        now = timezone.localtime()
        today = now.date()
        midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
        first_day = midnight - timedelta(days=29)
        sales = Sale.objects.filter(status="done", sold_at__gte=first_day)

        def totals(rows):
            return rows.aggregate(total=Coalesce(Sum("total"), ZERO), bills=Count("id"))

        by_day = {
            row["day"]: row
            for row in sales.annotate(day=TruncDate("sold_at")).values("day").annotate(
                total=Sum("total"), bills=Count("id")
            )
        }
        shops = add_status(list(shops_with_status()))
        ending = sorted(
            (s for s in shops if s.is_active and s.ends_on and today <= s.ends_on <= today + timedelta(days=7)),
            key=lambda s: s.ends_on,
        )
        states = {"active": 0, "grace": 0, "expired": 0, "none": 0}
        for shop in shops:
            states[shop.status] += 1
        paid = Subscription.objects.filter(cancelled=False)
        days = [today - timedelta(days=n) for n in range(29, -1, -1)]
        return Response({
            "shops": {
                "total": len(shops),
                "active": sum(s.is_active for s in shops),
                "new_30_days": sum(s.created_at >= first_day for s in shops),
                "selling_7_days": Sale.objects.filter(sold_at__gte=midnight - timedelta(days=6))
                .values("shop").distinct().count(),
            },
            "plans": states,
            "sales_today": totals(sales.filter(sold_at__gte=midnight)),
            "sales_30_days": totals(sales),
            "revenue_30_days": paid.filter(created_at__gte=first_day).aggregate(t=Coalesce(Sum("amount"), ZERO))["t"],
            "revenue_total": paid.aggregate(t=Coalesce(Sum("amount"), ZERO))["t"],
            "days": [
                {"day": d, "total": by_day.get(d, {}).get("total", ZERO), "bills": by_day.get(d, {}).get("bills", 0)}
                for d in days
            ],
            "types": list(
                ShopType.objects.annotate(count=Count("shops")).filter(count__gt=0)
                .order_by("-count").values("name", "icon", "count")
            ),
            "top_shops": list(
                sales.values("shop", name=F("shop__name")).annotate(total=Sum("total"), bills=Count("id"))
                .order_by("-total")[:5]
            ),
            "ending": [{"id": s.pk, "name": s.name, "ends_on": s.ends_on} for s in ending[:10]],
        })
