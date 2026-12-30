import math
import random
import secrets
import uuid
from datetime import timedelta
from io import BytesIO

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from PIL import Image, ImageDraw
from rest_framework.test import APIClient

from core.models import Plan, Shop, ShopType, Subscription, User
from core.seed_data.ladies_shop import CATALOG
from core.tenancy import bypass_transaction
from store.models import ShopState, StockMovement

from .seed_demo import PASSWORD

PHONE = "9811100004"
CUSTOMERS = ["Priya Mehta", "Kavita Joshi", "Neha Agarwal", "Rekha Yadav", "Pooja Singh", "Farida Begum",
             "Anjali Verma", "Meena Kumari"]


def new_id():
    return str(uuid.uuid4())


def cloth(colour, border):
    """A drawn piece of cloth, used as the item photo."""
    size = 320
    image = Image.new("RGB", (size, size), colour)
    draw = ImageDraw.Draw(image)
    for row, y in enumerate(range(20, size - 75, 40)):
        for x in range(20 + 20 * (row % 2), size, 40):
            draw.ellipse((x - 6, y - 6, x + 6, y + 6), fill=border)
            draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill=colour)
    draw.rectangle((0, size - 72, size, size - 68), fill=border)
    draw.rectangle((0, size - 62, size, size - 10), fill=border)
    for x in range(0, size, 28):
        draw.polygon([(x, size - 36), (x + 14, size - 58), (x + 28, size - 36), (x + 14, size - 14)], fill=colour)
    folds = Image.new("L", (size, 1))
    folds.putdata([int(128 + 34 * math.sin(x / 13 + 1.6 * math.sin(x / 31))) for x in range(size)])
    shade = Image.merge("RGB", [folds.resize((size, size))] * 3)
    image = Image.blend(image, shade, 0.25)
    out = BytesIO()
    image.save(out, "JPEG", quality=88)
    return out.getvalue()


class Command(BaseCommand):
    help = "Create a ladies' clothing shop with items, photos, customers and two weeks of bills. Development only."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("Demo accounts have a public password, so they are only for development.")
        if User.objects.filter(phone=PHONE).exists():
            self.stdout.write(f"The shop already exists. Sign in with {PHONE}, password: {PASSWORD}")
            return
        call_command("seed", stdout=self.stdout)
        with bypass_transaction():
            shop = Shop.objects.create(
                name="Shringar Saree & Suits", shop_type=ShopType.objects.get(name="Clothing"), phone=PHONE,
                address="Shop 12, Main Market", city="Jaipur", state="Rajasthan", pincode="302001",
                upi_id="demo.notreal@example", low_stock_default=3,
                bill_footer="धन्यवाद! Exchange within 7 days with this bill.",
            )
            ShopState.objects.create(shop=shop)  # no ready-made categories: this shop has its own
            User.objects.create_user(PHONE, PASSWORD, name="Sunita Sharma", role="owner", shop=shop)
            Subscription.start(shop, Plan.objects.order_by("-duration_days").first())
        self.client = APIClient(HTTP_HOST="localhost")
        self.client.credentials(HTTP_AUTHORIZATION="Bearer " + self.post("auth/login", phone=PHONE, password=PASSWORD)["access"])
        self.device = self.post("shop/device", id=new_id(), label="Demo data")
        rng = random.Random(7)  # noqa: S311 - demo data
        items = self.add_items()
        count = self.add_bills(items, rng)
        with bypass_transaction():  # the first stock came before the first bill
            StockMovement.objects.filter(shop=shop, reason="opening").update(happened_at=timezone.now() - timedelta(days=15))
        self.stdout.write(f"{shop.name}: {len(items)} items, {count} bills. Sign in with {PHONE}, password: {PASSWORD}")

    def post(self, path, **data):
        response = self.client.post(f"/api/{path}", data, format="json")
        if response.status_code >= 400:
            raise CommandError(f"{path}: {response.data}")
        return response.data

    def push(self, operations):
        for start in range(0, len(operations), 40):
            ops = [{"id": new_id(), "type": kind, "data": data} for kind, data in operations[start:start + 40]]
            for result in self.post("shop/sync/push", device=str(self.device["id"]), ops=ops)["results"]:
                if result["status"] != "ok":
                    raise CommandError(str(result))

    def add_items(self):
        operations, items = [], {}

        def category(name, name_hi, icon, sort, parent=None):
            pk = new_id()
            operations.append(("category.save", {
                "id": pk, "parent": parent, "name": name, "name_hi": name_hi, "icon": icon, "sort": sort}))
            return pk

        for sort, (name, name_hi, icon, groups) in enumerate(CATALOG):
            top = category(name, name_hi, icon, sort)
            for index, (sub, sub_hi, products) in enumerate(groups):
                holder = category(sub, sub_hi, "", index, top) if sub else top
                for title, title_hi, unit, buy, sell, stock, *colours in products:
                    items[title] = {"id": new_id(), "unit": unit, "price": sell, "left": stock, "colours": colours}
                    operations.append(("product.save", {
                        "id": items[title]["id"], "category": holder, "name": title, "name_hi": title_hi,
                        "unit": unit, "purchase_price": str(buy), "selling_price": str(sell),
                        "opening_stock": str(stock), "barcode": f"8902600{len(items):05d}"}))
        self.push(operations)
        for item in items.values():
            photo = SimpleUploadedFile("photo.jpg", cloth(*item["colours"]), "image/jpeg")
            response = self.client.post(f"/api/shop/products/{item['id']}/photo", {"photo": photo}, format="multipart")
            if response.status_code >= 400:
                raise CommandError(str(response.data))
        return items

    def add_bills(self, items, rng):
        now = timezone.localtime()
        times = []
        for ago in range(14, 0, -1):
            day = now - timedelta(days=ago)
            times += sorted(day.replace(hour=rng.randint(11, 20), minute=rng.randint(0, 59)) for _ in range(rng.randint(2, 5)))
        times += [now - timedelta(minutes=minutes) for minutes in (95, 62, 31, 8)]
        people = [(name, f"90000000{n:02d}") for n, name in enumerate(CUSTOMERS, start=1)] + [("", "")] * 4
        year = now.year if now.month >= 4 else now.year - 1
        sales = []
        for number, sold_at in enumerate(times, start=1):
            lines = []
            for name in rng.sample(list(items), rng.choice([1, 2, 2, 3])):
                item = items[name]
                qty = 2.5 if item["unit"] == "m" else rng.choice([1, 1, 1, 2])
                if item["left"] - qty >= 1:
                    item["left"] -= qty
                    lines.append((name, qty))
            lines = lines or [("Cotton Petticoat", 1)]
            subtotal = sum(items[name]["price"] * qty for name, qty in lines)
            discount = rng.choice([0, 0, 0, 50, 100]) if subtotal > 900 else 0
            customer, phone = rng.choice(people)
            sales.append(("sale.create", {
                # The server corrects the number if the bill falls in another financial year.
                "id": new_id(), "number": f"{year % 100:02d}{(year + 1) % 100:02d}-{self.device['code']}-{number:05d}",
                "share_token": secrets.token_urlsafe(16), "sold_at": sold_at.isoformat(), "customer_name": customer,
                "customer_phone": phone, "discount_type": "amount", "discount_value": str(discount),
                "payment": rng.choice(["cash", "cash", "upi", "upi", "upi", "card"]),
                "total": f"{subtotal - discount:.2f}",
                "items": [{"product": items[name]["id"], "name": name, "unit": items[name]["unit"], "qty": str(qty),
                           "price": str(items[name]["price"])} for name, qty in lines]}))
        self.push(sales)
        return len(sales)
