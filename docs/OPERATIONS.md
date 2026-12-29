# PlixFen operations guide

Everything here describes behaviour present in this repository. Items that need a real environment (offsite bucket, DNS, certificates) are operator tasks and are listed in `docs/RELEASE_GATES.md`.

## 1. Installation

```bash
git clone https://github.com/Ricas13/PlixFen.git && cd PlixFen
cp .env.example .env     # set POSTGRES_PASSWORD, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD (>= 16 chars)
docker compose up --build -d
docker compose logs -f app
```

For anything holding real data use the hardened overlay (non-owner tenant and system database roles with row-level security):

```bash
export PG_RUNTIME_PASSWORD=...   # >= 24 chars, distinct
export PG_SYSTEM_PASSWORD=...    # >= 24 chars, distinct
docker compose -f compose.yaml -f compose.secure.yaml up -d --build
```

Startup order is enforced by Compose: PostgreSQL healthy → migrator (hardened overlay) or app startup migration → app and worker. The app image has a health check (`/health`); `/ready` additionally requires a worker heartbeat in the last 3 minutes.

## 2. HTTPS and reverse proxy

PlixFen speaks plain HTTP on loopback by default. Terminate TLS in a reverse proxy that **preserves the original `Host` header** (the CSRF origin check compares `Origin` with `Host`) and set `COOKIE_SECURE=true` and `PUBLIC_ORIGIN=https://your.domain`. Example Caddyfile:

```
your.domain {
  encode zstd gzip
  reverse_proxy 127.0.0.1:3000
}
```

nginx: `proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme;`. Do not expose port 3000 publicly (`PLIXFEN_BIND` defaults to loopback). Webhook endpoints (`/webhooks/...`) must be reachable from Stripe/PayPal; everything else may be restricted. Throttles (login failures, registration, password reset) key on the client address. Behind a proxy set `TRUSTED_PROXY_HOPS` to the number of reverse proxies you control (usually `1`); the app then reads that entry from the right of `X-Forwarded-For`. Leave it at `0` when the app is directly exposed, so clients cannot spoof their address. If it is left at `0` behind a proxy, all users share one bucket and ten failed logins lock everyone out.

## 3. Health, metrics and alerting

> What to do when something breaks (alert runbooks, recovery targets, drills, disaster procedures) is in **docs/RUNBOOKS.md**. Ready-made Prometheus rules, an Alertmanager example and an external probe config are in `deploy/monitoring/`.

Built-in alerting (no extra software): set `ALERT_WEBHOOK_URL` (https) and/or `ALERT_EMAIL_TO` (uses the platform SMTP). Options: `ALERT_WARNING_AFTER_MIN` (10), `ALERT_REPEAT_HOURS` (6), `ALERT_REQUIRE_BACKUPS=true`, `ALERTS_ENABLED=false` to turn it off. Open alerts show on **Platform** for operators and as `plixfen_alerts_open` in `/metrics`.

- `/health` (liveness), `/ready` (worker heartbeat).
- `/metrics` (Prometheus text) is **disabled unless `METRICS_TOKEN` (>= 24 chars) is set**; scrape with `Authorization: Bearer <token>`. It exposes only cross-tenant aggregates.
- Logs are plain console lines from `docker compose logs`; ship them with your Docker logging driver. Secrets and customer data are not logged.

Suggested Prometheus alerts:

```yaml
- alert: PlixFenWorkerStale
  expr: absent(plixfen_worker_heartbeat_age_seconds) or plixfen_worker_heartbeat_age_seconds > 300
  for: 5m
- alert: PlixFenFailedJobs
  expr: plixfen_provider_jobs{state="failed"} > 0
  for: 15m
- alert: PlixFenReconciliationFindings
  expr: plixfen_reconciliation_open_findings > 0
  for: 1h
- alert: PlixFenReconciliationStale
  expr: plixfen_reconciliation_last_success_age_seconds > 172800
- alert: PlixFenBackupFailed
  expr: plixfen_backup_last_run_ok == 0
- alert: PlixFenBackupStale
  expr: absent(plixfen_backup_last_success_age_seconds) or plixfen_backup_last_success_age_seconds > 108000
- alert: PlixFenRecurringPastDue
  expr: plixfen_recurring_past_due > 10
- alert: PlixFenNotificationsStuck
  expr: plixfen_notification_outbox{state="needs_review"} > 0
```

Failed provider jobs and notification problems are also listed (with audited retry) on the Operations screen; payment differences on Reconciliation; refunded wholesale funding on Refund cases.

## 4. Graceful shutdown

The app stops accepting connections on `SIGTERM`/`SIGINT`, lets in-flight requests finish (20 s cap) and closes the pool. The worker finishes the current sweep before exiting. Use `docker compose stop` (default 10 s grace; raise `stop_grace_period` to 30 s for busy installs).

## 5. Upgrade and rollback

Use `bash scripts/upgrade.sh <tag-or-commit>` (verified backup, deploy, health check, automatic code rollback when no migration ran). The manual steps below are what it automates.

Migrations are forward-only, transactional and run under an advisory lock, so concurrent starts are safe. **Never delete the PostgreSQL volume to upgrade.**

1. Take and verify a backup (section 6). Note the current git commit.
2. `git fetch && git checkout <new tag/commit>`; `docker compose -f compose.yaml [-f compose.secure.yaml] up -d --build`.
3. Check `docker compose logs migrator app worker`, `/ready`, `/metrics`, and the Reconciliation and Operations screens.

Rollback: migrations are not reversible. To roll back after a migration ran, stop app and worker, restore the pre-upgrade backup into a fresh database with `scripts/restore-drill.sh`, point the stack at it and check out the previous commit. Rolling the code back without the database is only safe for releases that added no migrations (compare `packages/db/migrations`). Do not run a restored copy with an active worker against live payment/provider endpoints until it is reconciled.

## 6. Backups, retention and restore

`scripts/backup.sh`, `scripts/backup-encrypted.sh` and `scripts/backup-offsite.sh` produce checksummed (and optionally age-encrypted, rclone-uploaded) dumps; `scripts/restore-drill.sh` / `restore-encrypted-drill.sh` restore into a **new** database and refuse to overwrite the live one. CI exercises these with synthetic data. See the README for the systemd timer. Retention is configured at the remote (versioning/lifecycle rules); the scripts never delete remote archives. Run a restore drill after every schema-changing upgrade and at least monthly; alert on timer failure (`systemctl status plixfen-backup`).

## 7. Key rotation

- **Database roles**: change `PG_RUNTIME_PASSWORD` / `PG_SYSTEM_PASSWORD`, run the migrator (`docker compose -f compose.yaml -f compose.secure.yaml run --rm migrator`), restart app and worker.
- **`METRICS_TOKEN`**: change the variable and restart the app; update the scraper.
- **`AUTH_ENCRYPTION_KEY` / `MEDIA_ENCRYPTION_KEY`**: stored secrets are AES-GCM encrypted and bound to their tenant context. Rotate with the built-in tool (it re-encrypts every secret in one transaction, refuses to touch anything if any row cannot be decrypted with the old key, and is safe to re-run):
  1. Back up the database and keep the old keys. Generate new 64-hex keys (`openssl rand -hex 32`).
  2. Stop the app and worker (or run in a maintenance window).
  3. Dry run: `OLD_MEDIA_ENCRYPTION_KEY=… NEW_MEDIA_ENCRYPTION_KEY=… OLD_AUTH_ENCRYPTION_KEY=… NEW_AUTH_ENCRYPTION_KEY=… docker compose run --rm --no-deps -e … app npm run rotate-keys` (either key pair may be omitted to rotate only the other).
  4. Apply: the same command with `-- --apply`.
  5. Put the new keys in `.env`, restart, and verify a payment merchant, a media server and an MFA login. Keep the old keys until verified, then destroy them. Keys are never included in database backups; back them up separately.
- **Stripe/PayPal secrets**: rotate at the provider, update the environment, re-verify the merchant on the Payments screen.

## 8. Incident basics

- Payment provider unreachable: nothing is suspended or deleted; webhooks retry, the worker reconciles PayPal contracts every 15 minutes and processors every 12 hours.
- Suspected webhook loss: open Reconciliation, run through findings; missing PayPal events are recovered by contract reconciliation.
- Suspected credential leak: rotate per section 7, review the audit log (`audit_events`) for the affected tenant.

### A server move that has stopped

While a move is open the customer's access is not updated and they cannot extend. Open **Operations → Cancel a server move**:

- "Stopped before anything was changed" or "new account ready": cancel it. Nothing else to do.
- "The new account may exist": PlixFen asked the new server to create an account and got no answer. Look on that server for a user whose name starts with `plixfen_` and matches this customer, remove it if it is there, tick the box, then cancel. The tick is recorded in the audit log.

The customer stays on their current server in every case.

## Activity log and live streams
- `ACTIVITY_RETENTION_DAYS` (7–730, default 90) controls how long portal activity (including client addresses) is kept; rows are pruned opportunistically per workspace. Treat addresses as personal data in your privacy notice.
- Live stream control uses each media server's stored API key; it must be permitted to read and control sessions. Failures are shown as a generic message and recorded in the audit log as `stream.action_failed`.

## Custom domains for sellers
Enable by setting `CUSTOM_DOMAIN_TARGET` (a DNS name you control that resolves to this server; sellers point a CNAME at it) and/or
`CUSTOM_DOMAIN_IPS` (comma-separated A/AAAA addresses, for apex domains). Sellers then add a domain under *Custom domain*, create the TXT
record `_plixfen-challenge.<their domain>` with the shown token and the routing record, and press Verify (the worker also re-checks every
10 minutes, so pending domains go live by themselves).

Automatic HTTPS: use the overlay, which runs Caddy with on-demand TLS and asks the app before issuing any certificate:
```bash
# .env: PLATFORM_DOMAIN=plix.example.com  PUBLIC_ORIGIN=https://plix.example.com  COOKIE_SECURE=true
#       TLS_ASK_TOKEN=<16+ random characters>  CUSTOM_DOMAIN_TARGET=domains.example.com
docker compose -f compose.yaml -f compose.domains.yaml up -d
```
Ports 80 and 443 must reach the host, and `domains.example.com` must resolve to it. The overlay sets `TRUSTED_PROXY_HOPS=1` so client
addresses come from Caddy. If you use your own proxy instead, it must preserve `Host`, terminate TLS for the seller domains, and gate
certificate issuance on `GET /internal/tls-allowed?token=<TLS_ASK_TOKEN>&domain=<name>` (200 only for the platform host and verified domains).

Security model: a custom domain serves only that seller's storefront and its customers' accounts. Staff cannot sign in on it and staff sessions
are ignored there; `/platform`, `/metrics`, `/webhooks` and `/internal` do not exist on it and other sellers' shops return 404. Session cookies
are host-only, so a customer signs in separately on each domain. Stripe and PayPal webhooks, and provider webhook registrations, always use the platform
`PUBLIC_ORIGIN`. Removing a domain, or DNS no longer matching for three consecutive checks, stops it being served (and stops certificate issuance).


## Go-live checklist (what to set before real customers)

The platform page shows these as live checks ("Is this installation set up safely?"). The same list, in the order to do it:

1. **Hardened stack:** run with `compose.yaml` + `compose.secure.yaml` so a separate database role enforces tenant isolation (row-level security). The overlay sets `REQUIRE_TENANT_RLS=true`: at startup the server checks that the tenant role is not a superuser, has no BYPASSRLS, owns no tables (or inherits an owner's rights), that every tenant table has row-level security with a policy that compares the organisation, and that a live probe for a made-up organisation sees nothing. If any check fails it refuses to start and says which.
2. **https only:** serve over https, set `COOKIE_SECURE=true` and `PUBLIC_ORIGIN=https://your.address`.
3. **Keys:** `AUTH_ENCRYPTION_KEY` and `MEDIA_ENCRYPTION_KEY`, each 64 hex characters from a random source. Keep an offline copy: losing a key makes the data it protects unreadable.
4. **Staff sign-in:** `REQUIRE_PRIVILEGED_MFA=true`, and have every administrator and reseller enrol an authenticator app.
5. **Email:** identity verification, password resets and activation reminders are sent only through the platform's own mail server, never a seller's, so this must be set for customers to verify their address. Confirming an address also makes the person choose a new password and signs out every earlier session, so nobody who created the account first keeps control. Existing verifications are not trusted after migration 071 (their origin is unknown): everyone except platform operators confirms again through the platform's mail when needed, and outstanding verification links are voided so people ask for a new one. `SMTP_HOST`, `SMTP_FROM` (and `SMTP_USER` / `SMTP_PASSWORD`) so resets, activations and alerts can be sent. Optionally `ENABLE_PASSWORD_RESET=true`.
6. **Alerts and backups:** `ALERT_WEBHOOK_URL` and/or `ALERT_EMAIL_TO`; schedule `scripts/backup-offsite.sh`, then set `ALERT_REQUIRE_BACKUPS=true`. Do a restore drill (below) before relying on it.
7. **After the first sign-in:** remove `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD`; set `METRICS_TOKEN`; make sure `LOG_ERROR_DETAIL` is off.
8. **Receiving money:** payments are accepted first and unusual ones appear under Payments > "Payments to check". Someone should look at that list (and at Needs attention) daily. Live card payments are not enabled in this version.
9. **Customers' consent and privacy:** add your terms and privacy links under Storefront; know that "Delete my account" erases personal details but keeps payment records, and that a media server keeps the copy of the email it was given (disable or remove the account there).
10. **Support access:** "Act as someone" is audited in the audit log of the organisation acted in. Review those entries periodically.
11. **Support staff:** invite helpers under Customers > Support staff. They can answer problem reports and look up customers and payments, and change nothing else. Remove them there when they leave; their sessions end at once.
12. **Emailing customers:** needs the seller's own verified mail server (Email page). Set `PUBLIC_ORIGIN` so the opt-out link in each message points at your site, and `AUTH_ENCRYPTION_KEY` so opt-out links can be signed. Delivery is gradual: expect a large list to take several worker passes.
13. **Developer tools:** webhooks need `AUTH_ENCRYPTION_KEY`. Webhook addresses must be https names that resolve to public addresses (`WEBHOOK_ALLOW_PRIVATE_HOSTS=true` only for local testing). Receivers should verify `X-PlixFen-Signature` and de-duplicate on `X-PlixFen-Delivery`; delivery is at least once.
14. **Customers' problems:** someone should read Problem reports daily (they also appear under Needs attention). Replies are emailed only if the platform mail server is set.
15. **Refer a friend:** off until you switch it on. It needs the background worker, because that is what adds the free days. Look at entries marked "Needs a check".
16. **Languages:** ask a native speaker to read the customer pages in any language you plan to advertise. The wording is in `apps/web/translations.ts`.
17. **Updates:** in GitHub, open Settings, then the security section, and switch on Dependabot alerts and security updates. Merge its pull requests once the checks are green.
18. **Independent test:** hand `docs/SECURITY_TEST_BRIEF.md` to a tester before taking real money.
