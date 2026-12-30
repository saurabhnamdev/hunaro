import uuid
from decimal import Decimal

from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Plan, Shop, ShopType, Subscription, User
from core.tenancy import bypass_transaction
from store.sync import copy_template_categories

PASSWORD = "shop-pass-917"


def new_id():
    return str(uuid.uuid4())


class ShopFixture:
    """Creates a shop with an owner, a plan and a registered device."""

    counter = 0

    def __init__(self, **shop_fields):
        ShopFixture.counter += 1
        shop_type = ShopType.objects.get_or_create(name="Test type")[0]
        plan = Plan.objects.get_or_create(
            name="Test plan", defaults={"price": 100, "duration_days": 30, "sms_per_month": 5}
        )[0]
        with bypass_transaction():
            self.shop = Shop.objects.create(name=f"Shop {self.counter}", shop_type=shop_type, **shop_fields)
            self.phone = f"98{self.counter:08d}"
            self.owner = User.objects.create_user(self.phone, PASSWORD, name="Owner", role="owner", shop=self.shop)
            copy_template_categories(self.shop)
            self.subscription = Subscription.start(self.shop, plan)
        self.client = self.sign_in()
        self.device = self.add_device()
        self.sequence = 0

    def sign_in(self):
        client = APIClient()
        response = client.post("/api/auth/login", {"phone": self.phone, "password": PASSWORD}, format="json")
        assert response.status_code == 200, response.data
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['access']}")
        return client

    def add_device(self):
        device = new_id()
        response = self.client.post("/api/shop/device", {"id": device}, format="json")
        assert response.status_code == 200, response.data
        self.code = response.data["code"]
        return device

    def push(self, *ops, device=None, client=None, expect=200):
        body = {"device": device or self.device, "ops": [
            {"id": op_id, "type": kind, "data": data} for op_id, kind, data in ops
        ]}
        response = (client or self.client).post("/api/shop/sync/push", body, format="json")
        assert response.status_code == expect, response.data
        return response.data["results"] if expect == 200 else response.data

    def do(self, kind, data, op_id=None):
        return self.push((op_id or new_id(), kind, data))[0]

    def pull(self, since=0):
        response = self.client.get(f"/api/shop/sync/pull?since={since}")
        assert response.status_code == 200, response.data
        return response.data

    def product(self, **fields):
        data = {"id": new_id(), "name": "Sugar", "unit": "kg", "selling_price": "45.00",
                "purchase_price": "40.00", "opening_stock": "10", **fields}
        assert self.do("product.save", data)["status"] == "ok"
        return data["id"]

    def stock(self, product):
        return Decimal(next(p["stock"] for p in self.pull()["products"] if p["id"] == product))

    def sale(self, items, total, **fields):
        self.sequence += 1
        return {
            "id": new_id(), "number": f"2627-{self.code}-{self.sequence:05d}",
            "share_token": uuid.uuid4().hex, "sold_at": timezone.now().isoformat(),
            "total": total, "items": items, **fields,
        }


class ClearCacheMixin:
    def setUp(self):
        super().setUp()
        cache.clear()


def line(product=None, qty="1", price="45.00", **extra):
    return {"product": product, "name": "Sugar", "unit": "kg", "qty": qty, "price": price, **extra}
