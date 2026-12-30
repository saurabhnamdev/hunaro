#!/bin/sh
# Saves the database and photos to backups/. Run daily from cron and copy the files to another machine.
set -e
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
stamp=$(date +%Y%m%d-%H%M%S)
docker compose exec -T db pg_dump -U postgres -Fc shopapp > "backups/db-$stamp.dump"
docker compose exec -T api tar -C /data -cf - media | gzip > "backups/media-$stamp.tar.gz"
echo "Saved backups/db-$stamp.dump and backups/media-$stamp.tar.gz"
