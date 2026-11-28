#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# -eq 1 ]] || { echo "Usage: bash scripts/backup.sh /secure/path/backup.dump" >&2; exit 2; }
out=$1
[[ ! -e "$out" && ! -e "$out.sha256" ]] || { echo "Refusing to overwrite a backup" >&2; exit 2; }
tmp=$(mktemp -- "$out.partial.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
docker compose exec -T postgres pg_dump -U plixfen -d plixfen -Fc --no-owner --no-privileges > "$tmp"
docker compose exec -T postgres pg_restore -l < "$tmp" >/dev/null
# Hard link creation is atomic and refuses an existing destination.
ln -- "$tmp" "$out"
(cd -- "$(dirname -- "$out")" && sha256sum -- "$(basename -- "$out")" > "$(basename -- "$out").sha256")
echo "Backup created: $out"
