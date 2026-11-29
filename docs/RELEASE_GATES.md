# Full-platform PR delivery gates

This branch is a development implementation, not production certification. Keep all real commercial activation disabled until the provider capabilities, content rights and merchant approvals are verified.

- [x] Docker baseline and database migrations
- [x] Admin authentication and draft catalogue
- [x] Tenant-scoped commerce tables and transactional credit ledger
- [x] Durable job primitives with lease fencing
- [x] Paid-value arithmetic, upgrade/downgrade timing, membership count tests
- [x] Jellyfin/Emby read-only discovery implementation, encrypted credentials and explicit library mapping (mock tests; live verification pending)
- [x] Administrative customer records and pending reseller agreements
- [x] Silo and Plex read-only discovery adapters (mock-tested, not certified)
- [x] Silo guarded policy and restricted account creation primitives; Emby policy write/readback primitives
- [ ] Live provider discovery and playback enforcement certification; remaining provisioning adapters
- [x] Opt-in test-only Silo account creation, guarded reconciliation, readback, suspension and one-time temporary credentials (mock integration, not live certification)
- [x] Jellyfin test-only account creation, restrictive library policy and playback-session watchdog with readback; expiring sandbox test attestations for Silo/Jellyfin
- [x] Emby sandbox attachment of explicitly pre-staged disabled/password-protected users; guarded policy reconciliation
- [ ] Production provider-specific policy enforcement (Jellyfin watchdog is client-dependent, not a hard admission limit), remaining account provisioning adapters and live reconciliation
- [x] Customer/reseller one-time account invitations and scoped read-only portals
- [x] Admin resource-grant management for reseller servers and libraries
- [x] Public storefront and publication gate, without checkout
- [x] Reseller-scoped draft and customer creation with backend grants
- [x] Immutable published plan versions and resource mappings enforced in PostgreSQL; new-version creation and archival preserve existing contracts
- [x] Seller-scoped one-time retail and extension promotion codes, percentage/fixed discounts, global and per-customer limits, reservation and actual cash accounting
- [x] Configurable direct-seller Silo/Jellyfin sandbox trials for invited first-time customers, capacity reservation and same-assignment paid conversion
- [x] Configurable win-back discounts restricted to previously paying customers whose access has lapsed for the specified minimum period
- [x] Customer-scoped payment/refund history, display-name updates and same-assignment expired one-time renewals with Stripe or PayPal and eligible win-back offers
- [ ] Remaining customer self-service, recurring promotions and reseller trial funding
- [x] Audited manual subscription/reseller suspension and restoration without altering commercial payment records; expiry worker
- [x] Resellers invite their own customers and configure separate sandbox Stripe accounts
- [x] Explicit sandbox-only reseller funding grants with idempotency, audit records and reseller balance/allowance display
- [x] Administrator-priced Stripe test wholesale credit purchases and paid membership extensions, separate merchant and idempotent settlement (synthetic coverage)
- [x] Opt-in fixed-period Stripe sandbox reseller membership renewals, duplicate invoice protection and cancellation at renewal; price locked until cancellation
- [ ] Automatic membership repricing and wholesale refund reconciliation
- [x] Opt-in test-mode Stripe direct-charge adapter, test merchant configuration, hosted sandbox checkout and signed atomic one-time settlement (no live checkout)
- [x] Full synthetic PostgreSQL flow test: checkout, duplicate payment, paid-value interval, desired policy, override, migration preview and credit holds
- [x] Existing Stripe Standard test account connection via OAuth with one-use seller/session-bound state; manual account-ID web assignment removed
- [x] PayPal sandbox one-time orders, seller-specific credentials, authenticated capture readback and verified webhook settlement; mock-provider/PostgreSQL integration tests for ownership, capture, webhook verification and duplicate settlement
- [x] New Standard Stripe sandbox account onboarding with durable idempotency, authenticated link refresh and readiness readback
- [x] PayPal sandbox partial/full refund request, authenticated capture/refund readback, monotonic cumulative refund and signed webhook reconciliation
- [ ] PayPal recurring billing and live payment certification
- [x] Test-mode one-time extensions preserve assignment, original contract terms and non-overlapping paid-value intervals; capacity reservation at checkout
- [x] Customer pending-checkout resume and cancellation of unlaunched attempts; signed Stripe expiry releases launched reservations
- [x] Direct-seller sandbox one-time plan changes: immediate paid upgrade for a single current paid interval, scheduled downgrade applied on paid renewal after expiry; immutable plan history
- [x] Direct-seller Stripe sandbox recurring checkout, invoice-backed paid periods, cancellation at renewal and capacity reservation; synthetic integration coverage for initial invoice, retry, renewal, failed payment and cancellation
- [x] Direct and membership-reseller one-time prepaid/multi-interval upgrades; single-interval credit-reseller upgrades use locked wholesale rate and proportional incremental credit reservation
- [ ] Live recurring checkout, reseller recurring funding and recurring plan changes; multi-rate credit-reseller upgrades and zero-charge/unused-value changes
- [x] Fixed and formula wholesale rate versions, rate gates, transactional credit reservation/capture/release primitives
- [x] Sandbox retail checkout reserves wholesale credits or membership capacity and atomically captures/releases funding with payment settlement or terminal expiry
- [x] Test-mode Stripe cumulative refund reconciliation, duplicate/out-of-order protection, payment history and explicit access review
- [x] Seller-scoped Stripe sandbox partial/full refund initiation, durable request, specific provider refund readback and signed cumulative confirmation; no blind retry after ambiguous submission
- [ ] Production financial reconciliation, wholesale refund policy and multi-rate reseller upgrades
- [x] Persisted same-provider bulk migration previews with effective policy, reseller grant, library and capacity checks
- [x] Admin temporary/permanent override persistence, overlap checking and desired-state calculation
- [x] Docker operations worker for expiry, discovery refresh and desired-state updates
- [x] Silo sandbox migration approval, durable destination reservation, disabled staging, verified source suspension, atomic assignment cutover and pre-cutover rollback (synthetic integration coverage)
- [x] Jellyfin sandbox migration adapter with source and destination stream-stop readback (provider certification pending)
- [ ] Live bulk migration cutover and rollback, remaining providers and post-cutover recovery; paid credit upgrade execution and real provider reconciliation
- [x] Optional authenticator MFA, replay-resistant codes and single-use recovery codes
- [x] Explicit platform operator onboarding, isolated new tenants and daily active-paid-customer usage snapshots
- [x] Opt-in TLS SMTP password reset delivery, hashed one-use links, retained MFA and session invalidation; authenticated password changes
- [x] Opt-in mandatory privileged MFA enrollment, server-side route gating and prevention of disabling mandatory authenticators
- [x] Optional non-owner app/worker runtime role, isolated migration service and append-only history permissions; hardened Compose smoke coverage
- [x] Per-tenant PostgreSQL row-level security with separate tenant (RLS) and system roles, tenant-bound connections for authenticated requests, bypass-attempt tests and a CI guard for future tables (hardened Compose overlay)
- [ ] Seller-level (reseller/customer) RLS inside an organisation and independent penetration tests
- [x] PostgreSQL logical backups, SHA-256 integrity validation, isolated restore tooling and CI restore drill
- [x] Opt-in Discord/Telegram sandbox payment notifications and delivery history; encrypted seller channels and bounded outbox processing
- [x] Configurable SaaS usage rates, exact complete-period statement generation, operator publication and tenant-scoped published history
- [x] Worker readiness endpoint, tenant-scoped operations issue counts and audited failed-job retry; grouped responsive navigation
- [x] Streaming age-encrypted backup/restore, rclone immutable upload and remote checksum verification, optional systemd timer and local-remote CI drill
- [x] Read-only Seerr sandbox instance configuration, verified Jellyfin user observations, encrypted credentials and scoped customer request links
- [ ] Full notification lifecycle, Seerr provisioning and entitlement enforcement, tax invoices and real platform payment collection, remote retention configuration and production monitoring/visual acceptance
- [x] Public storefront grouped by provider (empty providers hidden) with billing method, duration, streams, libraries and locations; seller-configurable name, https logo and contrast-checked accent colour (browser-verified at desktop/mobile, light/dark; screenshots via `tests/visual/shots.mjs`)
- [ ] Live end-to-end and legal/commercial certification

No checkbox represents live integration certification. Tests are required for each implementation increment.

## External production activation gates (cannot be closed by code)

- Real Stripe and PayPal sandbox and live merchant account verification and approval
- Real Jellyfin, Plex, Emby and Silo servers: live testing and capability certification (Jellyfin has no hard concurrent-stream admission limit; Plex per-user stream/quality limits are not claimed)
- Independent penetration test and security review (including seller-level isolation inside an organisation)
- Commercial licensing and content rights; tax configuration and legal approval for invoicing
- Actual offsite backup destination, retention policy and restore verification on production infrastructure

## Known unimplemented scope at this revision

Recurring PayPal billing, live-mode payments, reseller recurring retail funding, multi-rate credit upgrades and zero-charge/unused-value plan changes, wholesale refund reconciliation policy workflow, Plex/Emby production provisioning adapters, Seerr provisioning (read-only today), public customer registration, tax invoices and real platform fee collection, full notification lifecycle, Prometheus metrics and alerting, post-cutover migration recovery. These remain unchecked above and are not production-ready.
