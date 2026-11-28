#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# -eq 2 ]] || { echo "Usage: bash scripts/backup-encrypted.sh RECIPIENT_FILE /path/backup.dump.age" >&2; exit 2; }
recipients=$1
out=$2
[[ -r "$recipients" && "$out" == *.dump.age && ! -e "$out" && ! -e "$out.sha256" ]] || { echo "Recipient file and a new .dump.age path required" >&2; exit 2; }
command -v age >/dev/null
tmp=$(mktemp -- "$out.partial.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
# No plaintext dump is written to disk. pipefail ensures a partial dump is never published.
docker compose exec -T postgres pg_dump -U plixfen -d plixfen -Fc --no-owner --no-privileges | age -R "$recipients" > "$tmp"
ln -- "$tmp" "$out"
(cd -- "$(dirname -- "$out")" && sha256sum -- "$(basename -- "$out")" > "$(basename -- "$out").sha256")
echo "Encrypted backup created: $out"
