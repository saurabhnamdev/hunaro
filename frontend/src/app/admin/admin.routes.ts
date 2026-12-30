import { Routes } from '@angular/router';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./admin-shell').then((m) => m.AdminShell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./dashboard').then((m) => m.Dashboard) },
      { path: 'shops', loadComponent: () => import('./shops').then((m) => m.Shops) },
      { path: 'shops/new', loadComponent: () => import('./shop-form').then((m) => m.ShopForm) },
      { path: 'shops/:id', loadComponent: () => import('./shop-form').then((m) => m.ShopForm) },
      { path: 'types', loadComponent: () => import('./types').then((m) => m.ShopTypes) },
      { path: 'types/:id', loadComponent: () => import('./types').then((m) => m.TypeCatalog) },
      { path: 'plans', loadComponent: () => import('./plans').then((m) => m.Plans) },
      { path: 'payments', loadComponent: () => import('./plans').then((m) => m.Payments) },
      { path: 'settings', loadComponent: () => import('./settings').then((m) => m.Settings) },
      { path: 'activity', loadComponent: () => import('./settings').then((m) => m.Activity) },
      { path: 'password', loadComponent: () => import('../shop/profile').then((m) => m.Password) },
    ],
  },
];
