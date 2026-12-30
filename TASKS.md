# Tasks

Marked done only after verification. Details and timestamps are in PROGRESS.md.

## 1. Foundation
- [x] Check environment, choose architecture, write docs/ARCHITECTURE.md
- [x] Development database with a non-superuser role
- [x] Django project, settings, local Git repository

## 2. Backend
- [x] Models, migrations, row-level security policies
- [x] Authentication, throttling, roles
- [x] Ready-made categories and products by shop type (English + Hindi)
- [x] Bill calculation with shared test vectors
- [x] Sync push/pull: products, categories, customers, stock, bills, cancellations
- [x] Bill PDF (Hindi capable), public bill API, SMS, Google review link
- [x] Reports
- [x] Super Admin API: shops, owners, types, categories, plans, subscriptions, settings, activity
- [x] Automated tests, including isolation and concurrency

## 3. Frontend
- [x] App shell, sign-in, Hindi/English, design system
- [x] Local database, outbox, sync engine
- [x] Items: list, form, ready-made picker, many-at-once, voice, barcode, photo
- [x] Categories and subcategories
- [x] Billing, payment, UPI QR, share, print
- [x] Bill history, customers, reports, stock history, shop settings
- [x] Public bill page
- [x] Super Admin screens
- [x] PWA: install, offline start
- [x] Unit tests

## 4. Delivery
- [x] End-to-end browser tests, including offline
- [x] Independent security and quality reviews; fix findings
- [x] Production Docker setup, tested
- [x] README, final review, FINAL_REPORT.md

## 5. Needs the owner (not possible here)
- [ ] Domain name and server; first start with HTTPS
- [ ] MSG91 account and DLT template, then one real SMS
- [ ] Try it on real phones: installation, camera, Hindi and English speech, printing
- [ ] Set real plan prices and create the real Super Admin
- [ ] Ask an accountant to check a GST bill
