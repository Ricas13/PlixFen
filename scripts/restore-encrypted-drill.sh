#!/usr/bin/env bash
set -euo pipefail
[[ $# -eq 3 ]] || { echo "Usage: bash scripts/restore-encrypted-drill.sh IDENTITY_FILE backup.dump.age plixfen_restore_NAME" >&2; exit 2; }
identity=$1
archive=$2
database=$3
[[ "$database" =~ ^plixfen_restore_[a-z0-9_]{1,40}$ && -r "$identity" && -f "$archive" && -f "$archive.sha256" ]] || { echo "An isolated new database, private identity and checksum are required" >&2; exit 2; }
expected=$(cut -c1-64 -- "$archive.sha256")
actual=$(sha256sum -- "$archive" | cut -c1-64)
[[ "$expected" =~ ^[a-f0-9]{64}$ && "$actual" == "$expected" ]] || { echo "Checksum mismatch" >&2; exit 1; }
# Fully authenticate the encrypted stream and validate the dump before creating a database.
age -d -i "$identity" "$archive" | docker compose exec -T postgres pg_restore -l >/dev/null
docker compose exec -T postgres createdb -U plixfen "$database"
age -d -i "$identity" "$archive" | docker compose exec -T postgres pg_restore -U plixfen -d "$database" --exit-on-error --no-owner --no-privileges --single-transaction
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U plixfen -d "$database" -c 'SELECT count(*) FROM schema_migrations;' -c 'SELECT count(*) FROM commercial_subscriptions;'
echo "Encrypted restore drill complete; running application unchanged."
