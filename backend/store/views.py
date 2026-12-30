import hashlib
import re
import uuid
from io import BytesIO

from django.conf import settings
from django.core.cache import cache
from django.db.models import Q
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework import serializers
from rest_framework.exceptions import APIException
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from core.api import IsOwner, Pagination, clean_search
from core.models import TemplateCategory, TemplateProduct
from core.serializers import PROFILE_FIELDS, ShopProfileSerializer
from core.tenancy import set_bypass, set_tenant

from . import reports
from .models import Device, Product, Sale, StockMovement
from .pdf import render_bill
from .sync import (
    ProductOut,
    PushIn,
    SaleOut,
    apply_operation,
    changes_since,
    last_numbers,
    next_version,
    register_device,
    shop_summary,
)


class SubscriptionEnded(APIException):
    status_code = 402
    default_code = "subscription_ended"
    default_detail = "Your plan has ended. Renew it to save new work."


class ShopView(APIView):
    permission_classes = [IsOwner]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.shop = request.user.shop

    def require_plan(self):
        if not self.shop.access()["can_write"]:
            raise SubscriptionEnded


class DeviceView(ShopView):
    class Input(serializers.Serializer):
        id = serializers.UUIDField()
        label = serializers.CharField(max_length=80, allow_blank=True, default="")

    def post(self, request):
        data = self.Input(data=request.data)
        data.is_valid(raise_exception=True)
        device = register_device(self.shop, data.validated_data["id"], data.validated_data["label"])
        return Response({"id": device.pk, "code": device.code, "last_numbers": last_numbers(self.shop, device)})


class PushView(ShopView):
    def post(self, request):
        data = PushIn(data=request.data)
        data.is_valid(raise_exception=True)
        self.require_plan()
        device = Device.objects.filter(shop=self.shop, pk=data.validated_data["device"]).first()
        if device is None:
            raise serializers.ValidationError("This device is not registered.", code="unknown_device")
        results = [
            {**apply_operation(self.shop, device, op), "id": op["id"]} for op in data.validated_data["ops"]
        ]
        return Response({"results": results})


class PullView(ShopView):
    def get(self, request):
        try:
            since = max(0, int(request.query_params.get("since", 0)))
        except ValueError as error:
            raise serializers.ValidationError("Invalid version.") from error
        return Response({**changes_since(self.shop, since), **shop_summary(self.shop)})


class ProfileView(ShopView):
    def get(self, request):
        return Response(shop_summary(self.shop))

    def patch(self, request):
        serializer = ShopProfileSerializer(self.shop, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(shop_summary(self.shop))


class CatalogView(ShopView):
    """Ready-made products for this type of shop."""

    def get(self, request):
        categories = TemplateCategory.objects.filter(shop_type=self.shop.shop_type)
        products = TemplateProduct.objects.filter(category__shop_type=self.shop.shop_type)
        return Response({
            "categories": list(categories.values("id", "parent", "name", "name_hi", "icon")),
            "products": list(products.values("id", "category", "name", "name_hi", "unit")),
        })


class PhotoView(ShopView):
    parser_classes = [MultiPartParser]
    MAX_BYTES = 8 * 1024 * 1024

    def post(self, request, pk):
        self.require_plan()
        upload = request.FILES.get("photo")
        if upload is None or upload.size > self.MAX_BYTES:
            raise serializers.ValidationError("Choose a photo smaller than 8 MB.")
        try:
            image = Image.open(upload, formats=["JPEG", "PNG", "WEBP"])
            if image.width * image.height > 40_000_000:
                raise serializers.ValidationError("This photo is too large.")
            image = ImageOps.exif_transpose(image).convert("RGB")
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as error:
            raise serializers.ValidationError("This file is not a photo.") from error
        image.thumbnail((640, 640))
        # Re-encoding drops location data and anything hidden in the file.
        buffer = BytesIO()
        image.save(buffer, "JPEG", quality=78, optimize=True)

        version = next_version(self.shop)
        product = get_object_or_404(Product, shop=self.shop, pk=pk)
        name = f"products/{self.shop.pk}/{uuid.uuid4().hex}.jpg"
        path = settings.MEDIA_ROOT / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(buffer.getvalue())
        old, product.photo, product.version = product.photo, f"{settings.MEDIA_URL}{name}", version
        product.save(update_fields=["photo", "version"])
        if old:
            (settings.MEDIA_ROOT / old.removeprefix(settings.MEDIA_URL)).unlink(missing_ok=True)
        return Response(ProductOut(product).data)


class SaleListView(ShopView):
    def get(self, request):
        sales = Sale.objects.filter(shop=self.shop).prefetch_related("items").order_by("-sold_at", "-id")
        if request.query_params.get("from") or request.query_params.get("to"):
            _, _, start, end = reports.day_range(request.query_params, default_days=366)
            sales = sales.filter(sold_at__gte=start, sold_at__lt=end)
        search = clean_search(request)
        if search:
            sales = sales.filter(
                Q(number__icontains=search) | Q(customer_name__icontains=search) | Q(customer_phone__contains=search)
            )
        paginator = Pagination()
        page = paginator.paginate_queryset(sales, request)
        return paginator.get_paginated_response(SaleOut(page, many=True).data)


class SaleDetailView(ShopView):
    def get(self, request, pk):
        return Response(SaleOut(get_object_or_404(Sale, shop=self.shop, pk=pk)).data)


def pdf_response(sale, shop):
    # Making a long bill takes seconds, so keep it until the bill or shop details change.
    facts = [sale.pk, sale.version, sale.number, sale.customer_phone, *(getattr(shop, f) for f in PROFILE_FIELDS)]
    key = "pdf-" + hashlib.sha256(repr(facts).encode()).hexdigest()
    content = cache.get(key)
    if content is None:
        content = render_bill(sale, shop)
        cache.set(key, content, 24 * 3600)
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="bill-{sale.number}.pdf"'
    response["Cache-Control"] = "private, no-store"
    return response


class SalePdfView(ShopView):
    def get(self, request, pk):
        return pdf_response(get_object_or_404(Sale, shop=self.shop, pk=pk), self.shop)


class SalesReportView(ShopView):
    def get(self, request):
        return Response(reports.sales_report(self.shop, request.query_params))


class StockReportView(ShopView):
    def get(self, request):
        return Response(reports.stock_report(self.shop))


class MovementOut(serializers.ModelSerializer):
    product_name = serializers.CharField(source="product.name")
    product_name_hi = serializers.CharField(source="product.name_hi")
    unit = serializers.CharField(source="product.unit")
    bill = serializers.CharField(source="sale.number", default="")

    class Meta:
        model = StockMovement
        fields = [
            "id", "product", "product_name", "product_name_hi", "unit", "delta", "balance", "reason",
            "bill", "note", "happened_at",
        ]


class MovementListView(ShopView):
    def get(self, request):
        rows = StockMovement.objects.filter(shop=self.shop).select_related("product", "sale")
        product = request.query_params.get("product")
        if product:
            try:
                rows = rows.filter(product_id=uuid.UUID(product))
            except ValueError as error:
                raise serializers.ValidationError("Unknown product.") from error
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request)
        return paginator.get_paginated_response(MovementOut(page, many=True).data)


# ---- Public bill (no account) ------------------------------------------------


def find_public_sale(token):
    if not re.fullmatch(r"[A-Za-z0-9_-]{22,43}", token):
        raise Http404
    set_bypass()
    sale = Sale.objects.select_related("shop").filter(share_token=token).first()
    if sale is None:
        set_tenant(None)
        raise Http404
    set_tenant(sale.shop_id)  # from here on only this shop is visible
    return sale


class PublicView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public_bill"

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        response["X-Robots-Tag"] = "noindex, nofollow"
        response["Referrer-Policy"] = "no-referrer"
        return response


class PublicBillView(PublicView):
    def get(self, request, token):
        sale = find_public_sale(token)
        shop = sale.shop
        data = SaleOut(sale).data
        for key in ("id", "share_token"):
            data.pop(key)
        for item in data["items"]:
            item.pop("product")
        phone = sale.customer_phone
        data["customer_phone"] = f"{'•' * 6}{phone[-4:]}" if phone else ""
        data["shop"] = {
            key: getattr(shop, key)
            for key in ("name", "phone", "address", "city", "state", "pincode", "google_review_url", "bill_footer")
        }
        return Response(data)


class PublicBillPdfView(PublicView):
    throttle_scope = "public_pdf"

    def get(self, request, token):
        sale = find_public_sale(token)
        if sale.customer_phone:
            sale.customer_phone = f"{'•' * 6}{sale.customer_phone[-4:]}"
        return pdf_response(sale, sale.shop)
