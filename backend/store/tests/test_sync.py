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
from store.sms import send_waiting, sms_left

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


class ReviewedTests(ClearCacheMixin, TestCase):
    """Cases found during review."""

    def setUp(self):
        super().setUp()
        self.a = ShopFixture()

    def test_unstorable_text_does_not_block_the_queue(self):
        good = new_id()
        with mock.patch.dict(sync.OPERATIONS, {"boom": (sync.SaleRefIn, mock.Mock(side_effect=ZeroDivisionError))}):
            results = self.a.push(
                (new_id(), "product.save", {"id": new_id(), "name": "X", "unit": "k\x00g"}),
                (new_id(), "boom", {"id": new_id()}),
                (new_id(), "product.save", {"id": good, "name": "Rice"}),
            )
        self.assertEqual([r["status"] for r in results], ["rejected", "rejected", "ok"])

    def test_deleted_customer_frees_the_number(self):
        x, y = new_id(), new_id()
        self.a.do("customer.save", {"id": x, "name": "X", "phone": "9876543210"})
        self.a.do("customer.save", {"id": y, "name": "Y", "phone": "9876543211"})
        self.assertEqual(self.a.do("customer.save", {"id": y, "phone": "9876543210"})["status"], "rejected")
        self.a.do("customer.delete", {"id": x})
        self.assertEqual(self.a.do("customer.save", {"id": y, "phone": "9876543210"})["status"], "ok")
        self.a.do("sale.create", self.a.sale([line()], "45.00", customer_phone="9876543210"))
        self.assertEqual([c["id"] for c in self.a.pull()["customers"]], [y])

    def test_subcategory_of_deleted_category_moves_to_top(self):
        top, sub = new_id(), new_id()
        self.a.do("category.save", {"id": top, "name": "Food"})
        self.a.do("category.delete", {"id": top})
        self.a.do("category.save", {"id": sub, "name": "Rice", "parent": top})
        row = next(c for c in self.a.pull()["categories"] if c["id"] == sub)
        self.assertIsNone(row["parent"])

    def test_cancelling_sends_products_again(self):
        sugar = self.a.product(opening_stock=None)
        sale = self.a.sale([line(sugar)], "45.00")
        self.a.do("sale.create", sale)
        for _ in range(2):
            version = self.a.pull()["version"]
            self.a.do("sale.cancel", {"id": sale["id"]})
            changes = self.a.pull(version)
            self.assertEqual([p["id"] for p in changes["products"]], [sugar])
            self.assertEqual(changes["sales"][0]["status"], "cancelled")

    def test_old_cancelled_bill_reaches_other_devices(self):
        old = (timezone.now() - timedelta(days=35)).isoformat()
        sale = {**self.a.sale([line()], "45.00"), "sold_at": old}
        self.a.do("sale.create", sale)
        version = self.a.pull()["version"]
        self.a.do("sale.cancel", {"id": sale["id"]})
        self.assertEqual(len(self.a.pull(version)["sales"]), 1)
        self.assertEqual(self.a.pull(0)["sales"], [])

    def test_bad_requests_are_400(self):
        get = self.a.client.get
        self.assertEqual(get("/api/shop/sales?search=%00").status_code, 200)
        self.assertEqual(get("/api/shop/reports/sales?to=9999-12-31").status_code, 400)
        self.assertEqual(get("/api/shop/sales?to=0001-01-02").status_code, 400)
        bad = self.a.client.patch("/api/shop/profile", {"google_review_url": "https://["}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.a.push(device=new_id(), expect=400)["code"], "unknown_device")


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
        return self.a.do("sms.send", {"sale": self.sale["id"], "phone": phone})

    def message(self):
        set_bypass()
        return SmsMessage.objects.latest("id")

    def test_request_only_queues_and_worker_sends(self):
        self.assertEqual(self.send()["status"], "ok")
        self.assertEqual(self.message().status, "queued")
        with self.assertLogs("store.sms") as logs:
            send_waiting()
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

    def msg91(self, **behaviour):
        with override_settings(SMS_PROVIDER="msg91", MSG91_AUTH_KEY="k", MSG91_TEMPLATE_ID="t"):
            with mock.patch("store.sms.requests.post", **behaviour) as post:
                send_waiting()
        return post

    @staticmethod
    def reply(status, body):
        return {"return_value": mock.Mock(status_code=status, ok=status < 400, json=lambda: body)}

    def test_msg91_success(self):
        self.send()
        post = self.msg91(**self.reply(200, {"type": "success"}))
        self.assertEqual(post.call_args.kwargs["json"]["recipients"][0]["mobiles"], "919876543210")
        self.assertEqual(self.message().status, "sent")

    def test_no_answer_is_never_repeated_and_is_counted(self):
        self.send()
        before = sms_left(self.a.shop)
        self.msg91(side_effect=requests.ReadTimeout)
        self.assertEqual(self.message().status, "unknown")
        self.assertEqual(self.msg91(side_effect=requests.ReadTimeout).call_count, 0)
        set_bypass()
        self.assertEqual(sms_left(self.a.shop), before)

    def test_connection_failure_is_retried_later(self):
        self.send()
        self.msg91(side_effect=requests.ConnectTimeout)
        self.assertEqual((self.message().status, self.message().attempts), ("queued", 1))
        self.assertEqual(self.msg91(side_effect=requests.ConnectTimeout).call_count, 0)  # waits first
        SmsMessage.objects.update(created_at=timezone.now() - timedelta(minutes=6))
        self.msg91(**self.reply(200, {"type": "success"}))
        self.assertEqual(self.message().status, "sent")

    def test_strange_replies_do_not_stop_other_messages(self):
        for _ in range(2):
            self.send()
        self.assertEqual(self.msg91(**self.reply(200, ["odd"])).call_count, 2)
        self.assertEqual(self.message().status, "failed")
        set_bypass()
        self.assertEqual(sms_left(self.a.shop), 5)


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
