"""Bill PDF. HarfBuzz shaping is on so Hindi names print correctly."""
from decimal import Decimal
from functools import cache
from io import BytesIO

import segno
from django.conf import settings
from django.utils import timezone
from fontTools.ttLib import TTFont
from fpdf import FPDF

from .sms import bill_url

FONTS = settings.BASE_DIR / "assets" / "fonts"
GREY = (110, 110, 110)
# Unicode block of each script and the font that draws it.
SCRIPTS = {
    "Devanagari": (0x0900, 0x097F), "Bengali": (0x0980, 0x09FF), "Gurmukhi": (0x0A00, 0x0A7F),
    "Gujarati": (0x0A80, 0x0AFF), "Oriya": (0x0B00, 0x0B7F), "Tamil": (0x0B80, 0x0BFF),
    "Telugu": (0x0C00, 0x0C7F), "Kannada": (0x0C80, 0x0CFF), "Malayalam": (0x0D00, 0x0D7F),
    "Arabic": (0x0600, 0x06FF),
}
JOINERS = {0x200C, 0x200D}


@cache
def _latin():
    return frozenset(TTFont(FONTS / "NotoSans-Regular.ttf").getBestCmap())


def printable(text):
    """Remove characters no font can draw, such as emoji."""
    ranges = SCRIPTS.values()
    kept = (c for c in text if ord(c) in _latin() or ord(c) in JOINERS or any(a <= ord(c) <= b for a, b in ranges))
    return " ".join("".join(kept).split())


def money(value):
    """1234567.5 -> 12,34,567.50 (Indian grouping)."""
    sign = "-" if value < 0 else ""
    whole, _, fraction = f"{abs(value):.2f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    while head:
        head, tail = head[:-2], f"{head[-2:]},{tail}"
    return f"{sign}{tail}.{fraction}"


def quantity(value):
    text = f"{value:.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _qr(data):
    buffer = BytesIO()
    segno.make(data, error="m").save(buffer, kind="png", scale=8, border=1)
    buffer.seek(0)
    return buffer


class BillPDF(FPDF):
    def __init__(self, text):
        super().__init__(format="A5")
        self.add_font("Main", "", FONTS / "NotoSans-Regular.ttf")
        self.add_font("Main", "B", FONTS / "NotoSans-Bold.ttf")
        needed = [name for name, (first, last) in SCRIPTS.items() if any(first <= ord(c) <= last for c in text)]
        for name in needed:
            self.add_font(name, "", FONTS / f"NotoSans{name}-Regular.ttf")
            self.add_font(name, "B", FONTS / f"NotoSans{name}-Bold.ttf")
        self.set_fallback_fonts(needed, exact_match=False)
        self.set_text_shaping(True)
        self.set_margins(10, 10)
        self.set_auto_page_break(True, 12)

    def footer(self):
        self.set_y(-9)
        self.set_font("Main", size=7)
        self.set_text_color(*GREY)
        self.cell(0, 4, f"Page {self.page_no()} / {{nb}}", align="C")
        self.set_text_color(0)


def render_bill(sale, shop):
    items = list(sale.items.all())
    names = [printable(item.name) or f"Item {number}" for number, item in enumerate(items, start=1)]
    shop_name = printable(shop.name) or "Bill"
    place = printable(", ".join(p for p in [shop.address, shop.city, shop.state, shop.pincode] if p))
    customer = printable("  ".join(p for p in [sale.customer_name, sale.customer_phone] if p))
    footer = printable(shop.bill_footer) or "Thank you! Please visit again."
    pdf = BillPDF("".join([*names, shop_name, place, customer, footer]))
    pdf.set_title(f"Bill {sale.number}")
    pdf.add_page()
    width = pdf.epw

    pdf.set_font("Main", "B", 15)
    pdf.multi_cell(width, 7, shop_name, align="C", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Main", size=8.5)
    contact = "   ".join(p for p in [
        f"Phone: {printable(shop.phone)}" if shop.phone else "", f"GSTIN: {sale.gstin}" if sale.gstin else "",
    ] if p)
    for text in (place, contact):
        if text:
            pdf.multi_cell(width, 4.5, text, align="C", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    pdf.set_font("Main", "B", 10)
    title = "TAX INVOICE" if sale.gst_enabled and sale.gstin else "BILL"
    pdf.cell(width, 6, title, align="C", border="TB", new_x="LMARGIN", new_y="NEXT")
    if sale.status == "cancelled":
        pdf.set_text_color(190, 0, 0)
        pdf.cell(width, 7, "CANCELLED", align="C", new_x="LMARGIN", new_y="NEXT")
        pdf.set_text_color(0)
    pdf.ln(1.5)
    pdf.set_font("Main", size=9)
    sold_at = timezone.localtime(sale.sold_at)
    pdf.cell(width / 2, 5, f"Bill no: {sale.number}")
    pdf.cell(width / 2, 5, sold_at.strftime("%d %b %Y, %I:%M %p"), align="R", new_x="LMARGIN", new_y="NEXT")
    if customer:
        pdf.multi_cell(width, 5, f"Customer: {customer}", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    pdf.set_font("Main", size=8.5)
    header, widths, align = ["Item", "Qty", "Rate", "Amount"], [58, 24, 22, 24], ["L", "R", "R", "R"]
    if sale.gst_enabled:
        header, widths = ["Item", "Qty", "Rate", "GST", "Amount"], [48, 24, 21, 12, 23]
        align = ["L", "R", "R", "R", "R"]
    with pdf.table(
        col_widths=widths, text_align=align, line_height=5, borders_layout="HORIZONTAL_LINES", padding=0.6
    ) as table:
        table.row(header)
        for name, item in zip(names, items, strict=True):
            if item.hsn and sale.gst_enabled:
                name = f"{name}\nHSN {item.hsn}"
            cells = [name, f"{quantity(item.qty)} {item.unit}", money(item.price)]
            if sale.gst_enabled:
                cells.append(f"{quantity(item.tax_rate)}%")
            table.row([*cells, money(item.gross)])
    pdf.ln(2)

    def line(label, value, bold=False):
        pdf.set_font("Main", "B" if bold else "", 12 if bold else 9)
        height = 8 if bold else 5
        pdf.cell(width - 34, height, label, align="R")
        pdf.cell(34, height, value, align="R", new_x="LMARGIN", new_y="NEXT")

    line("Subtotal", money(sale.subtotal))
    if sale.discount:
        line("Discount", f"-{money(sale.discount)}")
    if sale.gst_enabled and sale.tax:
        half = (sale.tax / 2).quantize(Decimal("0.01"), rounding="ROUND_DOWN")
        line("Taxable amount", money(sale.taxable))
        line("CGST", money(half))
        line("SGST", money(sale.tax - half))
    if sale.round_off:
        line("Round off", money(sale.round_off))
    line("Total", f"₹ {money(sale.total)}", bold=True)
    pdf.set_font("Main", size=9)
    pdf.cell(width, 5, f"Paid by: {sale.get_payment_display().replace('Upi', 'UPI')}", align="R",
             new_x="LMARGIN", new_y="NEXT")

    codes = [("View this bill online", bill_url(sale))]
    if shop.google_review_url:
        codes.append(("Rate us on Google", shop.google_review_url))
    if pdf.will_page_break(38):
        pdf.add_page()
    pdf.ln(3)
    top, column = pdf.get_y(), width / len(codes)
    pdf.set_font("Main", size=8)
    for index, (label, data) in enumerate(codes):
        left = pdf.l_margin + index * column
        pdf.image(_qr(data), x=left + (column - 24) / 2, y=top, w=24)
        pdf.set_xy(left, top + 24.5)
        pdf.cell(column, 4, label, align="C")
    pdf.set_xy(pdf.l_margin, top + 30)
    pdf.multi_cell(width, 4.5, footer, align="C")
    return bytes(pdf.output())
