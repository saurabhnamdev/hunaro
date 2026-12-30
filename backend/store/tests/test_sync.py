import threading
from datetime import timedelta
from decimal import Decimal
from unittest import mock

import requests
from django.db import connection
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from core.models import Subscription
from core.tenancy import bypass_transaction, set_bypass
from store import sync
from store.models import Sale, SmsMessage, StockMovement

from .base import ClearCacheMixin, ShopFixture, line, new_id


class SaleTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture()

    def test_sale_reduces_stock_and_records_history(self):
        sugar = self.a.product()
        sale = self.a.sale([line(sugar, qty="2.5")], "113.00")
        result = self.a.do("sale.create", sale)
        self.assertEqual((result["status"], result["number"]), ("ok", sale["number"]))
        self.assertEqual(self.a.stock(sugar), Decimal("7.5"))
        rows = self.a.client.get(f"/api/shop/movements?product={sugar}").data["results"]
        self.assertEqual([r["reason"] for r in rows], ["sale", "opening"])
        self.assertEqual(rows[0]["bill"], sale["number"])
        saved = self.a.pull()["sales"][0]
        self.assertEqual((saved["total"], saved["subtotal"], saved["round_off"]), ("113.00", "112.50", "0.50"))

    def test_repeating_an_operation_changes_nothing(self):
        sugar = self.a.product()
        op = (new_id(), "sale.create", self.a.sale([line(sugar)], "45.00"))
        first = self.a.push(op)
        self.assertEqual(self.a.push(op), first)
        # The same bill under a new operation id is also recorded only once.
        self.assertEqual(self.a.do("sale.create", op[2])["number"], op[2]["number"])
        self.assertEqual(self.a.stock(sugar), Decimal(9))
        self.assertEqual(len(self.a.pull()["sales"]), 1)

    def test_clashing_number_is_replaced_not_lost(self):
        first = self.a.sale([line()], "45.00")
        second = {**self.a.sale([line()], "45.00"), "number": first["number"]}
        self.a.do("sale.create", first)
        number = self.a.do("sale.create", second)["number"]
        self.assertNotEqual(number, first["number"])
        self.assertRegex(number, r"^\d{4}-A-00002$")
        self.assertLessEqual(len(number), 16)

    def test_number_from_another_device_code_is_replaced(self):
        sale = {**self.a.sale([line()], "45.00"), "number": "2627-ZZ-00001"}
        self.assertIn("-A-", self.a.do("sale.create", sale)["number"])

    def test_sale_goes_through_when_stock_is_short(self):
        sugar = self.a.product(opening_stock="1")
        self.a.do("sale.create", self.a.sale([line(sugar, qty="3")], "135.00"))
        self.assertEqual(self.a.stock(sugar), Decimal(-2))

    def test_untracked_product_has_no_stock_movements(self):
        sugar = self.a.product(opening_stock=None)
        self.a.do("sale.create", self.a.sale([line(sugar)], "45.00"))
        set_bypass()
        self.assertFalse(StockMovement.objects.filter(product=sugar).exists())
        self.a.do("stock.adjust", {"id": new_id(), "product": sugar, "delta": "5", "reason": "purchase",
                                   "at": timezone.now().isoformat()})
        self.assertEqual(self.a.stock(sugar), Decimal(5))

    def test_cancel_returns_stock_once(self):
        sugar = self.a.product()
        sale = self.a.sale([line(sugar, qty="4")], "180.00")
        self.a.do("sale.create", sale)
        for _ in range(2):
            self.assertEqual(self.a.do("sale.cancel", {"id": sale["id"]})["status"], "ok")
        self.assertEqual(self.a.stock(sugar), Decimal(10))
        self.assertEqual(self.a.client.get("/api/shop/reports/sales").data["bills"], 0)

    def test_server_recalculates_totals(self):
        self.a.do("sale.create", self.a.sale([line(price="100.00")], "1.00"))
        self.assertEqual(self.a.pull()["sales"][0]["total"], "100.00")

    def test_customer_is_saved_from_bill_and_not_duplicated(self):
        for name in ("Ravi", ""):
            sale = self.a.sale([line()], "45.00", customer_phone="+91 98765 43210", customer_name=name)
            self.assertEqual(self.a.do("sale.create", sale)["status"], "ok")
        customers = self.a.pull()["customers"]
        self.assertEqual([(c["name"], c["phone"]) for c in customers], [("Ravi", "9876543210")])
        existing = customers[0]["id"]
        result = self.a.do("customer.save", {"id": new_id(), "name": "Ravi K", "phone": "9876543210"})
        self.assertEqual(result["row_id"], existing)

    def test_future_clock_is_corrected(self):
        ahead = (timezone.now() + timedelta(days=400)).isoformat()
        sale = {**self.a.sale([line()], "45.00"), "sold_at": ahead}
        self.a.do("sale.create", sale)
        set_bypass()
        self.assertLessEqual(Sale.objects.get(pk=sale["id"]).sold_at, timezone.now())

    def test_financial_year(self):
        at = timezone.make_aware
        from datetime import datetime
        self.assertEqual(sync.financial_year(at(datetime(2027, 3, 31, 23, 59))), "2627")
        self.assertEqual(sync.financial_year(at(datetime(2027, 4, 1, 0, 0))), "2728")

    def test_bad_input_is_rejected_without_blocking_the_rest(self):
        good = new_id()
        results = self.a.push(
            (new_id(), "product.save", {"id": new_id(), "name": "X", "selling_price": "-5"}),
            (new_id(), "sale.create", {"id": new_id()}),
            (new_id(), "made.up", {}),
            (new_id(), "product.save", {"id": good, "name": "Rice"}),
        )
        self.assertEqual([r["status"] for r in results], ["rejected", "rejected", "rejected", "ok"])
        self.assertTrue(all(r.get("message") for r in results[:3]))


class CatalogTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture()

    def category(self, name, parent=None):
        pk = new_id()
        self.assertEqual(self.a.do("category.save", {"id": pk, "name": name, "parent": parent})["status"], "ok")
        return pk

    def test_two_levels_only(self):
        top = self.category("Food")
        sub = self.category("Rice", top)
        result = self.a.do("category.save", {"id": new_id(), "name": "Too deep", "parent": sub})
        self.assertEqual(result["status"], "rejected")
        other = self.category("Other")
        self.assertEqual(self.a.do("category.save", {"id": top, "parent": other})["status"], "rejected")

    def test_deleting_a_category_keeps_its_products(self):
        top = self.category("Food")
        sub = self.category("Rice", top)
        product = self.a.product(category=sub)
        version = self.a.pull()["version"]
        self.a.do("category.delete", {"id": sub})
        changes = self.a.pull(version)
        self.assertTrue(changes["categories"][0]["deleted"])
        self.assertEqual(str(changes["products"][0]["category"]), top)
        self.assertEqual(changes["products"][0]["id"], product)

    def test_partial_edit_keeps_other_fields(self):
        product = self.a.product()
        self.a.do("product.save", {"id": product, "selling_price": "50.00"})
        row = self.a.pull()["products"][0]
        self.assertEqual((row["selling_price"], row["purchase_price"], row["stock"]), ("50.00", "40.00", "10.000"))

    def test_pull_pages_never_skip_or_split(self):
        ids = {self.a.product(name=f"P{n}") for n in range(7)}
        cat = self.category("Bulk")
        for pk in list(ids)[:5]:
            self.a.do("product.save", {"id": pk, "category": cat})
        self.a.do("category.delete", {"id": cat})  # five products share one version
        with mock.patch.object(sync, "PULL_LIMIT", 2):
            since, seen, more = 0, set(), True
            for _ in range(20):
                page = self.a.pull(since)
                seen |= {p["id"] for p in page["products"]}
                since, more = page["version"], page["more"]
                if not more:
                    break
        self.assertFalse(more)
        self.assertEqual(seen, ids)

    def test_ended_plan_blocks_new_work_but_not_reading(self):
        today = timezone.localdate()
        Subscription.objects.filter(shop=self.a.shop).update(ends_on=today - timedelta(days=3))
        self.assertEqual(self.a.pull()["access"]["status"], "grace")
        self.a.product()
        Subscription.objects.filter(shop=self.a.shop).update(ends_on=today - timedelta(days=30))
        error = self.a.push((new_id(), "product.save", {"id": new_id(), "name": "X"}), expect=402)
        self.assertEqual(error["code"], "subscription_ended")
        self.assertEqual(self.a.pull()["access"]["status"], "expired")


class SmsTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture()
        self.sale = self.a.sale([line()], "45.00")
        self.a.do("sale.create", self.sale)

    def send(self, phone="9876543210"):
        with self.captureOnCommitCallbacks(execute=True):
            return self.a.do("sms.send", {"sale": self.sale["id"], "phone": phone})

    def message(self):
        set_bypass()
        return SmsMessage.objects.latest("id")

    def test_sms_is_sent_after_commit(self):
        with self.assertLogs("store.sms") as logs:
            self.assertEqual(self.send()["status"], "ok")
        self.assertIn(f"https://bills.example.test/b/{self.sale['share_token']}", logs.output[0])
        self.assertEqual(self.message().status, "sent")

    def test_limits(self):
        for _ in range(3):
            self.assertEqual(self.send()["status"], "ok")
        self.assertEqual(self.send()["code"], "sms_repeat")
        set_bypass()
        for _ in range(2):
            SmsMessage.objects.create(shop=self.a.shop, sale_id=self.sale["id"], phone="9876543210")
        self.assertEqual(self.send()["code"], "sms_limit")

    @override_settings(SMS_PROVIDER="none")
    def test_switched_off(self):
        self.assertEqual(self.send()["code"], "sms_off")

    @override_settings(SMS_PROVIDER="msg91", MSG91_AUTH_KEY="k", MSG91_TEMPLATE_ID="t")
    def test_msg91_request_and_retry(self):
        from store.sms import send_message

        with mock.patch("store.sms.requests.post", side_effect=requests.Timeout):
            self.send()
        self.assertEqual((self.message().status, self.message().attempts), ("queued", 1))
        with mock.patch("store.sms.requests.post") as post:
            post.return_value.json.return_value = {"type": "success"}
            send_message(self.a.shop.pk, self.message().pk)
        self.assertEqual(post.call_args.kwargs["json"]["recipients"][0]["mobiles"], "919876543210")
        self.assertEqual(self.message().status, "sent")


class ConcurrencyTests(ClearCacheMixin, TransactionTestCase):
    """Real parallel transactions, as when several phones sync at once."""

    def in_parallel(self, *jobs):
        errors = []

        def run(job):
            try:
                job()
            except BaseException as error:
                errors.append(error)
            finally:
                connection.close()

        threads = [threading.Thread(target=run, args=(job,)) for job in jobs]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        self.assertEqual(errors, [])

    def test_parallel_sales_keep_stock_exact(self):
        a = ShopFixture()
        sugar = a.product(opening_stock="100")
        clients = [a.sign_in() for _ in range(6)]
        sales = [[a.sale([line(sugar)], "45.00") for _ in range(5)] for _ in clients]
        self.in_parallel(*[
            lambda c=c, batch=batch: [a.push((new_id(), "sale.create", s), client=c) for s in batch]
            for c, batch in zip(clients, sales, strict=True)
        ])
        self.assertEqual(a.stock(sugar), Decimal(70))
        with bypass_transaction():
            self.assertEqual(sum(StockMovement.objects.values_list("delta", flat=True)), Decimal(70))
            self.assertEqual(Sale.objects.values("number").distinct().count(), 30)

    def test_same_request_sent_twice_at_once(self):
        a = ShopFixture()
        sugar = a.product()
        op = (new_id(), "sale.create", a.sale([line(sugar)], "45.00"))
        clients = [a.sign_in() for _ in range(5)]
        self.in_parallel(*[lambda c=c: a.push(op, client=c) for c in clients])
        self.assertEqual(a.stock(sugar), Decimal(9))

    def test_devices_get_different_codes(self):
        a = ShopFixture()
        clients = [a.sign_in() for _ in range(6)]
        codes = []
        self.in_parallel(*[
            lambda c=c: codes.append(c.post("/api/shop/device", {"id": new_id()}, format="json").data["code"])
            for c in clients
        ])
        self.assertEqual(len(set(codes)), 6)
