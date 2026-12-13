# Deployment and operations

## Status and selected ports

The production M6 API image is healthy on `127.0.0.1:4310`; the M6 frontend is served by Caddy from `frontend/dist`. PostgreSQL 16 is healthy on its private network with the persistent volume attached. Vite remains loopback-only on `127.0.0.1:5174`; PostgreSQL has no published host port. Five migrations are applied, including the Water schema addition. The current API container/image and migration evidence are recorded below under M6.4. Do not infer that personal records are empty; deployment verification did not inspect application records. Recheck ports and resource identities before future lifecycle changes.

## Podman connectivity and resource isolation

`infra/compose.yml` defines PostgreSQL 16 as `sathsec-zen-db`, database `sathsec_zen`, private internal network `sathsec-zen-net`, and persistent volume `sathsec-zen-pgdata`. All Compose commands use explicit project name `sathsec-zen`. No existing project network, database, credential or volume is reused. Rootless Podman is used; preflight verified Podman 4.9.3 rootless mode. The network is internal, with no outbound route.

The Express API is a container on that network and connects to `sathsec-zen-db:5432` as `sathsec_zen_app`. Its host publication is loopback-only `127.0.0.1:4310:4000`. The host Vite server binds loopback port 5174 and proxies `/api` to that API. The one-shot `migrate` container runs Prisma CLI on the same network as `sathsec_zen_migrator`; it has no host port. No `DATABASE_URL` needs to resolve from the host, and no database port is published. The API image installs only backend production dependencies from `backend/package-lock.json`; Prisma CLI, migration credentials and bootstrap credentials are excluded from the API image/container.

## Credentials and environment

Copy `.env.example` to `.env` for local frontend proxy/backend tooling; edit only non-secret values. Compose sets API environment explicitly and does not interpolate DB passwords. `npm run secrets:prepare` generates three independent 256-bit hex credentials under ignored `infra/secrets/` files with restrictive permissions and does not overwrite existing files. Verify the ignore rule with `git check-ignore` before any staging:

- `bootstrap-password`: container initialization and database administrative backup only;
- `app-password`: runtime Express role, table DML only;
- `migrator-password`: Prisma schema/migration owner, used only by one-shot migration service.

PostgreSQL initialization creates the two non-superuser roles, assigns database/schema ownership to the migrator, and grants the app only schema usage plus table DML/sequence usage. The API entrypoint reads its mounted secret and constructs its private connection URL without printing it. Never put credentials in Compose YAML, command arguments, Git, terminal output or logs. The bootstrap superuser credential remains a sensitive operational secret.

## Startup and shutdown sequence

Do not use Podman Compose `up --force-recreate backend` for API-only deployment. In Podman Compose 1.0.6, `compose_up` checks one project-wide YAML hash against all project containers; on a mismatch it calls `down` with the selected service and its dependencies. Selecting `backend` includes `db`, so DB was stopped and recreated despite `--no-deps`. The persistent volume survived, but the container identity changed. The installed source was inspected to confirm this root cause.

Use the explicit rootless Podman scripts in [COMMANDS.md](operations/COMMANDS.md). `db:start` starts the existing DB container and never creates/recreates it; `api:start/stop/restart` target only the API. `api:deploy` defaults to a read-only plan and `--apply` is the only replacement path. It saves the prior image, checks DB/network/volume identities before and after, verifies loopback-only/runtime-only config, and validates liveness/readiness. It never applies migrations. Frontend development is independent and never starts/recreates a service. `dev:stop` stops only the API; stop foreground Vite with Ctrl-C; PostgreSQL remains running. Do not use `podman volume rm` for routine shutdown or upgrade.

Rootless user services `sathsec-zen-db.service` and `sathsec-zen-api.service` are installed, enabled and active. They supervise the existing containers using attached Podman processes; initial adoption and a graceful API-only automatic-recovery check preserved the container identities. The supported API stop/start path and inhibition marker were also verified. Container restart policies remain `unless-stopped`; the host `podman-restart.service` filters for `always` and does not select Zen. No host reboot or database failure was tested. See [STARTUP-SUPERVISION.md](operations/STARTUP-SUPERVISION.md) for verified behavior, rollback steps and remaining integration checks.

## Prisma workflow

Schema: `backend/prisma/schema.prisma`; root Prisma 7 config: `prisma.config.ts`; migration files are append-only in `backend/prisma/migrations/`. `npm run db:validate` and `npm run db:generate` work offline with a non-secret build-only URL. Migration commands are containerized:

- `npm run db:migrate:status` first verifies a local migrator image's complete migration inventory against source checksums, then reports status through a temporary one-shot runner on the private network. Stale or incomplete images and unexpected database targets are rejected; the command never applies migrations;
- `npm run db:migrate -- --approved` applies pending migrations only after explicit review/approval.

Migration commands require the existing named DB to exist and be healthy. Routine API deployment never migrates. Never use `migrate reset` or `db push` against the application database.

The archive migration passed isolated verification and was applied in production under separate approval. The corrected `npm run db:migrate:status` rejected stale `localhost/sathsec-zen-migrator:dev`, selected the local image whose four migration checksums match source, and reported four migrations found with the database schema up to date. The selected image is verified at invocation time rather than permanently pinned by mutable tag. Never use `migrate reset` or `db push` against production. The detailed migration and M4 rollback runbook is in [TIMETABLE.md](TIMETABLE.md#production-migration-runbook-prepared-not-executed).

## Backup

`npm run db:backup` calls `pg_dump -Fc --no-owner` inside the DB container using its mounted bootstrap credential, writes a UTC-named archive beneath `backups/` (or `$BACKUP_DIR`) with mode 0600, checks `pg_restore --list`, and writes/verifies a SHA-256 sidecar. The backup directory is ignored by Git. Backups contain all private personal data; encrypt and store them in a protected location and set retention with the owner.

## Restore verification

Never restore over the application database. `scripts/restore-verify.sh <archive.dump> <sathsec_zen_restore_verify_name>` requires `ZEN_RESTORE_CONTAINER` to identify a separately isolated PostgreSQL verification container carrying label `com.sathsec-zen.role=restore-verification`. It refuses other labels, names outside the verification prefix, and an existing target database; it does not drop databases or clean up verification data. Create that throwaway container/network independently with a separate credential and no application volume, then restore, run integrity/read checks and inspect results. Cleanup should only target the explicitly identified verification container/volume after review. No restore was run during M1.

## Resource and recovery notes

Named volume `sathsec-zen-pgdata` is the durable database state. Recreating the DB container with the same volume preserves it; re-running first-init role SQL does not rotate existing passwords. To rotate credentials, use an explicit SQL/secret rotation procedure and update protected secret files together. If a secret file is lost, do not delete the volume; recovery requires authenticated DB administration or a verified backup restore into a separate instance. Do not automatically prune images, volumes or networks.

## M2 authentication configuration and deployment

M2 adds `TRUSTED_ORIGINS`, `COOKIE_SECURE`, idle/absolute session seconds, account/IP failure window/limit/restriction seconds, and password hash concurrency settings. Development uses `TRUSTED_ORIGINS=http://localhost:5174` and `COOKIE_SECURE=false`; do not expose this HTTP setup beyond loopback. Production must explicitly set HTTPS trusted origins and `COOKIE_SECURE=true`; backend startup refuses insecure production cookie configuration. Express trusts no forwarded headers by default. Configure only the known reverse proxy address before relying on forwarded client IPs.

For future Caddy deployment, put the API on a private network with no direct client route; allow inbound API traffic only from Caddy. Give Caddy a fixed private address and configure Express to trust only that address (not all proxies or a broad forwarded chain). Caddy must discard/replace incoming X-Forwarded-For/Proto/Host with validated client/proxy values. Keep `COOKIE_SECURE=true`, exact HTTPS `TRUSTED_ORIGINS`, SameSite cookies and CSRF checks enabled. Do not alter existing Caddy/firewall/network configuration as part of this preparation.

`npm run auth:bootstrap` and `npm run auth:recover` invoke one-shot `auth-admin` containers on `sathsec-zen-net`. They use only `sathsec_zen_app` and the app secret; the migration/bootstrap DB credentials are not mounted. The commands require the DB to be healthy and an interactive terminal. They are not run during container startup.

Migration `20261126120000_auth_session_controls` was applied with the one-shot migrator. The API runtime is deployed from `localhost/sathsec-zen-backend:dev`, publishing only `127.0.0.1:4310`; Vite is started independently using `npm run dev:frontend` on `127.0.0.1:5174`. PostgreSQL has no published port. No owner or auth test records exist in the main database. The prior M1 API image is retained as `localhost/sathsec-zen-backend:m1-rollback`.

The M2 backend force-recreate unexpectedly replaced PostgreSQL as described above. For M2.1, the direct API-only lifecycle script replaced only `sathsec-zen-api`; the PostgreSQL container ID, image, network ID and volume identity remained unchanged. Health checks passed and the main database counts remain zero. The previous M2 API image is retained under `localhost/sathsec-zen-backend:rollback-20261126T131302385184822` for API-only rollback. Rollback does not reverse database migrations. Never reverse/drop migration objects or restore the live DB backup absent separate explicit approval.

For a safe future migration/backup rollback, first stop and review application compatibility. If application-only rollback is sufficient, run the retained M1 image with the same app secret, network and loopback port while leaving PostgreSQL and its volume untouched. M1 does not understand M2 auth records, so do not use it after creating owner/session data without a compatibility review. Database restoration is a distinct destructive operation and requires separate approval; restore only to a separately approved isolated target for verification.

### HTTPS production and M5 frontend release (2026-12-10)

The API-only deployment helper now creates the API with a fixed production profile: `NODE_ENV=production`, port `4000` inside the container, `LOG_LEVEL=info`, `APP_ORIGIN`, `FRONTEND_ORIGIN`, and the sole `TRUSTED_ORIGINS` entry `https://zen.sath-holdings.com`, and `COOKIE_SECURE=true`. It keeps the host binding at `127.0.0.1:4310`, the internal `sathsec-zen-net`, and only the runtime app-password mount. The local Compose backend remains an explicit development setup (`http://localhost:5174`, insecure cookies on loopback); `.env.example` is for local tooling and contains placeholders only.

Run `npm run api:deploy` for a production-profile dry run and `npm run api:deploy -- --apply` to replace only the API. No migration is run. Before replacement, the script detects the current API's reviewed runtime profile and retains its image; failed health checks restore both that image and the prior profile. For a deliberate rollback, first dry-run `npm run api:deploy -- --image <retained-image-tag> --profile <prior-profile>`, then add `--apply` only after reviewing the plan. Do not revert the database as part of an API rollback.

The browser uses relative `/api/v1/...` paths, so production assets contain no localhost API URL. The existing Caddy `zen.sath-holdings.com` block routes `/api` and `/api/*` to `127.0.0.1:4310` without stripping the prefix and serves `frontend/dist` with SPA fallback. It sets `Cache-Control: no-store` on API responses. Certificate/key paths are `/etc/caddy/certs/sath-holdings.com.pem` and `.key`; certificate coverage and full config validation require an operator who can read the root-owned certificate files. Service and Cloudflare changes remain owner-operated; the project lifecycle scripts do not change them.

Caddy terminates HTTPS and proxies to the loopback API; rootless Podman publishes only that loopback address. Express proxy trust remains disabled, and no `X-Forwarded-For` value is trusted. Clients sharing the local/Vite/Caddy peer path may share one IP bucket for IP-based login limits. Before relying on distinct client IPs, make the backend reachable only from a precisely identified proxy peer, configure Caddy to sanitize forwarded headers, then set Express trust to that exact peer/network and test it. Do not set `trust proxy=true`. Cookies remain `Secure`, `HttpOnly` for session, host-only, `SameSite=Lax` for session and `SameSite=Strict` for CSRF; exact Origin and CSRF validation remain enabled.

On 2026-11-26, the API was switched to the production profile without a source image rebuild or database migration. The retained prior image is `localhost/sathsec-zen-backend:rollback-20261126T171318576662768`; its prior profile was `development`. The live Caddy route table includes `zen.sath-holdings.com`. The listener presents the Cloudflare Origin CA wildcard certificate for `*.sath-holdings.com`, which covers the Zen hostname and is intended for Cloudflare-to-origin TLS. The owner reports the domain works without observed browser errors; individual browser scenarios are not inferred.

On 2026-12-10, the M5 frontend was built into an isolated staging directory and activated by copying all new content-hashed assets into `frontend/dist/assets` before atomically replacing `index.html`. Existing assets were retained for already-open browser sessions. Same-name assets were checked for identical content; no conflicting asset was overwritten. Caddy was neither changed nor reloaded. The new origin index SHA-256 is `333f1087133821dd49144fe5467fc66fd127fc078297e0bcd54d24898ccaa5ba`; the M4 index is preserved at `backups/frontend-releases/m4-20261210T054831Z` with verified SHA-256 manifest `backups/frontend-releases/m4-20261210T054831Z.sha256`. The full copy matched the M4 live tree before activation. These backup paths are ignored by Git.

HTTPS `/`, `/login`, `/dashboard`, `/tasks`, and `/timetable` returned 200. All 23 candidate assets were fetched from the public origin and the local Caddy origin; content types and SHA-256 checks matched staged files, including the timetable lazy chunk. SPA HTML was not accepted as a JavaScript asset. The API liveness/readiness endpoints returned 200; unauthenticated auth, task, category and timetable endpoints returned 401 with `Cache-Control: no-store`; an untrusted Origin returned 403. The corrected read-only migration status found four applied migrations and no pending migrations. API/DB containers, images, network, volume, systemd services and unrelated containers were unchanged. No production sessions or application rows were created or inspected.

The public edge may inject Cloudflare challenge markup into HTML; the direct Caddy origin index checksum is the release checksum. On 2026-12-12 the owner reported M5.6 browser acceptance PASS. This is owner-reported acceptance; no individual browser scenario is claimed here. To roll back the frontend only, restore the saved M4 `index.html` atomically and retain the M5 content-hashed assets; do not touch the healthy M5 API or database. Keep both release trees until an explicitly reviewed retention action.

### M5 owner acceptance (2026-12-12)

The owner reported that the M5.6 authenticated browser check passed. The report did not enumerate scenarios, devices or viewports, so this record does not claim per-scenario verification. The archived-row management-control issue remains a known UI follow-up: historical timetable data can include an archived activity and the shared Activities manager still renders edit/enable/delete controls for it. API writes are rejected for archived routines, but the historical UI should render these entries read-only. Host reboot and automatic recovery from database failure remain unverified.

### M6.4 Water production release (2026-12-13)

The approved fifth migration, `20261213100000_water_local_date_goal_revision`, was applied to `sathsec_zen` from immutable migrator image `0c206a7eba3945d75fd9bbab51310723023c7eab9243378f9dbe2412cd47b89a`. Migration SQL SHA-256: `a34ae355b8f96157c27268a3fe5d016054ccffccd434005203ac0b15c843372b`. It completed in 2.276 seconds; post-check reported five successful migrations, zero unresolved migrations, the expected nullable DATE column, revision default/check, daily-entry index, and retained goal uniqueness. No Water rows were read or backfilled.

Before migration, backup `backups/sathsec-zen-20261213T132050Z.dump` was created with mode 0600; SHA-256 is `697e3c0b7e6479c0b0a726b9503fde0b1cfda134f8f24e71886372e7cbcde6e4`. `pg_restore --list` and checksum verification passed; this verifies archive readability/listing, not a restore. The M5 frontend is preserved at `backups/frontend-releases/m5-20261213T133000Z` with a verified `SHA256SUMS` manifest.

The deployed API image is `b655bd9f57037a574a1e56941c3ba4f149e8ec822b630f7437a2a7c5f51bbe9f` (container `92f913cd2e2531d2e3f40d447c56ceee7cd8351a9360f6d1c65cd584ca67dda2`). M5 rollback image tags retained are `localhost/sathsec-zen-backend:rollback-20261213T132517626769861` and `localhost/sathsec-zen-backend:rollback-20261213T132807925390009`. One initial API deployment attempt rolled back because Podman's health status remained `starting` while its user-systemd health timer was unavailable; the configured read-only healthcheck was then invoked explicitly and the retry passed. The current API and database services are active/enabled with zero service restarts. PostgreSQL container/image, private network, volume, and API loopback-only binding are unchanged.

The M6 frontend index SHA-256 is `a9e1b320533ce11d158ad3d79edc9fb37bfe8ff921821bf26385cd07e9461946`. It was activated by copying only missing content-hashed assets and atomically replacing `index.html`; existing assets remain available and Caddy was not reloaded. HTTPS `/`, `/login`, `/dashboard`, `/tasks`, `/timetable`, `/water`, `/sleep`, and `/settings` returned 200. Public HTTPS returned the main JS bundle and Water JS/CSS bundle with expected content types and matching candidate checksums; the rest of the staged candidate assets passed their local manifest checks. The owner reported authenticated browser acceptance PASS on 2026-12-13 and confirmed all browser tests passed. Individual scenarios were not enumerated, so none are claimed here.

Database-free regression counts remain 69 backend, 63 frontend, and 37 operations tests. TypeScript, lint, Prisma validation, shell/Node syntax, systemd unit verification, isolated API/frontend builds, and full/production dependency audits passed; both audits reported zero advisories. A fresh isolated PostgreSQL 16 upgrade/fresh-chain verification and migration fault-injection rollback check passed before production migration. M5 API compatibility was checked through health checks only, not complete route-level compatibility. Actual backup restoration, host reboot recovery, and database failure recovery remain unverified. The rootless Podman health-check timer warning remains an operational limitation; the first deployment attempt rolled back while Podman health remained `starting`, then the explicit read-only healthcheck allowed the successful retry. No infrastructure configuration was changed.

Login access from another workstation uses an SSH local forward: `ssh -N -L 5174:127.0.0.1:5174 <server-user>@<server-host>`, then open `http://localhost:5174/login`. The Vite proxy reaches the API on the server. Do not expose either port publicly.

## M2.1 verification results

The isolated database-backed authentication suite passed 15/15 tests and its temporary PostgreSQL container/network/volume/credentials were removed after confirming test data counts were zero. Backend and frontend unit tests passed (21 and 2); TypeScript, lint, both production builds and Prisma validation passed. Full and production dependency audits found zero vulnerabilities. Details and coverage limits are in [AUTH-INTEGRATION-TEST-PLAN.md](operations/AUTH-INTEGRATION-TEST-PLAN.md). Manual browser interactions remain pending owner review.

## Remaining production choices

Deployment hostname/TLS ownership, Caddy site snippet, backup retention/encryption/off-host destination, Quadlet vs explicit Podman service management, and production frontend packaging remain for M10 and explicit review. Current Caddy configuration has not been read or changed. See [AUTH-DATA-RETENTION.md](operations/AUTH-DATA-RETENTION.md) for the proposed manual retention procedure; A01/A02 did not execute retention SQL, and historical execution status remains unverified.
