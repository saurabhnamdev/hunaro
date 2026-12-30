import { Injectable, computed, inject, signal } from '@angular/core';
import { computeBill } from '../core/billing';
import { Payment, Product } from '../core/models';
import { CartLine, NewSale, ShopStore } from '../core/shop-store';

const EMPTY: NewSale = { lines: [], discount_type: 'amount', discount_value: 0, payment: 'cash', customer_name: '', customer_phone: '' };

/** The bill being made. Kept on the device, so closing the app does not lose it. */
@Injectable({ providedIn: 'root' })
export class Cart {
  private store = inject(ShopStore);
  private key = '';
  readonly bill = signal<NewSale>(EMPTY);
  readonly count = computed(() => this.bill().lines.length);
  readonly totals = computed(() => computeBill(this.bill().lines, this.store.billOptions(this.bill())));
  readonly quantities = computed(() => new Map(this.bill().lines.filter((l) => l.product).map((l) => [l.product!, l.qty])));

  open(shopId: string) {
    this.key = `shopapp-cart-${shopId}`;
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

  clear() {
    this.update(EMPTY);
  }

  setPayment(payment: Payment) {
    this.update({ payment });
  }

  /** Add to the bill, joining with a line that has the same product and price. */
  add(product: Product, qty: number, price = product.sell ?? 0) {
    this.addLine({ product: product.id, name: product.name, unit: product.unit, qty, price, tax_bp: product.tax_bp });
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
