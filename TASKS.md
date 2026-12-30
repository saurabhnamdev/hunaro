# Tasks

Marked done only after verification. Details and timestamps are in PROGRESS.md.

## 1. Foundation
- [x] Check environment, choose architecture, write docs/ARCHITECTURE.md
- [x] Development database with a non-superuser role
- [ ] Django project, settings, local Git repository

## 2. Backend
- [ ] Models, migrations, row-level security policies
- [ ] Authentication, throttling, roles
- [ ] Ready-made categories and products by shop type (English + Hindi)
- [ ] Bill calculation with shared test vectors
- [ ] Sync push/pull: products, categories, customers, stock, bills, cancellations
- [ ] Bill PDF (Hindi capable), public bill API, SMS, Google review link
- [ ] Reports
- [ ] Super Admin API: shops, owners, types, categories, plans, subscriptions, settings, activity
- [ ] Automated tests, including isolation and concurrency

## 3. Frontend
- [ ] App shell, sign-in, Hindi/English, design system
- [ ] Local database, outbox, sync engine
- [ ] Items: list, form, ready-made picker, many-at-once, voice, barcode, photo
- [ ] Categories and subcategories
- [ ] Billing, payment, UPI QR, share, print
- [ ] Bill history, customers, reports, stock history, shop settings
- [ ] Public bill page
- [ ] Super Admin screens
- [ ] PWA: install, offline start
- [ ] Unit tests

## 4. Delivery
- [ ] End-to-end browser tests, including offline
- [ ] Independent security and quality reviews; fix findings
- [ ] Production Docker setup, tested
- [ ] README, final review, FINAL_REPORT.md
