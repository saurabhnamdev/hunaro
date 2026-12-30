from io import BytesIO

from django.db import connection
from django.test import TestCase
from PIL import Image
from pypdf import PdfReader
from rest_framework.test import APIClient

from core.tenancy import bypass_transaction, set_bypass, set_tenant
from store.models import TENANT_TABLES, Product, Sale

from .base import ClearCacheMixin, ShopFixture, line, new_id


class IsolationTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a, self.b = ShopFixture(), ShopFixture()

    def test_every_tenant_table_is_protected(self):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT c.relname, c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c "
                "JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'shop_id' "
                "WHERE c.relkind = 'r' AND c.relname LIKE 'store_%'"
            )
            tables = dict(cursor.fetchall())
            cursor.execute("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")
            self.assertFalse(cursor.fetchone()[0], "The app must not use a role that skips row-level security")
        self.assertEqual(set(tables), set(TENANT_TABLES))
        self.assertTrue(all(tables.values()), tables)

    def test_database_hides_other_shops_without_any_filter(self):
        self.a.product()
        self.b.product()
        set_tenant(self.a.shop.pk)
        self.assertEqual({p.shop_id for p in Product.objects.all()}, {self.a.shop.pk})
        self.assertEqual(Product.objects.filter(shop=self.b.shop).update(name="hacked"), 0)
        set_tenant(None)
        self.assertEqual(Product.objects.count(), 0)

    def test_owner_cannot_touch_another_shop(self):
        product = self.b.product()
        sale = self.b.sale([line(product)], "45.00")
        self.b.do("sale.create", sale)

        self.assertEqual(self.a.pull()["products"], [])
        self.assertEqual(self.a.pull()["sales"], [])
        self.assertEqual(self.a.client.get("/api/shop/movements").data["count"], 0)
        self.assertEqual(self.a.client.get(f"/api/shop/sales/{sale['id']}/pdf").status_code, 404)
        photo = self.a.client.post(f"/api/shop/products/{product}/photo", {"photo": picture()})
        self.assertEqual(photo.status_code, 404)
        for kind, data in [
            ("product.save", {"id": product, "name": "hacked"}),
            ("product.delete", {"id": product}),
            ("sale.cancel", {"id": sale["id"]}),
            ("sale.create", {**self.a.sale([line()], "45.00"), "id": sale["id"]}),
            ("sale.create", {**self.a.sale([line()], "45.00"), "share_token": sale["share_token"]}),
            ("sms.send", {"sale": sale["id"], "phone": "9876543210"}),
        ]:
            with self.subTest(kind):
                self.assertEqual(self.a.do(kind, data)["status"], "rejected")
        # A bill may name a foreign product id, but it is not linked and stock is untouched.
        self.a.do("sale.create", self.a.sale([line(product, qty="5")], "225.00"))
        self.assertEqual(self.b.stock(product), 9)
        set_bypass()
        self.assertEqual(Product.objects.get(pk=product).name, "Sugar")
        self.assertEqual(Sale.objects.get(pk=sale["id"]).status, "done")

    def test_device_of_another_shop_is_refused(self):
        self.a.push((new_id(), "product.save", {"id": new_id(), "name": "X"}), device=self.b.device, expect=400)

    def test_roles(self):
        self.assertEqual(self.a.client.get("/api/admin/shops").status_code, 403)
        self.assertEqual(APIClient().get("/api/shop/sync/pull").status_code, 401)


def picture(kind="PNG"):
    buffer = BytesIO()
    Image.new("RGB", (1200, 900), "orange").save(buffer, kind)
    buffer.seek(0)
    buffer.name = "photo.png"
    return buffer


class PublicBillTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture(
            address="12 Main Road", google_review_url="https://g.page/r/abc/review", gst_enabled=True,
            gstin="27ABCDE1234F1Z5",
        )
        self.sale = self.a.sale(
            [line(name="चीनी"), line(name="क्रीम बिस्कुट", price="10.00", tax_rate="18")], "55.00",
            gst_enabled=True, customer_phone="9876543210", customer_name="Ravi",
        )
        self.a.do("sale.create", self.sale)
        self.url = f"/api/public/bills/{self.sale['share_token']}"

    def test_shows_one_bill_without_sign_in(self):
        response = APIClient().get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertIn("noindex", response["X-Robots-Tag"])
        self.assertEqual(response.data["customer_phone"], "••••••3210")
        self.assertEqual(response.data["shop"]["google_review_url"], "https://g.page/r/abc/review")
        text = response.content.decode()
        for secret in ("9876543210", "cost", "purchase", str(self.a.shop.pk), self.sale["id"]):
            self.assertNotIn(secret, text)

    def test_wrong_links(self):
        for token in ("x", "a" * 32, "a" * 50):
            self.assertEqual(APIClient().get(f"/api/public/bills/{token}").status_code, 404)

    def test_pdf_in_every_script(self):
        names = ["அரிசி", "চাল", "ચોખા", "ਚਾਵਲ", "బియ్యం", "ಅಕ್ಕಿ", "അരി", "ଚାଉଳ", "چاول", "🍎", "a\nb\n" * 20]
        sale = self.a.sale([line(name=name) for name in names], "495.00")
        self.assertEqual(self.a.do("sale.create", sale)["status"], "ok")
        response = APIClient().get(f"/api/public/bills/{sale['share_token']}/pdf")
        reader = PdfReader(BytesIO(response.content))
        text = "".join(page.extract_text() for page in reader.pages)
        self.assertIn("Item 10", text)  # an emoji-only name still shows a line
        fonts = {str(f.get_object()["/BaseFont"]) for p in reader.pages for f in p["/Resources"]["/Font"].values()}
        for script in ["Tamil", "Bengali", "Gujarati", "Gurmukhi", "Telugu", "Kannada", "Malayalam", "Oriya", "Arabic"]:
            self.assertTrue(any(f"NotoSans{script}" in name for name in fonts), (script, fonts))

    def test_pdf_with_hindi(self):
        response = APIClient().get(f"{self.url}/pdf")
        self.assertEqual(response["Content-Type"], "application/pdf")
        text = PdfReader(BytesIO(response.content)).pages[0].extract_text()
        for expected in (self.sale["number"], "TAX INVOICE", "CGST", "55.00", "₹"):
            self.assertIn(expected, text)
        self.assertNotIn("9876543210", text)


class ShopApiTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture()

    def test_photo_is_resized_and_non_photos_refused(self):
        product = self.a.product()
        url = f"/api/shop/products/{product}/photo"
        response = self.a.client.post(url, {"photo": picture()})
        self.assertEqual(response.status_code, 200)
        from django.conf import settings
        saved = settings.MEDIA_ROOT / response.data["photo"].removeprefix("/media/")
        self.assertEqual(Image.open(saved).size, (640, 480))
        fake = BytesIO(b"<svg onload=alert(1)>")
        fake.name = "x.png"
        self.assertEqual(self.a.client.post(url, {"photo": fake}).status_code, 400)

    def test_profile_validation(self):
        for field, value in [
            ("google_review_url", "https://evil.example/review"), ("google_review_url", "javascript:alert(1)"),
            ("gstin", "123"), ("upi_id", "nope"), ("pincode", "12"),
        ]:
            response = self.a.client.patch("/api/shop/profile", {field: value}, format="json")
            self.assertEqual(response.status_code, 400, field)
            self.assertIn(field, response.data["fields"])
        good = {"gstin": "27abcde1234f1z5", "upi_id": "shop@okaxis",
                "google_review_url": "https://search.google.com/local/writereview?placeid=X"}
        response = self.a.client.patch("/api/shop/profile", good, format="json")
        self.assertEqual(response.data["shop"]["gstin"], "27ABCDE1234F1Z5")

    def test_reports(self):
        sugar = self.a.product()
        self.a.do("sale.create", self.a.sale([line(sugar, qty="2")], "90.00", payment="upi"))
        self.a.do("sale.create", self.a.sale([line()], "45.00"))
        report = self.a.client.get("/api/shop/reports/sales").data
        self.assertEqual((report["bills"], report["total"]), (2, 135))
        self.assertEqual((report["profit"], report["items_without_cost"]), (10, 1))
        self.assertEqual(report["payments"][0], {"payment": "upi", "total": 90, "bills": 1})
        self.assertEqual(self.a.client.get("/api/shop/reports/sales?from=bad").status_code, 400)
        stock = self.a.client.get("/api/shop/reports/stock").data
        self.assertEqual((stock["cost_value"], stock["retail_value"]), (320, 360))

    def test_bill_search(self):
        self.a.do("sale.create", self.a.sale([line()], "45.00", customer_name="Ravi"))
        self.a.do("sale.create", self.a.sale([line()], "45.00", customer_name="Asha"))
        self.assertEqual(self.a.client.get("/api/shop/sales?search=rav").data["count"], 1)
        self.assertEqual(self.a.client.get("/api/shop/sales").data["count"], 2)

    def test_settings_do_not_leak_between_transactions(self):
        with bypass_transaction():
            pass
        self.a.pull()
        self.assertEqual(self.a.client.get("/api/health").status_code, 200)
