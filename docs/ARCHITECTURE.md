# Architecture

## Overview

```
 Phone / desktop browser (Angular PWA)                      Server
 ┌───────────────────────────────────────┐        ┌───────────────────────────────┐
 │ Shop screens ─► IndexedDB (Dexie)     │  push  │ Caddy (HTTPS, static files)   │
 │                 products, bills,      │ ─────► │   └─► gunicorn / Django + DRF │
 │                 categories, customers │  pull  │         ├ /api/auth           │
 │                 outbox (queued work)  │ ◄───── │         ├ /api/shop   (tenant)│
 │ Admin screens ─► online only          │ ─────► │         ├ /api/admin  (admin) │
 │ Public bill page (/b/<token>)         │ ─────► │         └ /api/public (token) │
 └───────────────────────────────────────┘        │ PostgreSQL + row-level security│
                                                  └───────────────────────────────┘
```

| Layer | Choice |
|---|---|
| Frontend | Angular 22 (standalone, signals), Tailwind CSS 4, Dexie, Angular service worker |
| Backend | Django 5.2 LTS, Django REST Framework, SimpleJWT |
| Database | PostgreSQL 16 |
| PDF | fpdf2 + HarfBuzz, so Hindi text is shaped correctly |
| Deployment | Docker Compose: PostgreSQL, Django, Caddy |

There is no message broker. SMS is written to a table, and a small worker
(`manage.py send_pending_sms --loop`) sends it, so a slow provider never delays billing.
A message is marked `sending` before the call. If no answer comes it becomes `unknown`
and is never repeated, so a customer does not get the same SMS twice.

## Tenant isolation (two independent layers)

1. **Application.** Every tenant row has `shop_id`. Views get the shop from the
   signed-in user, never from the request, and all lookups filter by it.
2. **Database.** Each tenant table has a forced row-level security policy that
   compares `shop_id` with the transaction-local setting `app.shop_id`. With no
   setting, no rows are visible. Even a query that forgets the filter cannot
   read another shop's data. Super Admin and token lookups opt in explicitly
   with `app.bypass_rls`, for the current transaction only.

## Offline-first design

* Every shop-side write is an **operation** saved to IndexedDB together with an
  `outbox` entry in one local transaction. The screen never waits for the network.
* `POST /api/shop/sync/push` applies operations in order. Each has a UUID that is
  stored with its result, so sending it again returns the first result and
  changes nothing.
* `GET /api/shop/sync/pull?since=N` returns rows changed after version N. Each
  shop has one counter row, locked by every writing transaction, so versions
  commit in order and a pull cannot skip a row.
* **Stock is a ledger.** Operations send changes ("sold 2", "received 10"), never
  absolute values, so work done on two offline phones adds up correctly.
* **Bill numbers.** Each device gets a short code and its own sequence, for example
  `2627-A-00012` (financial year, device, number; within the 16-character GST
  limit). Devices can number bills offline without clashing. A unique constraint
  backs this up; if a clash ever happens the server assigns the next free number
  instead of losing the sale.
* A sale that already happened is never refused for low stock. Stock may go
  negative and is then shown as "needs checking".
* An operation the server rejects is kept on the device under "Problems", and the device
  downloads everything again. If a whole request fails, entries are sent one at a time, so
  one bad entry cannot hold up the bills behind it.
* A full download is replaced in one step when complete, and continues after a break.

## Billing arithmetic

Money is integer paise, quantity is thousandths, tax is basis points. The same
algorithm runs in TypeScript (instant, offline) and Python (authoritative). Both
test suites use `docs/bill-vectors.json`.

## Authentication

* Sign in with mobile number and password.
* Access token: 15 minutes, kept in memory. Refresh token: HttpOnly, SameSite=Strict cookie.
* Tokens carry a `ver` claim. Changing or resetting a password, or deactivating an
  account, invalidates existing sessions.
* Failed sign-ins are limited per mobile number and IP address together (10 an hour), with a
  much higher limit per number overall. So a stranger cannot lock an owner out.
* Signing out removes the cookie from that device. A token copied before that stays valid until it
  expires or the password is changed.

## Public bill links

`/b/<token>` uses 128 random bits. The response contains that one bill and the shop's
public details, with the customer's number masked. It is rate-limited, `no-store`,
and `noindex`.

## Assumptions

1. One owner login per shop. Owners with two shops get two logins.
2. The Super Admin creates shops. There is no public sign-up, since that would need paid OTP SMS.
3. Categories have two levels: category and subcategory.
4. Bills are treated as intra-state (CGST + SGST). IGST is not covered.
5. "Unlimited products" means plans never limit products. Plans limit SMS per month because SMS costs money.
6. When a subscription ends (after grace days) the shop can view everything but not add. Unsent offline work stays on the device and syncs after renewal.
7. SMS defaults to logging only. MSG91 is included; it needs an account and DLT template. Sharing via the phone's own SMS app or WhatsApp works without either.
8. Voice entry uses the browser's speech recognition, which usually needs internet. Typing the same sentence works offline.
9. PDFs are made on the server. Offline, bills can be printed or saved as PDF through the browser.
10. One new local Git repository holds checkpoints. Nothing is pushed anywhere.
