# PlixFen

Docker-first media subscription management platform. v0.2 development build.

## Start

```sh
git clone https://github.com/Ricas13/PlixFen.git
cd PlixFen
cp .env.example .env
```

Set a unique POSTGRES_PASSWORD, BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD (at least 16 characters) in .env. Then:

```sh
docker compose up --build -d
docker compose logs -f app
```

Open http://localhost:3000 using an SSH tunnel for remote servers. The default bind is loopback. Bootstrap creates the first admin only if users is empty. Remove bootstrap credentials from .env and recreate the app after successful setup. Set COOKIE_SECURE=true behind HTTPS with the original Host header retained.

PostgreSQL data persists. The startup migration runner applies new schema migrations without deleting existing volumes. Never delete your volume to upgrade.

## Implemented

Database-connected health, first administrator bootstrap, salted scrypt passwords, opaque hashed session tokens, login/logout, CSRF checks, tenant-scoped admin reads and draft creation for servers, library groups, plans with server and library selections, audit events, iOS-inspired responsive pages and existing domain logic.

## Full-platform development branch
The branch adds read-only Jellyfin/Emby/Silo/Plex discovery with encrypted API keys. Set MEDIA_ALLOWED_ORIGINS to a comma-separated list of exact origins approved by the Docker host operator, and MEDIA_ENCRYPTION_KEY to a stable 64-character hex key. Do not enter real credentials until you have reviewed the security and network configuration. HTTP is permitted only for explicitly approved origins; prefer HTTPS.
The admin can create customer and reseller records, generate one-time activation links, assign reseller server/library grants, and view a public storefront. Resellers can create drafts within grants. Published plans require verified capabilities and current discovery; no live capability certification path is enabled yet. Live checkout remains disabled. An explicit test-only Stripe configuration can enable the one-time sandbox checkout path; never set a live key. Configure ENABLE_STRIPE_TEST_CHECKOUT=true, STRIPE_TEST_SECRET_KEY, STRIPE_TEST_WEBHOOK_SECRET and PUBLIC_ORIGIN, then verify a connected test account in Payments. Webhook endpoint: /webhooks/stripe/test. Only signed test-mode paid events settle; no external access is granted.
The Compose worker refreshes provider discovery, releases expired credit reservations and recalculates desired subscription policy. It deliberately never treats desired state as external access. The Operations screen includes bulk migration previews and audited temporary overrides. No live cutover or commercial provider provisioning is enabled. Explicit ENABLE_PROVIDER_SANDBOX and MEDIA_SANDBOX_ORIGINS settings allow the worker to provision a separately registered test-only Silo server, but only after verified playback capability evidence is available. The CI path uses synthetic certification fixtures and a mock provider. Test payments cannot provision a normal server.
Optional authenticator MFA is available after setting AUTH_ENCRYPTION_KEY (64 hex characters). Back up that key securely. Set BOOTSTRAP_PLATFORM_OPERATOR=true with the bootstrap credentials to explicitly enrol the first platform operator; disable that flag and remove bootstrap credentials after setup. The Platform screen creates isolated organisations and tracks paid-customer usage; it does not invoice.
See docs/RELEASE_GATES.md for verified and outstanding work.

## Not production ready

This is a development build. **No live payments, no live media provisioning and no live provider certification exist.** Everything touching Stripe, PayPal, Jellyfin, Plex, Emby, Silo and Seerr is mock/contract-tested or sandbox-gated; see `docs/RELEASE_GATES.md` for what is done, what is unimplemented and the external activation gates, and `docs/OPERATIONS.md` for deployment, HTTPS, upgrade/rollback, key rotation and alerting.

Notable behaviours added since v0.2: PostgreSQL row-level security with separate tenant/system roles (hardened overlay), provider-grouped branded storefront with optional public registration and universal identities across storefronts, iOS-style interface with a mobile tab bar and view transitions, PayPal recurring subscriptions (authenticated readback settlement, API shapes not live-verified), Stripe hosted payment-method portal and subscription restoration, wholesale refund reconciliation cases, payment reconciliation findings, in-app/email/Discord/Telegram notification lifecycle, platform invoicing with a verified tax-configuration gate and suspension policy, a Prometheus `/metrics` endpoint (token-protected) and graceful shutdown. Login throttling is per process and the app is intended to run as a single instance. Keep private and do not enter real customer data yet.

```sh
docker compose run --rm --no-deps app npm test
```

CI runs typechecking, domain/password tests and an authenticated Docker/PostgreSQL smoke test.

Sandbox reseller testing: when the test Stripe checkout is explicitly enabled, admins may grant test credits or membership days on the Resellers screen. These grants are audited and are not real payments. Never reuse a development database as a production billing ledger. Resellers see their current available/reserved credits or membership usage on Wholesale pricing.

For existing Stripe Standard test accounts, set STRIPE_TEST_CONNECT_CLIENT_ID to your sandbox OAuth client ID, enable OAuth for that sandbox, and register PUBLIC_ORIGIN/payments/connect-return as the exact redirect URI in Stripe. Sellers authorize through Stripe and confirm from their original PlixFen session. Manual account-ID assignment is no longer exposed in the web UI. New-account onboarding is not implemented. This is test-only; real merchant eligibility remains a release gate.

Stripe sandbox recurring checkout currently supports direct-seller fixed day-based periods (1–365 days), not reseller recurring funding. Configure the connected-account webhook to API version 2024-10-28.acacia for the documented invoice fields, with checkout.session.completed, checkout.session.expired, invoice.paid, invoice.payment_failed, customer.subscription.deleted and charge.refunded. Only exact full-period, non-proration paid invoices grant time. Invoice-first ordering retries until Checkout binds the subscription. Cancellation preserves already-paid access. Unrecognized invoice structures require review; do not enable live payments.

PayPal sandbox: set ENABLE_PAYPAL_SANDBOX=true, AUTH_ENCRYPTION_KEY and HTTPS PUBLIC_ORIGIN. Each seller registers its own sandbox REST application's webhook at PUBLIC_ORIGIN/webhooks/paypal/test/{their-PayPal-merchant-ID}, subscribing to PAYMENT.CAPTURE.COMPLETED, then enters its client ID, secret, merchant ID and webhook ID in Payments. Registration and default receiving merchant are checked through PayPal sandbox; the validation order is never captured. Buyers return to their account and confirm approved orders. Signed events and authoritative capture readback share the same idempotent settlement transaction as Stripe. Recurring PayPal billing and refund initiation are not implemented.

## Backup and recovery drill

From the repository root, run `bash scripts/backup.sh /secure/path/plixfen.dump`, then `bash scripts/restore-drill.sh /secure/path/plixfen.dump plixfen_restore_drill`. The archive is a consistent PostgreSQL custom-format logical dump with a SHA-256 sidecar and restrictive file permissions. Restore creates a new database; it never overwrites the running database. Keep archive and checksum in encrypted offsite storage, and retain the original AUTH_ENCRYPTION_KEY and MEDIA_ENCRYPTION_KEY securely and separately. A checksum detects corruption, not malicious alteration. Backups contain sensitive data, even when individual credentials are encrypted. Never start a worker or connect to payment/provider endpoints from a restored copy until it has been isolated and reconciled. CI exercises the restore drill with synthetic data. Scheduling, offsite retention and a tested production disaster-recovery procedure remain operator responsibilities.

Silo sandbox migrations: preview, approve eligible provisioned one-time subscriptions, then the worker stages a restricted destination account and verifies source suspension before changing the assignment. Normal reconciliation enables the destination only after the database cutover. The Operations screen supports cancellation and pre-cutover rollback when the destination identity is known. Ambiguous creation remains blocked for manual review; no blind retry, source deletion or post-cutover rollback. Live/cross-provider and recurring migrations remain disabled.

## Hardened database deployment (row-level security)

Set two distinct strong secrets in the deployment configuration: `PG_RUNTIME_PASSWORD` (tenant role) and `PG_SYSTEM_PASSWORD` (system role), each at least 24 characters. Stop existing application and worker processes before changing roles, then run `docker compose -f compose.yaml -f compose.secure.yaml up -d --build`. The one-shot migrator is the only process holding the owner credential: it applies migrations and configures two non-owner, non-superuser, `NOBYPASSRLS` login roles.

- `plixfen_runtime` (tenant role): used for every authenticated web request. PostgreSQL row-level security restricts every tenant table (all tables with `organisation_id`) to the organisation bound to the connection (`app.org_id`, set by the connection layer from the authenticated session and cleared on release). Missing `WHERE` clauses, IDOR lookups and cross-tenant inserts/updates are rejected by the database. It has no access to password-reset records or migration state and cannot modify platform operators.
- `plixfen_system` (system role): pre-authentication flows (login, activation, password reset), payment and notification webhooks, the worker, and platform-operator pages that legitimately span tenants. App and worker receive it; only the app additionally receives the tenant credential.
- Neither role can run DDL or update/delete append-only financial and audit history.

Limits: the tenant binding is a session setting enforced by PostgreSQL, so SQL injection in a tenant request would be able to change it; parameterised queries remain mandatory. Reseller/customer separation inside one organisation is still enforced by application checks, not RLS. Without the secure overlay (plain `compose.yaml`) the application connects as the database owner and RLS is not enforced; use the overlay for any real data. `tests/rls-db-smoke.ts` attempts cross-tenant reads/writes and checks that every future table with `organisation_id` has a policy; CI runs it and the authenticated workflow against the hardened stack. Run the migration service again on upgrades. Independent security review remains required. Do not use a restored production database with an active worker without reconciliation.

## Scheduled encrypted offsite backups
Install `age`, `rclone`, and `flock` on the backup host. Generate an age key on a separate secure recovery machine; copy only the public recipient into a protected recipient file on the backup host. Configure a dedicated rclone remote with write/read access and preferably server-side versioning or immutable retention. Set `PLIXFEN_BACKUP_RECIPIENTS`, `PLIXFEN_BACKUP_STAGING` (private existing directory) and `PLIXFEN_BACKUP_REMOTE` in `/etc/plixfen/backup.env` (mode 0600). Adapt the working directory and service account in `deploy/plixfen-backup.service` to your deployment; the account must be able to run Docker Compose, which is privileged. Copy the service and timer to systemd, reload, and enable the timer only after a manual successful run. The supplied timer defaults to daily 03:15 UTC plus jitter. Backups stream directly into age, are uploaded immutably and verified by downloading and hashing ciphertext. No plaintext archive is stored on the backup host. The script never deletes remote archives; configure retention at the remote provider and monitor failures. CI uses a local rclone fixture, not an actual offsite account. Restore using `bash scripts/restore-encrypted-drill.sh /secure/identity backup.dump.age plixfen_restore_drill` in an isolated environment. Preserve application encryption keys separately; they are not included in the database backup.
