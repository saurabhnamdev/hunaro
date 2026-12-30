import { CanDeactivateFn, Routes } from '@angular/router';
import type { ItemForm } from './item-form';

const askBeforeLeaving: CanDeactivateFn<ItemForm> = (form) => form.canLeave();

export const SHOP_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./home').then((m) => m.Home) },
      { path: 'bill', loadComponent: () => import('./pos').then((m) => m.Pos) },
      { path: 'bills', loadComponent: () => import('./bills').then((m) => m.Bills) },
      { path: 'bills/:id', loadComponent: () => import('./bills').then((m) => m.BillPage) },
      { path: 'items', loadComponent: () => import('./items').then((m) => m.Items) },
      { path: 'items/add', loadComponent: () => import('./add-items').then((m) => m.AddItems) },
      { path: 'items/ready', loadComponent: () => import('./ready-items').then((m) => m.ReadyItems) },
      { path: 'items/many', loadComponent: () => import('./many-items').then((m) => m.ManyItems) },
      { path: 'items/new', loadComponent: () => import('./item-form').then((m) => m.ItemForm) },
      { path: 'items/:id', canDeactivate: [askBeforeLeaving], loadComponent: () => import('./item-form').then((m) => m.ItemForm) },
      { path: 'categories', loadComponent: () => import('./categories').then((m) => m.Categories) },
      { path: 'customers', loadComponent: () => import('./customers').then((m) => m.Customers) },
      { path: 'reports', loadComponent: () => import('./reports').then((m) => m.Reports) },
      { path: 'history', loadComponent: () => import('./stock-history').then((m) => m.StockHistory) },
      { path: 'more', loadComponent: () => import('./more').then((m) => m.More) },
      { path: 'profile', loadComponent: () => import('./profile').then((m) => m.Profile) },
      { path: 'review', loadComponent: () => import('./profile').then((m) => m.Review) },
      { path: 'password', loadComponent: () => import('./profile').then((m) => m.Password) },
      { path: 'sync', loadComponent: () => import('./sync-page').then((m) => m.SyncPage) },
    ],
  },
];
