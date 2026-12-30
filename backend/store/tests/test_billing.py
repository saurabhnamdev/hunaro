import json

from django.conf import settings
from django.test import SimpleTestCase

from store.billing import Line, compute_bill


class BillingTests(SimpleTestCase):
    def test_tax_included_with_discount(self):
        # 2 x 118.00 at 18% inclusive, less 10%: 212.40 = 180.00 + 32.40 tax
        bill = compute_bill([Line(11800, 2000, 1800)], "percent", 1000, True, True, True)
        self.assertEqual((bill.subtotal, bill.discount, bill.taxable, bill.tax), (23600, 2360, 18000, 3240))
        self.assertEqual((bill.total, bill.round_off), (21200, -40))

    def test_tax_added_on_top(self):
        # 100.00 at 5% plus 50.00 at 0%
        bill = compute_bill([Line(10000, 1000, 500), Line(5000, 1000, 0)], "amount", 0, True, False, False)
        self.assertEqual((bill.taxable, bill.tax, bill.total), (15000, 500, 15500))

    def test_no_tax_when_gst_is_off(self):
        bill = compute_bill([Line(4500, 250, 1800)], "amount", 0, False, True, True)
        self.assertEqual((bill.subtotal, bill.tax, bill.total, bill.round_off), (1125, 0, 1100, -25))

    def test_discount_never_exceeds_bill(self):
        bill = compute_bill([Line(1000, 1000), Line(500, 1000)], "amount", 99999, False, True, True)
        self.assertEqual((bill.discount, bill.total), (1500, 0))

    def test_shared_vectors(self):
        cases = json.loads((settings.BASE_DIR.parent / "docs/bill-vectors.json").read_text())
        for case in cases:
            with self.subTest(case["name"]):
                bill = compute_bill(
                    [Line(i["price"], i["qty"], i["tax_bp"]) for i in case["lines"]], case["discount_type"],
                    case["discount_value"], case["gst_enabled"], case["prices_include_tax"], case["round_off"],
                )
                expect = case["expect"]
                for key in ("subtotal", "discount", "taxable", "tax", "round_off", "total"):
                    self.assertEqual(getattr(bill, key), expect[key], key)
                self.assertEqual(
                    [[i.gross, i.discount, i.taxable, i.tax, i.total] for i in bill.lines], expect["lines"]
                )
                self.assertEqual(sum(i.discount for i in bill.lines), bill.discount)
                self.assertTrue(all(0 <= i.discount <= i.gross for i in bill.lines))
