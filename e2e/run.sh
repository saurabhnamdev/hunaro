#!/bin/sh
# End-to-end tests: production build, real Django server, throwaway database, real Chrome.
# Usage: e2e/run.sh [scenario ...]   Set SKIP_BUILD=1 to reuse the last frontend build.
set -e
cd "$(dirname "$0")/.."
[ -n "$SKIP_BUILD" ] || (cd frontend && npx ng build >/dev/null)
export DATABASE_URL=postgres://shopapp:shopapp-dev@127.0.0.1:55432/shopapp_e2e PGPASSWORD=shopapp-dev
export PUBLIC_BASE_URL=http://localhost:4300 SMS_PROVIDER=console CACHE_DIR="$PWD/e2e/output/cache" MEDIA_ROOT="$PWD/e2e/output/media"
export THROTTLE_LOGIN_IP=1000/min THROTTLE_PUBLIC=1000/min THROTTLE_PUBLIC_PDF=1000/min
sql() { psql -qh 127.0.0.1 -p 55432 -U shopapp -d shopapp -c "$1"; }
sql "DROP DATABASE IF EXISTS shopapp_e2e WITH (FORCE)" 2>/dev/null
sql "CREATE DATABASE shopapp_e2e"
mkdir -p e2e/output
cd backend
.venv/bin/python manage.py migrate -v0
.venv/bin/python manage.py seed_demo >/dev/null
# DEBUG serves uploaded photos here; Caddy does that in production.
.venv/bin/gunicorn config.wsgi -b 127.0.0.1:8300 -w 4 >../e2e/output/server.log 2>&1 & BACK=$!
.venv/bin/python manage.py send_pending_sms --loop >../e2e/output/sms.log 2>&1 & SMS=$!
cd ..
node e2e/serve.mjs 4300 8300 & FRONT=$!
trap 'kill $SMS $BACK $FRONT 2>/dev/null' EXIT INT TERM
for _ in $(seq 40); do curl -sf http://localhost:4300/api/health >/dev/null && break; sleep 0.25; done
pids=""
for name in ${*:-onboarding offline two-phones voice-scan}; do timeout 80 node "e2e/$name.mjs" & pids="$pids $!"; done
status=0
for pid in $pids; do wait "$pid" || status=1; done
grep -E "Internal Server Error|Traceback" e2e/output/server.log && status=1
exit $status
