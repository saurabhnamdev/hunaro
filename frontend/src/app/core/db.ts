import Dexie, { Table } from 'dexie';
import { Category, Customer, Op, Product, Sale } from './models';

export interface Problem {
  id: string;
  type: string;
  data: Record<string, any>;
  at: string;
  message: string;
}

/** Everything one shop needs offline. Each shop has its own database on the device. */
export class ShopDb extends Dexie {
  products!: Table<Product, string>;
  categories!: Table<Category, string>;
  customers!: Table<Customer, string>;
  sales!: Table<Sale, string>;
  outbox!: Table<Op, number>;
  problems!: Table<Problem, string>;
  photos!: Table<{ id: string; data: string }, string>;
  meta!: Table<{ key: string; value: any }, string>;

  constructor(shopId: string) {
    super(`shop-${shopId}`);
    this.version(1).stores({
      products: 'id',
      categories: 'id',
      customers: 'id, phone',
      sales: 'id, sold_at',
      outbox: '++seq',
      problems: 'id',
      photos: 'id',
      meta: 'key',
    });
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value;
  }

  setMeta(key: string, value: unknown) {
    return this.meta.put({ key, value });
  }
}
