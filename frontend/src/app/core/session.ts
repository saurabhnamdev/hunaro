import { Injectable, computed, inject, signal } from '@angular/core';
import { Api } from './api';
import { User } from './models';

const KEY = 'shopapp-user';

/** Who is signed in. Remembered on the device so the shop opens without internet. */
@Injectable({ providedIn: 'root' })
export class Session {
  private api = inject(Api);
  readonly user = signal<User | null>(this.remembered());
  readonly home = computed(() => (!this.user() ? '/login' : this.user()!.role === 'admin' ? '/admin' : '/shop'));

  constructor() {
    this.api.userId = () => this.user()?.id;
    // Another tab signed out or in as somebody else: start again as that person.
    window.addEventListener('storage', (event) => {
      if ((event.key === KEY || event.key === null) && this.remembered()?.id !== this.user()?.id) location.reload();
    });
  }

  private remembered(): User | null {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  remember(user: User | null) {
    this.user.set(user);
    if (user) localStorage.setItem(KEY, JSON.stringify(user));
    else localStorage.removeItem(KEY);
  }

  async login(phone: string, password: string): Promise<User> {
    const data = await this.api.open('POST', 'auth/login', { phone, password });
    this.api.setAccess(data.access);
    this.remember(data.user);
    return data.user;
  }

  async changePassword(current: string, next: string) {
    const data = await this.api.post('auth/password', { current, new: next });
    this.api.setAccess(data.access);
  }

  async logout() {
    try {
      await this.api.open('POST', 'auth/logout', {});
    } finally {
      this.api.setAccess('');
      this.remember(null);
    }
  }
}
