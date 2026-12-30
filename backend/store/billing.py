"""Bill arithmetic. The same algorithm is in frontend/src/app/core/billing.ts.

Money is integer paise, quantity is integer thousandths, tax rates are basis
points (18% = 1800). Both versions are tested against docs/bill-vectors.json.
"""
from dataclasses import dataclass, field


def _round_div(a, b):
    """a / b rounded half up, for non-negative integers."""
    return (2 * a + b) // (2 * b)


@dataclass
class Line:
    price: int
    qty: int
    tax_bp: int = 0
    gross: int = 0
    discount: int = 0
    taxable: int = 0
    tax: int = 0
    total: int = 0


@dataclass
class Bill:
    lines: list = field(default_factory=list)
    subtotal: int = 0
    discount: int = 0
    taxable: int = 0
    tax: int = 0
    round_off: int = 0
    total: int = 0


def compute_bill(lines, discount_type, discount_value, gst_enabled, prices_include_tax, round_off):
    """discount_value is paise for "amount", basis points for "percent"."""
    bill = Bill(lines=lines)
    for line in lines:
        line.gross = _round_div(line.price * line.qty, 1000)
        bill.subtotal += line.gross

    if discount_type == "percent":
        bill.discount = _round_div(bill.subtotal * min(discount_value, 10000), 10000)
    else:
        bill.discount = min(discount_value, bill.subtotal)

    # Share the discount using running totals so the parts always add up exactly.
    running_gross = running_discount = 0
    for line in lines:
        running_gross += line.gross
        upto = bill.discount * running_gross // bill.subtotal if bill.subtotal else 0
        line.discount = upto - running_discount
        running_discount = upto

        net = line.gross - line.discount
        rate = line.tax_bp if gst_enabled else 0
        if prices_include_tax:
            line.tax = _round_div(net * rate, 10000 + rate)
            line.taxable = net - line.tax
        else:
            line.tax = _round_div(net * rate, 10000)
            line.taxable = net
        line.total = line.taxable + line.tax
        bill.taxable += line.taxable
        bill.tax += line.tax

    exact = bill.taxable + bill.tax
    bill.total = _round_div(exact, 100) * 100 if round_off else exact
    bill.round_off = bill.total - exact
    return bill
