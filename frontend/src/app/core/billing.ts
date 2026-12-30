/**
 * Bill arithmetic. The same algorithm is in backend/store/billing.py.
 *
 * Money is integer paise, quantity is integer thousandths, tax rates are basis
 * points (18% = 1800). Both versions are tested against docs/bill-vectors.json.
 */
export interface LineIn {
  price: number;
  qty: number;
  tax_bp: number;
}

export interface LineOut {
  gross: number;
  discount: number;
  taxable: number;
  tax: number;
  total: number;
}

export interface BillTotals {
  subtotal: number;
  discount: number;
  taxable: number;
  tax: number;
  round_off: number;
  total: number;
  lines: LineOut[];
}

export interface BillOptions {
  discount_type: 'amount' | 'percent';
  /** Paise for "amount", basis points for "percent". */
  discount_value: number;
  gst_enabled: boolean;
  prices_include_tax: boolean;
  round_off: boolean;
}

/** a × b ÷ c rounded half up. BigInt keeps large products exact. */
function mulDiv(a: number, b: number, c: number): number {
  const divisor = BigInt(c);
  return Number((2n * BigInt(a) * BigInt(b) + divisor) / (2n * divisor));
}

export function computeBill(lines: LineIn[], options: BillOptions): BillTotals {
  const gross = lines.map((line) => mulDiv(line.price, line.qty, 1000));
  const subtotal = gross.reduce((sum, value) => sum + value, 0);
  const discount =
    options.discount_type === 'percent'
      ? mulDiv(subtotal, Math.min(options.discount_value, 10000), 10000)
      : Math.min(options.discount_value, subtotal);

  // Share the discount using running totals so the parts always add up exactly.
  let runningGross = 0;
  let runningDiscount = 0;
  const out = lines.map((line, index) => {
    runningGross += gross[index];
    const upTo = subtotal ? Number((BigInt(discount) * BigInt(runningGross)) / BigInt(subtotal)) : 0;
    const share = upTo - runningDiscount;
    runningDiscount = upTo;

    const net = gross[index] - share;
    const rate = options.gst_enabled ? line.tax_bp : 0;
    const tax = options.prices_include_tax ? mulDiv(net, rate, 10000 + rate) : mulDiv(net, rate, 10000);
    const taxable = options.prices_include_tax ? net - tax : net;
    return { gross: gross[index], discount: share, taxable, tax, total: taxable + tax };
  });

  const taxable = out.reduce((sum, line) => sum + line.taxable, 0);
  const tax = out.reduce((sum, line) => sum + line.tax, 0);
  const exact = taxable + tax;
  const total = options.round_off ? mulDiv(exact, 1, 100) * 100 : exact;
  return { subtotal, discount, taxable, tax, round_off: total - exact, total, lines: out };
}
