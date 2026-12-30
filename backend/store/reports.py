from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.db.models import Count, DecimalField, ExpressionWrapper, F, Q, Sum
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone
from rest_framework import serializers

from .models import Product, Sale, SaleItem

ZERO = Decimal(0)
AMOUNT = DecimalField(max_digits=20, decimal_places=2)


def day_range(params, default_days=1, max_days=366):
    """Reads ?from=&to= (dates in India time) and returns (first, last, start, end)."""
    today = timezone.localdate()
    try:
        last = date.fromisoformat(params["to"]) if params.get("to") else today
        first = date.fromisoformat(params["from"]) if params.get("from") else last - timedelta(days=default_days - 1)
    except (ValueError, OverflowError) as error:
        raise serializers.ValidationError("Choose valid dates.") from error
    if first.year < 2000 or last.year > 2100:
        raise serializers.ValidationError("Choose valid dates.")
    if first > last or (last - first).days > max_days:
        raise serializers.ValidationError("Choose a period of up to one year.")
    start = timezone.make_aware(datetime.combine(first, time.min))
    end = timezone.make_aware(datetime.combine(last, time.min)) + timedelta(days=1)
    return first, last, start, end


def sales_report(shop, params):
    first, last, start, end = day_range(params)
    sales = Sale.objects.filter(shop=shop, sold_at__gte=start, sold_at__lt=end)
    done = sales.filter(status=Sale.Status.DONE)
    totals = done.aggregate(
        bills=Count("id"), total=Coalesce(Sum("total"), ZERO), discount=Coalesce(Sum("discount"), ZERO),
        tax=Coalesce(Sum("tax"), ZERO),
    )
    items = SaleItem.objects.filter(shop=shop, sale__in=done)
    cost = ExpressionWrapper(F("cost_price") * F("qty"), output_field=AMOUNT)
    known = items.filter(cost_price__isnull=False).aggregate(
        value=Coalesce(Sum("taxable"), ZERO), cost=Coalesce(Sum(cost), ZERO, output_field=AMOUNT)
    )
    by_day = {
        row["day"]: row
        for row in done.annotate(day=TruncDate("sold_at")).values("day").annotate(
            total=Sum("total"), bills=Count("id")
        )
    }
    days = [first + timedelta(days=n) for n in range((last - first).days + 1)]
    return {
        "from": first,
        "to": last,
        **totals,
        "cancelled": sales.filter(status=Sale.Status.CANCELLED).count(),
        "profit": (known["value"] - known["cost"]).quantize(Decimal("0.01")),
        # Lines without a purchase price are left out of the profit figure.
        "items_without_cost": items.filter(cost_price__isnull=True).count(),
        "payments": list(done.values("payment").annotate(total=Sum("total"), bills=Count("id")).order_by("-total")),
        "days": [
            {"day": d, "total": by_day.get(d, {}).get("total", ZERO), "bills": by_day.get(d, {}).get("bills", 0)}
            for d in days
        ],
        "top_items": list(
            items.values("name", "unit").annotate(qty=Sum("qty"), total=Sum("total")).order_by("-total", "name")[:20]
        ),
    }


def stock_report(shop):
    products = Product.objects.filter(shop=shop, deleted=False)
    tracked = products.filter(track_stock=True)
    cost = ExpressionWrapper(F("stock") * F("purchase_price"), output_field=AMOUNT)
    retail = ExpressionWrapper(F("stock") * F("selling_price"), output_field=AMOUNT)
    in_stock = tracked.filter(stock__gt=0)
    totals = in_stock.aggregate(
        cost=Coalesce(Sum(cost), ZERO, output_field=AMOUNT),
        retail=Coalesce(Sum(retail), ZERO, output_field=AMOUNT),
    )
    low = Q(stock__lte=Coalesce(F("low_stock_at"), shop.low_stock_default))
    return {
        "products": products.count(),
        "tracked": tracked.count(),
        "low": tracked.filter(low, stock__gt=0).count(),
        "out": tracked.filter(stock=0).count(),
        "negative": tracked.filter(stock__lt=0).count(),
        "cost_value": totals["cost"].quantize(Decimal("0.01")),
        "retail_value": totals["retail"].quantize(Decimal("0.01")),
        "without_cost": in_stock.filter(purchase_price__isnull=True).count(),
        "categories": list(
            in_stock.values("category", "category__name", "category__name_hi")
            .annotate(products=Count("id"), cost=Coalesce(Sum(cost), ZERO, output_field=AMOUNT))
            .order_by("-cost")
        ),
    }
