# M16 — Privacy & Sessions

## Existing security foundation

M16 reuses the single `Account`, opaque-token `Session`, and `SecurityEvent` structures. Session rows retain only token and CSRF-token hashes, lifecycle timestamps, and a User-Agent string. Login security events use `occurredAt` (database `occurred_at`) and safe event types; successful-login metadata references its session. Password changes retain the existing Argon2id verification and validation and revoke every session. No schema or migration change is required.

## Settings experience

Settings → Privacy & Security shows up to 100 owner sessions that are unrevoked and valid under both idle and absolute expiry. The server marks the current session from authenticated request context. Other sessions can be revoked individually or together after explicit confirmation; bulk revocation preserves the current session. Current-session sign-out continues through the existing logout flow. The section also reuses the existing password-change endpoint and provides up to 50 recent account-linked successful, failed, and temporarily restricted login events (the UI requests 30).

All timestamps are stored as UTC instants and displayed in `Asia/Colombo`. Browser and OS names are best-effort labels parsed from the existing User-Agent; they are informational and not device identities. Raw User-Agent, session tokens, hashes, CSRF material, passwords, and event metadata are not returned by the new responses. Unknown/misspelled account login failures have no account link and are not shown as the owner's history.

The Settings section uses the shared Zen Monochrome tokens. Session surfaces and browser icons are neutral; the current session and successful sign-ins use restrained success green, failed sign-ins and revoke controls use muted danger red, and restrictions use warning amber. Text labels remain present so state is not conveyed by color alone.

## API

- `GET /api/v1/auth/sessions`: bounded valid-session metadata, current-session flag, approximate browser/OS labels.
- `GET /api/v1/auth/login-history?limit=20`: owner-linked login event history; `limit` is 1–50.
- `DELETE /api/v1/auth/sessions/:id`: revoke another valid owner session. Attempting to revoke the current session returns `409 CURRENT_SESSION`.
- `POST /api/v1/auth/sessions/revoke-others`: revoke valid other sessions and preserve the caller.
- Existing `POST /api/v1/auth/password/change` and `/auth/logout` semantics remain authoritative.

Unsafe endpoints use the existing authentication, exact-Origin, CSRF and private no-store middleware. Session validity is enforced by authentication on subsequent requests, not by frontend list state.

## Client IP and retention

No client IP is shown. Express proxy trust remains disabled; the Cloudflare/Caddy forwarding chain is not established by this change as safe for identifying the original client. Forwarded headers are not used to derive a displayed address. No fingerprinting, geolocation, or User-Agent parsing dependency is added.

The existing security-event policy retains events for 365 days and has no automatic cleanup job. The timestamp is `SecurityEvent.occurredAt`; any retention cleanup remains a separately approved maintenance operation. M16 performs no retention SQL or cleanup.

## Verification

The M16 change uses mocked database fixtures. Backend route and User-Agent tests cover ownership, current-session handling, expired/revoked filtering, safe response fields, bounded login history, CSRF/Origin, revocation behavior, fallback labels, and ignored forwarded-IP display. Frontend tests cover Settings integration, Colombo timestamp presentation, confirmation, semantic login states, loading/error handling, and password-change handoff. Theme regression uses the database-free frontend suite and isolated builds; CSS inspection does not establish live-browser visual acceptance. These tests do not establish PostgreSQL transaction behavior. No production or isolated database was accessed, and no schema or migration changed.

M15 owner-reported browser acceptance remains recorded separately; no M16 authenticated browser acceptance is claimed.

## M16.3 verification

Against a fresh disposable PostgreSQL 16 database with all eight existing migrations, the authentication integration suite passed 17/17. This included bounded owner session listing, current-session identification, exclusion of expired/revoked sessions, rejection of current-session revocation, concurrent idempotent revocation of another session, revoke-others preserving the caller, and rejection of subsequent requests using revoked cookies. Login-history tests verified successful and known-account failed events, exclusion of unknown-account attempts, `occurredAt` ordering, bounded results and safe metadata projection. Fixture cleanup left zero accounts, sessions, login attempts, security events, Tasks or Knowledge articles. Test-only credentials and the labeled database, network and volume were removed.

The existing isolated Knowledge and Dashboard integration suites also passed (11/11 and 4/4). Their harness verified the eight-migration chain, migration rollback/lock behavior, M9 compatibility and preservation of synthetic Knowledge data. No production database was accessed. The harness emitted the known rootless Podman health-check timer warning; bounded direct PostgreSQL readiness and its isolated checks succeeded without host configuration changes.

The auth restart test initially failed because its child API process did not receive M14's required private Knowledge storage directory and used a fixed port. The test now provisions a unique temporary directory and ephemeral loopback port, polls readiness for a bounded 15 seconds, and removes that directory in `finally`. The corrected run passed 17/17.

Database-free verification passed 118 backend, 77 frontend and 38 operations tests (233 total). Backend and frontend TypeScript, ESLint, Prisma validation and Client generation, isolated builds, shell/Node syntax checks, systemd unit verification, and `git diff --check` passed. Full and production dependency audits reported zero vulnerabilities. Prisma schema and all eight migrations are unchanged. Production API/database identities, private network and volumes, loopback binding, service state and frontend checksum matched the expected M15 baseline.

The local source checks calculated text contrast ratios on `#1C1C1C` of 13.45:1 primary, 6.53:1 secondary, and 4.74:1 subtle; semantic colors ranged from 4.97:1 to 7.04:1. The checked legacy purple and blue-grey decorative values no longer occur in application CSS. No browser executable or installed browser automation package was available, so desktop/mobile rendering, overflow and actual focus appearance remain pending live visual verification. CSS inspection and jsdom tests are not visual acceptance. Two isolated build outputs remain at `/tmp/sathsec-zen-m163-backend-dist` and `/tmp/sathsec-zen-m163-frontend-dist`: the environment rejected their authorized cleanup command, and no alternate deletion method was used. No isolated containers, networks, volumes, or credentials remain.

No proxy trust changes were made. Client IP remains omitted because the Cloudflare/Caddy forwarding chain is not verified for original-client identity. Revocation prevents subsequent authentication but does not cancel requests that were already in progress. No schema or migration changes were made.

## M16.4 production release

On 2026-12-14, Privacy & Sessions and Zen Monochrome were deployed together with no schema change and no migration execution. Production migration status reported eight migrations and an up-to-date schema before and after deployment. The API candidate image is `8fd821e36bd169e219df34ee00ea9f6e4d0bcdf827d48ffb9d27c837110de211`, running in container `cb0734b2509b27b4af622ce8d993fc57b794b3a52509b5ec5daf1fefad1e3eb9`. It uses the reviewed production Origin and secure-cookie profile, the restricted runtime role, the existing private Knowledge volume and the existing read-only healthcheck. The previous M15 image is retained as `localhost/sathsec-zen-backend:rollback-20261214T111219308854939`.

The frontend was built in isolated staging and activated after its 39 candidate assets were copied and verified. Its origin index SHA-256 is `ee7a6623417abd90dfddf9b88886cf024320b66dc8e921215fc7d8011bc8996a`; the verified manifest is `backups/frontend-releases/m16.4-20261214.sha256`. The full M15 frontend rollback copy and manifest are under `backups/frontend-releases/m15-pre-m164-20261214T110000Z`; its index hash remains `8c4395be8acd3a329fbc3a355765bc8470e2155cd419634ad29bdf064806e572`. Public routes returned 200, and the public M16 JS/CSS bytes matched staging. Cloudflare altered the public HTML checksum while preserving the M16 hashed asset references. Caddy and Cloudflare were not changed or reloaded.

The M16.4 database-free suites passed 118 backend, 77 frontend and 38 operations tests (233 total); TypeScript, lint, Prisma validation/generation, builds, syntax checks, systemd verification and `git diff --check` passed. Full and production audits reported zero vulnerabilities. The 17 auth/session, 11 Knowledge and 4 Dashboard PostgreSQL tests are M16.3 historical isolated evidence, not tests run against production or rerun for M16.4. Production smoke checks used unauthenticated requests only: health/readiness returned 200; protected session, history, module and attachment routes returned 401 with `no-store`; an untrusted Origin probe returned 403. No login, session revocation, password change or authenticated write was attempted.

The known rootless Podman health-check timer warning appeared during container replacement. Direct readiness and the existing explicit read-only healthcheck passed. Both Zen services are active and enabled with zero API restarts; PostgreSQL, network, database volume and Knowledge volume identities are unchanged. Existing coordinated backup `backups/sathsec-zen-20261214T075640Z` was retained; its database and attachment archive checksums passed and `pg_restore --list` succeeded. No restore was attempted.

Cleanup of `/tmp/sathsec-zen-m163-backend-dist` (856 KiB), `/tmp/sathsec-zen-m163-frontend-dist` (1.1 MiB) and `/tmp/sathsec-zen-m164-frontend-staging` (1.1 MiB) is deferred because the execution restriction rejected the earlier cleanup command. Inspection found only generated JavaScript/source maps, bundled fonts, static HTML and a local manifest, no credential or personal-data files, no active dependent process, and approximately 14 GiB remained free. No isolated containers, networks, volumes or test credentials remain. The owner reports M16 authenticated browser acceptance PASS; individual browser scenarios are not inferred.
