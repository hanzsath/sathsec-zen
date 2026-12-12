# Operations command reference

Run project commands from `/var/www/sathsec/sathsec-zen` under the rootless Podman user that owns the SatHSec-Zen containers. These commands never manage other projects.

| Command | Responsibility |
|---|---|
| `npm run infra:status` | Read-only status and IDs for the SatHSec-Zen DB/API/network/volume. |
| `npm run db:status` or `npm run db:health` | Verify the existing PostgreSQL container, private network and volume attachment are healthy. |
| `npm run db:start` | Start the existing DB container if stopped; fail if container/network/volume is missing. Never creates or recreates it. |
| `npm run db:backup` | Create and validate a mode-0600 custom-format backup and checksum. |
| `npm run db:migrate:status` | Read-only status. Verifies a local migrator's complete migration checksums match source before a temporary private-network runner checks the exact Zen database; stale/incomplete inventories fail closed. Never applies migrations. |
| `npm run db:migrate -- --approved` | Apply reviewed pending migrations. Requires the explicit `--approved` argument; not part of normal startup/deploy. |
| `npm run api:build` | Build/update the local runtime image tag only. The running API container is unchanged. |
| `npm run api:start` | Start the existing API container after checking DB health and its port, network and app-secret mount. |
| `npm run api:stop` | Stop only `sathsec-zen-api`. PostgreSQL remains running. |
| `npm run api:restart` | Restart only the existing API container and compare DB/network/volume identities before and after. |
| `npm run api:deploy` | Read-only deployment preview by default. Selects the local `:dev` runtime image and verifies preconditions. |
| `npm run api:deploy -- --image localhost/sathsec-zen-backend:rollback-TIMESTAMP` | Preview a specific local rollback image. |
| `npm run api:deploy -- --apply [--image IMAGE]` | Replace only the API, retaining its previous image. Requires separate approval; verifies health and DB/network/volume identities and rolls back the API image on health failure. Never migrates/restores DB. |
| `npm run frontend:dev` | Start only Vite on `127.0.0.1:5174`; it never starts or recreates API/DB. Stop with Ctrl-C. |
| `npm run dev` | Start existing DB, start existing API, then foreground Vite; no migration or image replacement. |
| `npm run dev:stop` | Stop only API. Stop foreground Vite with Ctrl-C; DB remains running. |
| `npm run auth:bootstrap` / `npm run auth:recover` | Run the compiled auth CLI in an auto-removed, interactive Podman one-shot on the private network, with only the runtime app credential mounted. Passwords are hidden; no service is restarted. |
| `npm run auth:check` | Verify auth CLI preflight and launch the packaged CLI's non-mutating usage path; checks service health, image/network/volume identities, credential readability and reports whether a TTY is attached. |
| `npm run auth:admin:help` | Show the supported interactive owner administration commands without inspecting or starting containers. |
| `npm run auth:integration:test` | Print a dry-run. With explicit approval, `-- --approved` creates only the isolated auth test resources and runs the DB-backed suite; remove those resources only by exact test names and labels after review. |

## API replacement and rollback

1. Review code, migration status and built image; run `npm run api:build` to build without replacing the service.
2. Run `npm run api:deploy` to inspect the proposed image and current identities. It is read-only unless `--apply` is supplied.
3. Obtain approval before `npm run api:deploy -- --apply`.
4. The script tags the currently running image with a unique rollback tag, verifies PostgreSQL ID plus network ID and named volume identity, stops/removes/recreates only the API, and checks liveness/readiness.
5. If the new API fails health checks, it recreates only the previous API image. If database/network/volume identities change unexpectedly, it stops the API and reports the issue; do not restore the database automatically.
6. The M1 image can be previewed with `--image localhost/sathsec-zen-backend:m1-rollback`. It does not reverse M2 migration and should not be used once M2 owner/session records exist without a compatibility review.

Podman Compose 1.0.6 must not be used for API force-recreation: its project-wide hash mismatch triggers a down/up over the selected service and dependencies, including PostgreSQL. Routine start/stop/deploy scripts use explicit Podman commands instead.

Do not invoke owner commands with `podman-compose run auth-admin bootstrap` or `recover`: Compose overrides the configured command, causing the entrypoint to look for `bootstrap`/`recover` as an executable. Use the npm wrappers above. They dispatch `node dist/cli/admin.js <action>` explicitly and require a TTY.

The API-only deployment script completed successfully in M2.1; it retained the prior API image and verified the DB container, network and volume identities were unchanged. The isolated authentication suite passed 15/15 tests and its temporary resources were removed. See [AUTH-INTEGRATION-TEST-PLAN.md](AUTH-INTEGRATION-TEST-PLAN.md) for coverage and limitations.

## Rootless systemd supervision

The host `podman-restart.service` filters for containers using restart policy `always`; Zen uses `unless-stopped`. The Zen user units are installed, enabled and active, supervising the existing named containers without recreation. Lifecycle npm commands detect and coordinate with them; otherwise they use direct Podman behavior. Installation, activation and rollback history is in [STARTUP-SUPERVISION.md](STARTUP-SUPERVISION.md). Container restart policies were not changed. Host reboot recovery and recovery after database failure remain unverified.
