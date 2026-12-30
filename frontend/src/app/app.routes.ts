import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Session } from './core/session';

const only = (role: 'admin' | 'owner'): CanActivateFn => () => {
  const session = inject(Session);
  return session.user()?.role === role || inject(Router).parseUrl(session.home());
};
const signedOut: CanActivateFn = () => {
  const session = inject(Session);
  return !session.user() || inject(Router).parseUrl(session.home());
};
const goHome: CanActivateFn = () => inject(Router).parseUrl(inject(Session).home());

export const routes: Routes = [
  { path: 'b/:token', loadComponent: () => import('./public/public-bill').then((m) => m.PublicBill) },
  { path: 'login', canActivate: [signedOut], loadComponent: () => import('./public/login').then((m) => m.Login) },
  { path: 'shop', canActivate: [only('owner')], loadChildren: () => import('./shop/shop.routes').then((m) => m.SHOP_ROUTES) },
  { path: 'admin', canActivate: [only('admin')], loadChildren: () => import('./admin/admin.routes').then((m) => m.ADMIN_ROUTES) },
  { path: '**', canActivate: [goHome], children: [] },
];
