# Deployment and operations

## Status and selected ports

M2.1 is deployed locally. The M1 checkpoint is `0823073`; the M2 authentication checkpoint is `6bc2a705a6d43402853779152124aa94920192f4`. PostgreSQL 16 is healthy on the private network with its persistent volume attached. API image `db0f3e791957a23e059707fd1aed71a1a59738220b68333fc236ccfffe594647` is healthy on `127.0.0.1:4310`; Vite is loopback-only on `127.0.0.1:5174`. PostgreSQL has no published host port. Three migrations are applied and the main database still has zero account/session/login-attempt/security-event records. Recheck ports and resource identities before future lifecycle changes.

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

## Prisma workflow

Schema: `backend/prisma/schema.prisma`; root Prisma 7 config: `prisma.config.ts`; migration files are append-only in `backend/prisma/migrations/`. `npm run db:validate` and `npm run db:generate` work offline with a non-secret build-only URL. Migration commands are containerized:

- `npm run db:migrate:status` reports applied/pending status using the one-shot service;
- `npm run db:migrate -- --approved` applies pending migrations only after explicit review/approval.

Migration commands require the existing named DB to exist and be healthy. Routine API deployment never migrates. Never use `migrate reset` or `db push` against the application database.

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

### Early HTTPS domain activation

The API-only deployment helper now creates the API with a fixed production profile: `NODE_ENV=production`, port `4000` inside the container, `LOG_LEVEL=info`, `APP_ORIGIN`, `FRONTEND_ORIGIN`, and the sole `TRUSTED_ORIGINS` entry `https://zen.sath-holdings.com`, and `COOKIE_SECURE=true`. It keeps the host binding at `127.0.0.1:4310`, the internal `sathsec-zen-net`, and only the runtime app-password mount. The local Compose backend remains an explicit development setup (`http://localhost:5174`, insecure cookies on loopback); `.env.example` is for local tooling and contains placeholders only.

Run `npm run api:deploy` for a production-profile dry run and `npm run api:deploy -- --apply` to replace only the API. No migration is run. Before replacement, the script detects the current API's reviewed runtime profile and retains its image; failed health checks restore both that image and the prior profile. For a deliberate rollback, first dry-run `npm run api:deploy -- --image <retained-image-tag> --profile <prior-profile>`, then add `--apply` only after reviewing the plan. Do not revert the database as part of an API rollback.

The browser uses relative `/api/v1/...` paths, so production assets contain no localhost API URL. The existing Caddy `zen.sath-holdings.com` block routes `/api` and `/api/*` to `127.0.0.1:4310` without stripping the prefix and serves `frontend/dist` with SPA fallback. It sets `Cache-Control: no-store` on API responses. Certificate/key paths are `/etc/caddy/certs/sath-holdings.com.pem` and `.key`; certificate coverage and full config validation require an operator who can read the root-owned certificate files. Service and Cloudflare changes remain owner-operated; the project lifecycle scripts do not change them.

Caddy terminates HTTPS and proxies to the loopback API; rootless Podman publishes only that loopback address. Express proxy trust remains disabled, and no `X-Forwarded-For` value is trusted. Clients sharing the local/Vite/Caddy peer path may share one IP bucket for IP-based login limits. Before relying on distinct client IPs, make the backend reachable only from a precisely identified proxy peer, configure Caddy to sanitize forwarded headers, then set Express trust to that exact peer/network and test it. Do not set `trust proxy=true`. Cookies remain `Secure`, `HttpOnly` for session, host-only, `SameSite=Lax` for session and `SameSite=Strict` for CSRF; exact Origin and CSRF validation remain enabled.

On 2026-11-26, the API was switched to the production profile without a source image rebuild or database migration. The retained prior image is `localhost/sathsec-zen-backend:rollback-20261126T171318576662768`; its prior profile was `development`. After owner activation, the live Caddy route table includes `zen.sath-holdings.com`. Local loopback requests through Caddy returned the production SPA deep link and API health successfully, with `Cache-Control: no-store`; unauthenticated `/auth/me` and `/tasks` returned 401. The active listener presented the Cloudflare Origin CA wildcard certificate for `*.sath-holdings.com`, which covers the Zen hostname; this certificate is intended for Cloudflare-to-origin TLS and requires Cloudflare proxying with Full (strict) origin TLS for normal browser trust. The owner reports the domain works without observed browser errors; individual browser scenarios are not inferred.

Login access from another workstation uses an SSH local forward: `ssh -N -L 5174:127.0.0.1:5174 <server-user>@<server-host>`, then open `http://localhost:5174/login`. The Vite proxy reaches the API on the server. Do not expose either port publicly.

## M2.1 verification results

The isolated database-backed authentication suite passed 15/15 tests and its temporary PostgreSQL container/network/volume/credentials were removed after confirming test data counts were zero. Backend and frontend unit tests passed (21 and 2); TypeScript, lint, both production builds and Prisma validation passed. Full and production dependency audits found zero vulnerabilities. Details and coverage limits are in [AUTH-INTEGRATION-TEST-PLAN.md](operations/AUTH-INTEGRATION-TEST-PLAN.md). Manual browser interactions remain pending owner review.

## Remaining production choices

Deployment hostname/TLS ownership, Caddy site snippet, backup retention/encryption/off-host destination, Quadlet vs explicit Podman service management, and production frontend packaging remain for M10 and explicit review. Current Caddy configuration has not been read or changed. See [AUTH-DATA-RETENTION.md](operations/AUTH-DATA-RETENTION.md) for the proposed manual retention procedure; no cleanup was run.
