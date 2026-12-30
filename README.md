# Hunaro: shop manager for Indian shops

A web app that a shop owner can install on a phone to keep stock, make bills and see
reports. It works without internet and in Hindi or English. One installation serves many
shops, and each shop sees only its own data. A Super Admin manages shops, plans and settings.

How it works inside: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## Run it on your computer

You need Docker, Python 3.12 and Node.js 22 or newer. On Ubuntu, also run
`sudo apt install python3-venv`.

```sh
docker compose -f docker-compose.dev.yml up -d        # database on port 55432

cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt -c constraints.txt
cp .env.example .env
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed_demo                  # shop types, plans and demo shops
.venv/bin/python manage.py seed_ladies_shop           # full example shop: items, photos, customers, bills
.venv/bin/python manage.py runserver

cd frontend                                           # in a second terminal
npm ci
npx ng serve --proxy-config proxy.conf.json           # http://localhost:4200
```

On Windows (PowerShell), use `python -m venv .venv` and `copy .env.example .env`, and write
`.venv\Scripts\python` instead of `.venv/bin/python`.

Demo sign-ins, all with the password `demo-shop-2026`:

| Who | Mobile number |
|---|---|
| Super Admin | 9800000000 |
| Grocery shop | 9811100001 |
| Medical shop | 9811100002 |
| Clothing shop | 9811100003 |
| Ladies' clothing shop with example data | 9811100004 |

Both `seed` commands for demo shops refuse to run in production.

`ng serve` does not include offline start. To try that, use `e2e/run.sh` or the production setup.
To send SMS while developing, also run `manage.py send_pending_sms --loop`; with
`SMS_PROVIDER=console` it only writes them to the log.

## Put it on a server

You need a Linux server with Docker, and a domain name that points to it. HTTPS is required:
phones allow the camera, microphone and installation only on HTTPS. Caddy gets the certificate.

```sh
cp .env.production.example .env                       # fill it in
docker compose up -d --build
docker compose exec api python manage.py create_admin 98XXXXXXXX "Your name"
```

Shop types, ready-made items and example plans are added at the first start.
Sign in, check the plan prices (they are only examples), and create the first shop.
The owner's first password is shown once. Ask the owner to change it.

**Update:** back up, get the new code, then run `docker compose up -d --build` again. Database changes
are applied at start.

### Backups

`deploy/backup.sh` saves the database and the photos to `backups/`. Run it every day and copy the
files to another machine, for example with cron:

```
30 2 * * * /srv/shopapp/deploy/backup.sh
```

To restore on a new server, start only the database, load the dump, then start the rest:

```sh
docker compose up -d db
docker compose exec -T db pg_restore -U postgres -d shopapp < backups/db-DATE.dump
docker compose up -d --build
gunzip -c backups/media-DATE.tar.gz | docker compose exec -T api tar -C /data -xf -
```

### SMS

Without any setup, owners send bills from their own phone by SMS or WhatsApp. For automatic
SMS, open a [MSG91](https://msg91.com) account and register a DLT template (Indian rules require it),
with these variables: `shop`, `amount`, `link`. Then set `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY` and
`MSG91_TEMPLATE_ID` in `.env`. The `sms` container sends the messages. Each plan has a monthly SMS limit.

A message is never sent twice. If the provider gives no answer, the message is marked `unknown`
and is not repeated.

## Tests

```sh
backend/run_tests.sh                                  # API, billing, sync, isolation
cd frontend && npx ng test --watch=false              # billing, voice, sync engine
e2e/run.sh                                            # real Chrome against a throwaway database
node deploy/check-hindi.mjs --strict                  # phrases without a Hindi translation
```

`e2e/run.sh offline` runs one scenario. `SKIP_BUILD=1` reuses the last frontend build.

## Folders

| Folder | Contents |
|---|---|
| `backend/core` | Accounts, shops, plans, Super Admin API, ready-made catalogue |
| `backend/store` | Products, stock, bills, sync, PDF, SMS, reports |
| `frontend/src/app/core` | Offline data, sync, billing arithmetic, voice, translations |
| `frontend/src/app/shop` | Shop owner's screens |
| `frontend/src/app/admin` | Super Admin's screens (English) |
| `frontend/src/app/public` | Sign-in and the customer's bill page |
| `deploy`, `e2e` | Server files and browser tests |
