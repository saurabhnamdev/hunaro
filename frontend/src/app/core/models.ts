import { paiseText, milliText, toMilli, toPaise } from './format';

export const UNITS = ['pcs', 'kg', 'g', 'ltr', 'ml', 'pkt', 'box', 'dozen', 'bottle', 'strip', 'pair', 'set', 'm', 'bag', 'roll'] as const;
export type Unit = (typeof UNITS)[number];
/** Units sold in fractions. The rest count in whole numbers by default. */
export const LOOSE_UNITS: readonly string[] = ['kg', 'g', 'ltr', 'ml', 'm'];

export interface Category {
  id: string;
  parent: string | null;
  name: string;
  name_hi: string;
  icon: string;
  sort: number;
  deleted?: boolean;
}

/** Prices are paise, quantities are thousandths, tax is basis points. */
export interface Product {
  id: string;
  category: string | null;
  name: string;
  name_hi: string;
  unit: Unit;
  barcode: string;
  buy: number | null;
  sell: number | null;
  tax_bp: number;
  hsn: string;
  track: boolean;
  stock: number;
  low: number | null;
  photo: string;
  deleted?: boolean;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  deleted?: boolean;
}

export type Payment = 'cash' | 'upi' | 'card' | 'other';

export interface SaleItem {
  product: string | null;
  name: string;
  unit: string;
  hsn: string;
  qty: number;
  price: number;
  tax_bp: number;
  gross: number;
  discount: number;
  taxable: number;
  tax: number;
  total: number;
}

export interface Sale {
  id: string;
  number: string;
  sold_at: string;
  customer_name: string;
  customer_phone: string;
  subtotal: number;
  discount_type: 'amount' | 'percent';
  discount_value: number;
  discount: number;
  taxable: number;
  tax: number;
  round_off: number;
  total: number;
  payment: Payment;
  status: 'done' | 'cancelled';
  share_token: string;
  gst_enabled: boolean;
  gstin: string;
  prices_include_tax: boolean;
  items: SaleItem[];
}

export interface ShopProfile {
  id: string;
  type_name: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  gst_enabled: boolean;
  gstin: string;
  prices_include_tax: boolean;
  round_off: boolean;
  upi_id: string;
  google_review_url: string;
  bill_footer: string;
  low_stock_default: string;
}

export interface ShopSummary {
  shop: ShopProfile;
  access: { status: 'active' | 'grace' | 'expired' | 'none'; ends_on: string | null; write_until: string | null; can_write: boolean };
  sms: { available: boolean; left: number };
  app: { name: string; support_phone: string; announcement: string };
}

export interface User {
  id: number;
  name: string;
  phone: string;
  role: 'admin' | 'owner';
  shop: ShopProfile | null;
}

export interface Op {
  seq?: number;
  id: string;
  type: string;
  // Payloads are checked by the server; each builder in shop-store.ts fills them.
  data: Record<string, any>;
  at: string;
}

type Raw = Record<string, any>;
const paise = (value: unknown) => toPaise(value as string);
const bp = (value: unknown) => paise(value) ?? 0;

export function productFromApi(raw: Raw): Product {
  return {
    id: raw['id'], category: raw['category'], name: raw['name'], name_hi: raw['name_hi'], unit: raw['unit'],
    barcode: raw['barcode'], buy: paise(raw['purchase_price']), sell: paise(raw['selling_price']),
    tax_bp: bp(raw['tax_rate']), hsn: raw['hsn'], track: raw['track_stock'], stock: toMilli(raw['stock']) ?? 0,
    low: toMilli(raw['low_stock_at']), photo: raw['photo'], deleted: raw['deleted'],
  };
}

const PRODUCT_API: Record<string, [string, (value: any) => unknown]> = {
  buy: ['purchase_price', (v) => (v === null ? null : paiseText(v))],
  sell: ['selling_price', (v) => (v === null ? null : paiseText(v))],
  tax_bp: ['tax_rate', paiseText],
  low: ['low_stock_at', (v) => (v === null ? null : milliText(v))],
};

/** Only the changed fields, so two phones can edit different fields of one product. */
export function productToApi(changes: Partial<Product>): Raw {
  const out: Raw = {};
  for (const key of ['id', 'category', 'name', 'name_hi', 'unit', 'barcode', 'buy', 'sell', 'tax_bp', 'hsn', 'low'] as const) {
    if (changes[key] === undefined) continue;
    const [name, convert] = PRODUCT_API[key] ?? [key, (v: unknown) => v];
    out[name] = convert(changes[key]);
  }
  return out;
}

export function productChangesFromApi(data: Raw): Partial<Product> {
  const out: Raw = {};
  for (const key of ['category', 'name', 'name_hi', 'unit', 'barcode', 'hsn']) if (key in data) out[key] = data[key];
  if ('purchase_price' in data) out['buy'] = paise(data['purchase_price']);
  if ('selling_price' in data) out['sell'] = paise(data['selling_price']);
  if ('tax_rate' in data) out['tax_bp'] = bp(data['tax_rate']);
  if ('low_stock_at' in data) out['low'] = toMilli(data['low_stock_at']);
  return out;
}

const SALE_MONEY = ['subtotal', 'discount_value', 'discount', 'taxable', 'tax', 'round_off', 'total'];
const ITEM_MONEY = ['price', 'gross', 'discount', 'taxable', 'tax', 'total'];

export function saleFromApi(raw: Raw): Sale {
  const sale: Raw = { ...raw };
  sale['sold_at'] = new Date(raw['sold_at']).toISOString(); // one format, so text sorting works
  for (const key of SALE_MONEY) sale[key] = bp(raw[key]);
  sale['items'] = raw['items'].map((item: Raw) => {
    const out: Raw = { ...item, product: item['product'] ?? null, qty: toMilli(item['qty']) ?? 0, tax_bp: bp(item['tax_rate']) };
    for (const key of ITEM_MONEY) out[key] = bp(item[key]);
    return out;
  });
  return sale as Sale;
}
