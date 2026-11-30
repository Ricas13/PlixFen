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
- [x] Automatic membership repricing at renewal (offer price change applies from the next period boundary via a no-proration Stripe price update with readback; paid periods locked; currency/term changes raise a notice) and wholesale refund reconciliation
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
- [x] iOS-style interface layer: SF-style icons, translucent materials, floating mobile tab bar with bottom sheet, cross-page view transitions, spring press feedback, staggered entrances, iOS switches/segmented controls, large-title collapse, reduced-motion support; real-browser (Chromium) workflow test in CI
- [x] PayPal recurring subscriptions: seller-specific product/plan creation with readback, subscription approval, settlement only from authenticated subscription/transaction readback (webhooks only trigger reconciliation), failed-payment and suspension handling, cancellation, abandoned-approval expiry, worker reconciliation (PostgreSQL + mock Billing API; request/response shapes, enums and limits were checked against PayPal's official OpenAPI specification (paypal/paypal-rest-api-specifications) but **not against a live PayPal sandbox**)
- [x] Stripe recurring plan changes for direct sellers (same billing interval): immediate upgrade charging the prorated difference with the new price from the next invoice, scheduled downgrades at renewal, revert of cancelled downgrades, price locking per paid period, replay-safe settlement (billing behaviour per Stripe docs: item replaced by id, `proration_behavior=none`; mock-tested, not live)
- [x] Seerr entitlement enforcement (opt-in per instance; Jellyseerr/Overseerr endpoints and permission enum checked against the official OpenAPI spec and source, mock-tested, not live): only permissions 0 or REQUEST are ever written, accounts holding administrative bits are never touched, freshly imported users have Seerr defaults removed, request quotas for subscribers, suspension/restoration without deleting accounts or history, readback-verified writes, multiple instances mapped to servers
- [x] Zero-charge immediate upgrades for direct sellers when the prorated difference is below the processor minimum (applied without a charge, waived amount recorded, recurring price follows from the next invoice), and unused-value preservation: when the new plan costs less for the remaining time, the unused value becomes append-only customer credit applied to later one-time purchases and renewals down to the processor minimum (expiry-safe, derived from checkout state); a further immediate upgrade in the same paid period is blocked to prevent double counting. Reseller-funded upgrades keep the reviewed path
- [x] Post-cutover migration recovery (same-provider sandbox): returns a customer to the original source account (only ever suspended, never deleted) with both accounts verified disabled before an atomic assignment switch, provider failures change nothing, no double enablement; not live-certified
- [x] Wholesale refund reconciliation: policy (manual / auto-reclaim unspent / auto-shorten unused days), proportional entitlement, never creates credits or touches customer contracts, explicit resolutions (reclaim, write off, recovered externally, suspend reseller), admin screen
- [x] Financial reconciliation: Stripe PaymentIntent listing and PayPal capture readback versus internal settlements (missing/duplicate/amount/refund/status differences), findings workflow, worker job
- [x] Notification lifecycle: durable in-app inbox, expiry/trial/payment/low-credit/suspension/provisioning/migration/reconciliation events de-duplicated by event key, customer email outbox with opt-out and no resend on ambiguity, generic forwarding to Discord/Telegram, tenant thresholds
- [x] Public registration (opt-in per storefront) with hidden-field trap, signed minimum-fill-time token, per-address and daily caps, neutral responses; universal identity across storefronts with join, switch and invite-existing-identity (password-proved); login throttle counts failures
- [x] Platform invoicing: configurable tax (no hardcoded rates/VAT), mandatory verification gate (optional second verifier) before invoices can be issued, immutable numbered invoices (DB trigger), dunning, configurable tenant suspension policy that stops new sales but never deletes customers, finance reports
- [x] Stripe hosted Billing Portal for payment-method management, subscription restoration; PayPal autopay link
- [x] Operations: token-protected Prometheus `/metrics`, graceful shutdown, `docs/OPERATIONS.md` (HTTPS, upgrade/rollback, key rotation, alerts)
- [x] Audit-log search (tenant-scoped for administrators, cross-tenant for platform operators) with action/actor/date/security filters, validated inputs and cursor paging
- [x] Email verification for self-registered customers (hashed single-use 24h tokens, resend limit, purchases blocked until verified when `REQUIRE_EMAIL_VERIFICATION=true` and SMTP is configured; invited identities are verified by their link) and trusted-proxy aware throttling (`TRUSTED_PROXY_HOPS`)
- [x] Wholesale membership repricing worker job and corrected receipt amounts
- [x] Security-event auditing (failed sign-ins, failed MFA, MFA enable/disable, password change/reset, per workspace, no sensitive metadata) with administrator notifications for repeated failures and MFA removal; backup outcome reporting with metrics/alerts
- [x] Encryption-key rotation tool (`npm run rotate-keys`): context-bound re-encryption of all stored secrets, dry run, all-or-nothing, idempotent
- [x] Guided onboarding for administrators, resellers and customers: per-user persisted checklist (progress derived from real data), coachmark that highlights the exact form to use, skip step / skip whole guide / restart, mobile layout, and a Getting started page; real-browser and database tests
- [x] Charts and analytics: accessible server-rendered SVG charts (palette checked for light/dark, zero baseline, selective labels, hover titles, table view, empty states) for seller payments received and active paying customers, and for platform fees collected and platform usage
- [x] Live stream control (administrators): list active sessions per connected server; Jellyfin/Emby pause, resume, stop and on-screen message; Plex stop and message (Plex's documented `POST /status/sessions/terminate` with a viewer-visible reason; a message therefore ends the stream; Plex documents no pause/resume); Silo has no documented session API and is not offered. Acts only on a session currently playing on that server, every action (including failures) is audited. Mock/contract tested; not live-certified, and the stored API key must be allowed to administer sessions
- [x] Portal activity log: every authenticated page view and action (normalised route, status, address, browser; no query strings or form bodies), workspace-scoped with RLS, administrator-only viewer with filters, retention via `ACTIVITY_RETENTION_DAYS` (default 90)
- [x] Dark glass interface (default; light theme opt-in), mobile tab bar and layouts
- [x] Seerr customer request-quota display (read-only `GET /api/v1/user/{id}/quota`, validated and clamped; mock-tested)
- [x] Certification kit: `npm run certify` collects automated evidence against real sandbox/test instances (live keys refused, reuses the test-only adapters, mutations opt-in) and `docs/CERTIFICATION.md` lists accounts, variables, manual steps, non-code gates and a sign-off ledger. No integration has been run live; every ledger row is "not certified"
- [x] Seller custom domains: DNS TXT ownership proof plus CNAME/A routing check, hostnames unique across sellers, platform host and its subdomains reserved, 3 per seller; re-checked by the worker (pending domains activate when DNS propagates, active ones stop after three consecutive failures and recover automatically); served only as that seller's storefront and customer sign-in (staff sessions and staff login are refused on custom hosts, platform/metrics/webhook/internal paths and other sellers' shops return 404); checkout return URLs and emailed links use the customer's own domain while webhooks stay on the platform origin; Docker overlay with Caddy on-demand TLS that only issues certificates for verified hostnames. Tested offline and over HTTP with real Host headers; no live DNS or certificate issuance has been exercised
- [x] Simple by default: everyday pages in the sidebar with the rest under "Advanced"; hover/tap help balloons on form labels, checkboxes, section headings and navigation (plain-language dictionary applied automatically; keyboard focus and touch supported); compact overview (one next onboarding step, four key numbers); customers see a plain "your access" card (plan, streams at once, libraries, end date)
- [x] Growth page (admins and resellers): customers, paying customers, streams sold, plans sold and profit over 7 days / 30 days / 90 days (weekly) / 12 months (monthly), with animated gradient area and bar graphics, hover readouts, KPI cards with sparklines, most popular plans and table views. Profit = money received + wholesale sold − refunds − wholesale bought, in the seller's main currency; streams and paying counts use each subscription's current plan
- [x] Working currency per administrator/reseller: type a symbol, name or ISO code (ambiguous symbols such as $ and kr ask which one); 16 two-decimal currencies supported by both Stripe and PayPal (GBP EUR USD AUD CAD CHF CZK DKK HKD ILS MXN NOK NZD PLN SEK SGD), per-currency minimum charges from Stripe's published table (never below 0.50), new plans/promotions/offers default to it, growth reports prefer it. Zero-decimal currencies (JPY, KRW…) are deliberately not supported. Mock-tested; real processor behaviour in each currency is not certified (add to the sandbox runs)
- [x] High availability across several servers: shared sessions and database-backed throttles, graceful draining (`/health` 503 while draining), tolerance for dropped database connections and failover (connect retry, plain-read retry, idle-connection error handling), encryption-key fingerprint guard across nodes, reference node compose / HAProxy / Patroni-routing files and `docs/HIGH_AVAILABILITY.md`. Multi-process behaviour is tested in CI; a real multi-server network, database failover timing and shared TLS storage have not been exercised
- [x] Seller-owned email (administrators and resellers): own SMTP server with encrypted password, always-encrypted connection (implicit TLS or mandatory STARTTLS on 465/587/2525), host names that resolve to public addresses only (connection pinned to the vetted address; `SMTP_ALLOW_PRIVATE_HOSTS=true` is an operator opt-in for private relays), test-before-use sent to the tester's own address, rate-limited, short fixed error codes only, customer notices and verification emails routed through it (no silent fallback to the platform sender when it fails); platform password-reset email still uses the platform sender. Tested with a fake server; not tried against real mail providers
- [x] Operations when things break: built-in alerting with webhook/email delivery, delays, reminders, acknowledge and resolve notices (also covers a dead worker); Prometheus rules, Alertmanager and external-probe examples; `docs/RUNBOOKS.md` (recovery targets, per-alert runbooks, disaster procedures, drills, incident template); `scripts/upgrade.sh` with automatic code rollback; CI check that new migrations stay additive; load test (`npm run loadtest`) that found and fixed a slow growth query and missing indexes (all measured queries under 1 s at 100k customers / 300k payments / 500k audit rows). Recovery times are targets, not measurements; paging, on-call and the external probe depend on you setting them up
- [x] Motion polish across all screens: scroll-in reveal with staggered rows and cards, count-up key figures (always ending on the exact value), animated charts, springy controls, cross-fading theme switch, pulsing live indicators; everything is switched off for people who request reduced motion and nothing is left hidden if scripts fail (5 s failsafe). Verified in Chromium only (see Safari/phone note)
- [x] Exports (administrators and resellers, own seller only): transactions (with refunds and net), customers, subscriptions, wholesale purchases, and for administrators the activity and audit logs; CSV (Excel-friendly UTF-8, RFC 4180) or JSON, optional date range with quick presets, streamed in key-ordered pages so size is not limited by memory (2,000,000-row safety cap), spreadsheet-formula injection neutralised, 20 exports per hour, every export audited (counts and range, never the data); customers can download their own data as JSON. No scheduled or emailed exports, no XLSX/PDF, and no accounting-package connectors (QuickBooks/Xero) yet
- [x] Bug-discovery round: remote crash on dropped connections fixed, malformed input (bad ids, NUL bytes) answered with 400 instead of 503, plan prices below processor minimums refused, database connections pinned to UTC; route fuzzer (every route x every role), stored-XSS crawl and disconnect regression test run in CI.
- [x] Step-up re-authentication (inspired by fin-fusion): refunds, overrides, migrations, domain/email/Seerr changes, reseller suspension/funding, refund-case decisions, platform finance changes and expense voiding ask for the password (and authenticator or recovery code when enabled) again. Per session, lasts 10 minutes, wrong attempts throttled across nodes (5 per 15 minutes) and audited; the form is replayed so nothing is lost.
- [x] Global search (admins and resellers): customers, plans, payments, expenses, resellers, servers and pages, own seller only, wildcard characters matched literally; `/` focuses the search box.
- [x] Needs-attention queue: one ranked list (failed/stuck provisioning, unconfirmed refunds, reconciliation differences, reseller refund cases, unreachable servers, failing email or domains, plans ending soon, unpaid checkouts) plus a summary strip on the overview.
- [x] Expenses ledger and true profit: record costs per category in any supported currency (never converted; other-currency costs listed separately), void instead of delete, costs and true profit charts over the same time frames as Growth.
- [x] Guided tour: new users get a welcome balloon; each step dims and blurs the rest of the page, rings the element to use and floats a balloon beside it (narrowing to fit; docked above the tab bar on phones) with an explanation, a concrete example, progress dots, Back / Next / Skip this step / End tour, arrow keys and Esc. Glass background orbs and coloured section icon badges added alongside.
- [x] Explicit provider capability matrix (Jellyfin watchdog is not a hard limit; Emby has no automated secure creation; Plex has no per-user stream limits)
- [x] HTTP-level cross-tenant/role/CSRF/session attack tests, run against the RLS-enforced stack in CI
- [ ] Live end-to-end and legal/commercial certification

No checkbox represents live integration certification. Tests are required for each implementation increment.

## External production activation gates (cannot be closed by code)

- Real Stripe and PayPal sandbox and live merchant account verification and approval
- Real Jellyfin, Plex, Emby and Silo servers: live testing and capability certification (Jellyfin has no hard concurrent-stream admission limit; Plex per-user stream/quality limits are not claimed)
- Independent penetration test and security review (including seller-level isolation inside an organisation)
- Commercial licensing and content rights; tax configuration and legal approval for invoicing
- Actual offsite backup destination, retention policy and restore verification on production infrastructure

## Known unimplemented scope at this revision

These are **not done**; do not rely on them. Reasons are stated honestly: either they need live provider access/documentation that is not available in the build environment, or they were not reached.

- Payments: PayPal plan changes (the revise endpoint requires buyer consent and PayPal's OpenAPI spec does not state when a revised plan is billed, so a safe flow cannot be built without sandbox verification), plan changes between different billing intervals, Multi-rate credit-reseller upgrades, applying customer credit to recurring invoices (credit applies to one-time purchases and renewals only), reseller recurring retail funding, live-mode payments, platform fee card collection (invoices are recorded and paid by bank transfer or similar), tax-compliant PDF invoices.
- Providers: Plex invitation/sharing and suspension (verified against developer.plex.tv: the official PMS API documents no invitation or sharing endpoints, and undocumented plex.tv endpoints are deliberately not used), Emby automated account creation (deliberately unsupported: documented `POST /Users/New` offers no atomic disabled+password-protected creation; staged-account attach only), live certification of all adapters.
- Seerr: Overseerr (Plex) user import (only Jellyseerr exposes an import-from-Jellyfin endpoint; Plex-backed Seerr users must exist), migration of Seerr accounts between instances, live certification.
- Migration: live and cross-provider migration, recurring-subscription migration, recovery after the original source account has been deleted.
- Security: seller-level (reseller/customer) RLS inside an organisation (deliberately not added: capacity, wholesale and checkout accounting legitimately read rows across sellers of one organisation, so seller-scoped policies would break or be bypassed by privileged helper functions; separation is enforced by application checks and covered by attack tests), independent penetration test.
- Customer self-service: media-account password self-reset (not built: Jellyfin's admin reset can leave an account passwordless, which this project forbids, and no verified Silo password API documentation was available; the one-time temporary credential reveal exists), Seerr portal beyond links.
- Platform: tenant metering beyond daily active-customer snapshots (analytics charts now show them), backup-failure staff notifications (alerts exist via metrics).
- Not verifiable here: Docker Compose installation and upgrade drills (no Docker daemon in the build sandbox; they run in CI), real offsite backups.
