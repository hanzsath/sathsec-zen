# Deployment and operations

## Status and selected ports

M1 has prepared configuration only. No container, network, volume, secret file or migration has been created/applied. Preflight was read-only. Local UI port `127.0.0.1:5174` and API port `127.0.0.1:4310` were free at check time. Existing listeners on 5173 and 4000 were left untouched. PostgreSQL does not publish any host port. Recheck the two loopback ports and all resource names immediately before provisioning.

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

The original `npm run dev` sequence generates/validates secrets, starts DB, runs the migrator, force-recreates API, then runs Vite. Do not use that all-in-one sequence on the current Podman Compose 1.0.6 setup until its API-only recreation behavior is corrected: a reviewed `up --no-deps --force-recreate backend` unexpectedly recreated the DB container too. For current frontend work, run `npm run dev:frontend` separately. The DB initialization script runs only on an empty named volume; never reuse another project's volume. Migration deploy applies only pending checked-in migrations.

`npm run dev:stop` stops API and DB containers but keeps `sathsec-zen-pgdata`. Container restart policy is `unless-stopped`. To resume, rerun `npm run dev`; database readiness is checked before migration. Do not use `podman volume rm` for routine shutdown or upgrade. No Caddy, firewall, NetBird, Cloudflare, or public exposure changes are part of this configuration.

## Prisma workflow

Schema: `backend/prisma/schema.prisma`; root Prisma 7 config: `prisma.config.ts`; migration files are append-only in `backend/prisma/migrations/`. `npm run db:validate` and `npm run db:generate` work offline with a non-secret build-only URL. Migration commands are containerized:

- `npm run db:migrate:deploy` runs `prisma migrate deploy` in the one-shot service;
- `npm run db:status` reports migration status through that service.

Those commands require the named DB to exist and be healthy, and must only run after provisioning approval. Never use `migrate reset` against the application database.

## Backup

`scripts/backup-db.sh` calls `pg_dump -Fc --no-owner` inside the DB container using its mounted bootstrap credential, writes a UTC-named archive beneath `backups/` (or `$BACKUP_DIR`) with mode 0600, and writes a SHA-256 sidecar. The backup directory is ignored by Git. Backups contain all private personal data; encrypt and store them in a protected location and set retention with the owner. Check `sha256sum -c` and `pg_restore --list` regularly.

## Restore verification

Never restore over the application database. `scripts/restore-verify.sh <archive.dump> <sathsec_zen_restore_verify_name>` requires `ZEN_RESTORE_CONTAINER` to identify a separately isolated PostgreSQL verification container carrying label `com.sathsec-zen.role=restore-verification`. It refuses other labels, names outside the verification prefix, and an existing target database; it does not drop databases or clean up verification data. Create that throwaway container/network independently with a separate credential and no application volume, then restore, run integrity/read checks and inspect results. Cleanup should only target the explicitly identified verification container/volume after review. No restore was run during M1.

## Resource and recovery notes

Named volume `sathsec-zen-pgdata` is the durable database state. Recreating the DB container with the same volume preserves it; re-running first-init role SQL does not rotate existing passwords. To rotate credentials, use an explicit SQL/secret rotation procedure and update protected secret files together. If a secret file is lost, do not delete the volume; recovery requires authenticated DB administration or a verified backup restore into a separate instance. Do not automatically prune images, volumes or networks.

## M2 authentication configuration and deployment

M2 adds `TRUSTED_ORIGINS`, `COOKIE_SECURE`, idle/absolute session seconds, account/IP failure window/limit/restriction seconds, and password hash concurrency settings. Development uses `TRUSTED_ORIGINS=http://localhost:5174` and `COOKIE_SECURE=false`; do not expose this HTTP setup beyond loopback. Production must explicitly set HTTPS trusted origins and `COOKIE_SECURE=true`; backend startup refuses insecure production cookie configuration. Express trusts no forwarded headers by default. Configure only the known reverse proxy address before relying on forwarded client IPs.

`npm run auth:bootstrap` and `npm run auth:recover` invoke one-shot `auth-admin` containers on `sathsec-zen-net`. They use only `sathsec_zen_app` and the app secret; the migration/bootstrap DB credentials are not mounted. The commands require the DB to be healthy and an interactive terminal. They are not run during container startup.

Migration `20261126120000_auth_session_controls` was applied with the one-shot migrator. The API runtime is deployed from `localhost/sathsec-zen-backend:dev`, publishing only `127.0.0.1:4310`; Vite is started independently using `npm run dev:frontend` on `127.0.0.1:5174`. PostgreSQL has no published port. No owner or auth test records were created. The prior M1 API image is retained as `localhost/sathsec-zen-backend:m1-rollback`.

Important operational note: during the approved M2 backend force-recreate, Podman Compose 1.0.6 unexpectedly stopped and recreated the DB container despite `--no-deps`. The same PostgreSQL 16 image, named `sathsec-zen-pgdata` volume, secrets, and private network were used; the new DB container became healthy and migration/data checks passed. To avoid repeating this, do not use this Compose force-recreate path for API-only replacement. Review the generated Podman commands and use a backend-only direct replacement/override procedure that does not stop/remove the DB. The API rollback must also use a DB-safe method. An M1 application image rollback leaves the additive M2 migration in place and does not imply database rollback. Never reverse/drop migration objects or restore the live DB backup absent separate explicit approval.

For a safe future migration/backup rollback, first stop and review application compatibility. If application-only rollback is sufficient, run the retained M1 image with the same app secret, network and loopback port while leaving PostgreSQL and its volume untouched. M1 does not understand M2 auth records, so do not use it after creating owner/session data without a compatibility review. Database restoration is a distinct destructive operation and requires separate approval; restore only to a separately approved isolated target for verification.

Login access from another workstation uses an SSH local forward: `ssh -N -L 5174:127.0.0.1:5174 <server-user>@<server-host>`, then open `http://localhost:5174/login`. The Vite proxy reaches the API on the server. Do not expose either port publicly.

## Remaining production choices

Deployment hostname/TLS ownership, Caddy site snippet, backup retention/encryption/off-host destination, Quadlet vs Compose service management, and production frontend packaging remain for M10 and explicit review. Current Caddy configuration has not been read or changed.
