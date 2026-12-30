import { Injectable, computed, inject, signal } from '@angular/core';
import { computeBill } from '../core/billing';
import { Payment, Product } from '../core/models';
import { CartLine, NewSale, ShopStore } from '../core/shop-store';

const EMPTY: NewSale = { lines: [], discount_type: 'amount', discount_value: 0, payment: 'cash', customer_name: '', customer_phone: '' };

export function cartLine(p: Product, qty = 1000): CartLine {
  return { product: p.id, name: p.name, unit: p.unit, qty, price: p.sell ?? 0, tax_bp: p.tax_bp, listed: p.sell ?? undefined };
}

/** The bill being made. Kept on the device, so closing the app does not lose it. */
@Injectable({ providedIn: 'root' })
export class Cart {
  private store = inject(ShopStore);
  private key = '';
  readonly bill = signal<NewSale>(EMPTY);
  readonly count = computed(() => this.bill().lines.length);
  readonly totals = computed(() => computeBill(this.bill().lines, this.store.billOptions(this.bill())));
  readonly quantities = computed(() => {
    const sums = new Map<string, number>();
    for (const { product, qty } of this.bill().lines) if (product) sums.set(product, (sums.get(product) ?? 0) + qty);
    return sums;
  });

  constructor() {
    // The same bill may be open in another tab.
    window.addEventListener('storage', (event) => {
      if (this.key && event.key === this.key) this.load();
    });
  }

  open(shopId: string) {
    this.key = `shopapp-cart-${shopId}`;
    this.load();
  }

  private load() {
    try {
      this.bill.set({ ...EMPTY, ...JSON.parse(localStorage.getItem(this.key) ?? '{}') });
    } catch {
      this.bill.set(EMPTY);
    }
  }

  update(changes: Partial<NewSale>) {
    this.bill.update((bill) => ({ ...bill, ...changes }));
    localStorage.setItem(this.key, JSON.stringify(this.bill()));
  }

  /** Bring an unfinished bill up to date with today's prices, except prices typed by hand. */
  refreshPrices() {
    let changed = false;
    const lines = this.bill().lines.map((line) => {
      const product = this.store.productMap().get(line.product ?? '');
      if (!product || product.sell === null || line.listed === undefined) return line;
      const price = line.price === line.listed ? product.sell : line.price;
      if (price === line.price && product.sell === line.listed && product.tax_bp === line.tax_bp) return line;
      changed = true;
      return { ...line, price, listed: product.sell, tax_bp: product.tax_bp };
    });
    if (changed) this.update({ lines });
    return changed;
  }

  clear() {
    this.update(EMPTY);
  }

  setPayment(payment: Payment) {
    this.update({ payment });
  }

  /** Add to the bill, joining with a line that has the same product and price. */
  add(product: Product, qty: number) {
    this.addLine(cartLine(product, qty));
  }

  addLine(line: CartLine) {
    const lines = [...this.bill().lines];
    const index = lines.findIndex((l) => l.product && l.product === line.product && l.price === line.price);
    if (index >= 0) lines[index] = { ...lines[index], qty: lines[index].qty + line.qty };
    else lines.push(line);
    this.update({ lines });
  }

  replace(index: number, line: CartLine | null) {
    const lines = [...this.bill().lines];
    if (line) lines[index] = line;
    else lines.splice(index, 1);
    this.update({ lines });
  }

  /** One less; removes the line at zero. */
  reduce(productId: string) {
    const index = this.bill().lines.map((l) => l.product).lastIndexOf(productId);
    if (index < 0) return;
    const line = this.bill().lines[index];
    this.replace(index, line.qty > 1000 ? { ...line, qty: line.qty - 1000 } : null);
  }
}
