#!/bin/sh
# Nightly copy of the Shrishti database and uploaded files, kept 30 days.
# Runs from /etc/cron.d/shrishti-backup on the server. To restore a database copy
# into an EMPTY database:
#   gunzip -c db-YYYYMMDD-HHMM.sql.gz | docker exec -i shrishtidf-postgres-1 \
#     sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d NAME_OF_EMPTY_DB'
set -eu
umask 077
dir="${BACKUP_DIR:-/root/backups/shrishti}"
stamp="$(date +%Y%m%d-%H%M)"
mkdir -p "$dir"
trap 'rm -f "$dir"/*.tmp' EXIT

docker exec shrishtidf-postgres-1 sh -c 'pg_dump --no-owner -U "$POSTGRES_USER" shrishti_dairy' > "$dir/db.sql.tmp"
# pg_dump writes this line last, so a cut-off copy is never kept as a good one.
tail -n 5 "$dir/db.sql.tmp" | grep -q "PostgreSQL database dump complete"
gzip -c "$dir/db.sql.tmp" > "$dir/db.gz.tmp"
gzip -t "$dir/db.gz.tmp"
mv "$dir/db.gz.tmp" "$dir/db-$stamp.sql.gz"

docker exec shrishtidf-backend-1 tar -C /app -czf - uploads > "$dir/uploads.tmp"
gzip -t "$dir/uploads.tmp"
mv "$dir/uploads.tmp" "$dir/uploads-$stamp.tar.gz"

# Only after a good new copy: drop those older than 30 days.
find "$dir" -maxdepth 1 -type f \( -name 'db-*.sql.gz' -o -name 'uploads-*.tar.gz' \) -mtime +30 -delete
echo "$(date '+%F %T') ok db-$stamp $(du -h "$dir/db-$stamp.sql.gz" | cut -f1)"
