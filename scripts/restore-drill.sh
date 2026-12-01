#!/usr/bin/env bash
set -euo pipefail
[[ $# -eq 2 ]] || { echo "Usage: bash scripts/restore-drill.sh backup.dump plixfen_restore_NAME" >&2; exit 2; }
archive=$1
database=$2
[[ "$database" =~ ^plixfen_restore_[a-z0-9_]{1,40}$ ]] || { echo "Only a new isolated restore database is permitted" >&2; exit 2; }
[[ -f "$archive" && -f "$archive.sha256" ]] || { echo "Archive and checksum required" >&2; exit 2; }
expected=$(cut -c1-64 -- "$archive.sha256")
actual=$(sha256sum -- "$archive" | cut -c1-64)
[[ "$expected" =~ ^[a-f0-9]{64}$ && "$actual" == "$expected" ]] || { echo "Checksum mismatch" >&2; exit 1; }
docker compose exec -T postgres createdb -U plixfen "$database"
# A failed restore is retained for inspection; never drop or overwrite a database.
docker compose exec -T postgres pg_restore -U plixfen -d "$database" --exit-on-error --no-owner --no-privileges --single-transaction < "$archive"
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U plixfen -d "$database" -c 'SELECT count(*) AS applied_migrations FROM schema_migrations;' -c 'SELECT count(*) AS subscription_count FROM commercial_subscriptions;'
echo "Restore drill complete. No application services were switched."
