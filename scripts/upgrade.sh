#!/usr/bin/env bash
# Safe upgrade for a docker compose installation: verified backup, deploy, health verification, and an automatic code rollback when it is safe.
#   bash scripts/upgrade.sh <git-tag-or-commit>            (set COMPOSE_FILES="-f compose.yaml -f compose.secure.yaml" for overlays)
set -euo pipefail
[[ $# -eq 1 ]] || { echo "Usage: bash scripts/upgrade.sh <git-tag-or-commit>" >&2; exit 2; }
target=$1
files=${COMPOSE_FILES:--f compose.yaml}
health=${HEALTH_URL:-http://127.0.0.1:3000/health}
backups=${BACKUP_DIR:-/var/backups/plixfen}
wait_s=${HEALTH_WAIT_SECONDS:-120}
# shellcheck disable=SC2086
compose() { docker compose $files "$@"; }
migrations() { compose exec -T postgres psql -U plixfen -d plixfen -Atc "SELECT count(*) FROM schema_migrations" 2>/dev/null | tr -d '[:space:]'; }
healthy() { local i; for ((i=0;i<wait_s;i+=3)); do curl -fsS --max-time 4 "$health" >/dev/null 2>&1 && return 0; sleep 3; done; return 1; }

[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "Working tree has local changes; commit or stash them first." >&2; exit 2; }
previous=$(git rev-parse HEAD)
healthy || { echo "The running system is not healthy before the upgrade; fix that first." >&2; exit 2; }
before=$(migrations)

mkdir -p "$backups"; stamp=$(date -u +%Y%m%dT%H%M%SZ); dump="$backups/pre-upgrade-$stamp.dump"
echo "1/4 Backing up to $dump"; bash scripts/backup.sh "$dump"
echo "2/4 Fetching and deploying $target (was $previous)"
git fetch --tags --quiet; git checkout --quiet "$target"
compose up -d --build
echo "3/4 Waiting up to ${wait_s}s for $health"
if healthy; then
  after=$(migrations); echo "4/4 Healthy. Migrations: $before -> $after. Now check /ready, the Operations screen and the platform alerts."
  echo "Rollback point: git checkout $previous  (backup: $dump)"; exit 0
fi
after=$(migrations)
echo "The new version did not become healthy." >&2
if [[ "$before" == "$after" ]]; then
  echo "No database migration ran, so rolling the code back is safe." >&2
  git checkout --quiet "$previous"; compose up -d --build
  healthy && { echo "Rolled back to $previous and healthy again." >&2; exit 1; }
  echo "Rollback did not recover the service either: follow docs/RUNBOOKS.md, 'Bad release'." >&2; exit 1
fi
echo "A migration ran ($before -> $after). Migrations are additive, so the previous code normally still works:" >&2
echo "  git checkout $previous && docker compose $files up -d --build" >&2
echo "If it does not, restore $dump into a new database (docs/RUNBOOKS.md, 'Bad release')." >&2
exit 1
