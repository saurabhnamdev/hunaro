# Final report

30 December 2026

The app is built and works in tests from end to end: Super Admin, shop owner, offline billing, and
the customer's bill page. It is **not online yet**. Before real shops use it, it needs a server with a
domain name, and a trial on real phones.

## Work completed

| You asked for | What there is |
|---|---|
| Super Admin | Shops and owners (add, edit, switch on or off, reset password), shop types with ready-made categories and items, plans, payments, settings, sales dashboard, activity log |
| Shop owner | Own separate data, profile, unlimited items, categories and subcategories, stock, bills, customers, reports |
| Simple inventory | Tap items from 409 ready-made ones in 8 shop types; speak or type "Sugar 10 kilo 40 45"; scan a barcode; add a photo. Only the name is required, and unsaved entries are kept |
| Billing | Search, voice or barcode; loose quantities; discount; GST; cash, UPI (with QR), card, other; own bill numbers; PDF; print; cancel; stock changes by itself |
| Customer sharing | SMS, WhatsApp or QR with a secret link that needs no account; Google Review link and QR |
| Offline | The app opens, adds items and makes bills without internet, then sends them once when it returns |
| Technology | Angular 22, TypeScript, Tailwind, Django 5.2 with REST Framework, PostgreSQL 16, installable web app |

Shop screens and voice work in Hindi and English. PDF bills can show item names in 11 Indian-language
scripts, but the fixed words on the PDF ("Bill", "Total") are in English. The Super Admin area is English only.

## Verification

| Check | Result |
|---|---|
| Backend tests, including shop separation and simultaneous billing | 65 of 65 passed |
| Frontend tests, including broken connections and refused entries | 40 of 40 passed |
| Browser tests in Chrome at phone size: onboarding, offline, two phones, Hindi voice and barcode | 4 of 4 passed |
| The same four on the production setup (HTTP only) | 4 of 4 passed. After the last small sync and startup fixes, only onboarding and the 5,000-item test were repeated there |
| Shop with 5,000 items, processor slowed 4 times | Search and add 0.2 s, save bill 0.2 s |
| Backup restored into an empty database | Same counts of bills, items and users, and same sales total |
| Known security problems in frontend packages | 0 found (backend packages were not scanned) |

**Not tested:** real phones (including iPhone), the real speech service (its answers were simulated), a real
SMS, HTTPS with a real domain, a printer, and many shops at the same time.

## Problems found and fixed

Two independent reviews found 29 problems, all fixed. The most important:

- A slow SMS provider could delay billing, or the same SMS could be sent twice.
- A stranger could lock an owner out by guessing passwords.
- One bad entry could stop all later bills from being sent.
- A double tap could save an item or a bill twice.
- "2 Maggi" by voice was understood as a price of ₹2.
- Closing the app during a download could leave wrong data on the phone.

In the final check I also found that shop types renamed or deleted by the Super Admin would come back when
the server restarted. That is fixed and has a test.

## Pending: these need you

1. **Server and domain.** Phones need HTTPS for the camera, microphone and installation.
2. **SMS.** Automatic SMS needs a MSG91 account and an approved DLT template, and costs money. Until then,
   owners can send bills from their own phone by SMS or WhatsApp.
3. **Plan prices.** ₹0, ₹199 and ₹1,999 are only examples. You record plan payments by hand; there is no
   online payment.
4. **GST.** Bills use CGST and SGST only, not IGST for sales to other states. Ask an accountant to check one.

## Known limits

- One login per shop; staff share it.
- Old bills beyond 40 days, reports and PDF need internet. Printing works offline.
- Voice usually needs internet. Typing the same sentence works offline.
- Signing out clears that device only. If a phone is lost, change or reset the password: that signs out every device.
- Item photos have hard-to-guess addresses but do not need a sign-in to open.

## Recommended next steps

1. Try it on this computer (README, "Run it on your computer").
2. Set up a server (README, "Put it on a server") and schedule the daily backup.
3. Give it to two or three friendly shopkeepers for a week and watch them add their first 20 items.
4. Then add SMS and set the real prices.

## Files

The project folder was empty at the start, so every file is new and nothing of yours was changed.

| Place | Contents |
|---|---|
| `backend/` | Server, database changes, tests, PDF fonts |
| `frontend/` | The app, translations, tests |
| `e2e/` | Browser tests |
| `deploy/`, `docker-compose.yml`, `.env.production.example` | Server setup and backup |
| `docs/ARCHITECTURE.md` | How it works, and assumptions |
| `README.md`, `TASKS.md`, `PROGRESS.md` | Setup, checklist, log |

Work is saved in a local Git repository. Nothing was published and no money was spent. The temporary
production copy was removed. The development database is stopped but kept in Docker (`shopapp-dev`).
