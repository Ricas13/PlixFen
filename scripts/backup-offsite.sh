#!/usr/bin/env bash
set -euo pipefail
umask 077
# Run from the repository root using a dedicated operator account and a preconfigured rclone remote.
# The private decryption identity is deliberately not required on this host.
: "${PLIXFEN_BACKUP_RECIPIENTS:?Set a public age recipient file}"
: "${PLIXFEN_BACKUP_STAGING:?Set an existing private staging directory}"
: "${PLIXFEN_BACKUP_REMOTE:?Set a dedicated rclone remote:path}"
[[ -d "$PLIXFEN_BACKUP_STAGING" && "$PLIXFEN_BACKUP_REMOTE" =~ ^[A-Za-z0-9_-]+:.+ ]] || { echo "Invalid backup destination" >&2; exit 2; }
command -v rclone >/dev/null
exec 9>"$PLIXFEN_BACKUP_STAGING/.plixfen-backup.lock"
flock -n 9 || { echo "Backup already running" >&2; exit 1; }
name="plixfen-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
# Record the outcome in the database (best effort) so /metrics and alerts can see failed or stale backups.
report() { printf '%s\n' "INSERT INTO backup_reports(ok,archive_name,detail) VALUES (:'ok'::boolean,:'name',left(:'detail',300));" | docker compose exec -T postgres psql -X -q -U "${POSTGRES_USER:-plixfen}" -d "${POSTGRES_DB:-plixfen}" -v ok="$1" -v name="$name" -v detail="$2" >/dev/null 2>&1 || true; }
trap 'rc=$?; if [ $rc -ne 0 ]; then report false "backup failed (exit $rc)"; fi' EXIT
archive="$PLIXFEN_BACKUP_STAGING/$name"
bash scripts/backup-encrypted.sh "$PLIXFEN_BACKUP_RECIPIENTS" "$archive"
rclone copyto --immutable "$archive" "${PLIXFEN_BACKUP_REMOTE%/}/$name"
rclone copyto --immutable "$archive.sha256" "${PLIXFEN_BACKUP_REMOTE%/}/$name.sha256"
# Verify remote bytes rather than assuming the upload completed intact.
expected=$(cut -c1-64 -- "$archive.sha256")
remote=$(rclone cat "${PLIXFEN_BACKUP_REMOTE%/}/$name" | sha256sum | cut -c1-64)
[[ "$expected" == "$remote" ]] || { echo "Remote checksum mismatch; retaining staging copy" >&2; exit 1; }
rclone cat "${PLIXFEN_BACKUP_REMOTE%/}/$name.sha256" | cmp - "$archive.sha256"
# No remote deletion. Keep staging on failure; remote retention is separately configured.
rm -- "$archive" "$archive.sha256"
report true "verified"
echo "Encrypted offsite backup verified: $name"
