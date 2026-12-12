# Rootless container startup supervision

## Finding and choice

The host's `podman-restart.service` selects containers whose restart policy is
`always`. SatHSec-Zen's existing PostgreSQL and API containers use
`unless-stopped`, so that service does not select them. Rootless user lingering
is already enabled. The approved Zen user units are installed and enabled. A historical
clean shutdown was observed; available evidence did not establish its actor or
cause. The host boot happened later, so a reboot is not a confirmed cause.

Three approaches were reviewed:

1. Changing container restart policies is small, but leaves startup dependent
   on the host's restart service and conflicts with the explicit Zen lifecycle
   scripts. It is not selected.
2. User systemd services can supervise the existing stable container names
   with `podman start --attach` or `podman attach`. This adopts containers
   without creating them and fits the existing API deployment path. Selected.
3. Quadlet is installed and available, but Quadlet generates container units
   from declarative container definitions. It does not safely adopt these
   existing containers in place; using it here could imply recreation. Not
   selected.

The prepared units keep systemd attached to the actual Podman foreground
operation, so systemd observes its exit. Both have a three-start limit per
five-minute window and a ten-second retry delay. A deliberate stop suppresses
the unit's own restart behavior. The DB supervisor checks PostgreSQL health
while attached; a persistent unhealthy state stops the existing container so
systemd can restart it within that bounded window. DB readiness also has a
90-second timeout. The API unit is bound to and ordered after the DB unit,
then independently waits up to 90 seconds for DB health before attaching to
the existing API container. No initialization, migration, image pull/build,
migration credential mount or new port publication occurs.

The DB and API units have separate default-target enablement and no continuous
`Upholds=` relationship. This matters during API deployment: explicitly
stopping the API unit must not cause the database unit to start it again while
the container is being replaced. The API unit's `BindsTo`/`After` relationship
pulls in and orders the DB when the API is started. `PartOf` propagates an
explicit DB restart to the API. After each DB start, `ExecStartPost` waits for
the healthy status and queues an API start with `systemctl --no-block`. The API
unit's `After=` ordering prevents it from starting until the DB start job
finishes; its own readiness loop is a second bounded check. This also handles
systemd restarting the DB after its attached Podman process exits. An unhealthy
DB container is stopped by the DB supervisor, then restarted through the same
existing-container path.

There is no `Upholds=` relationship. The supported `npm run api:stop` path
writes a mode-0600 inhibition marker under the user's runtime directory before
stopping the API unit. DB recovery checks that marker before queuing an API
start, and `ExecCondition` checks it again when the API start job runs. Thus a
DB restart cannot undo an intentional API stop or race the approved API image
replacement. `api:start` and `api:restart` clear the marker. The deployment
script holds the inhibition through candidate verification and rollback, then
clears it immediately before attaching the selected image to systemd. If a
deployment aborts before recovery, the marker remains and the API stays
stopped for review.

An existing inhibition marker makes an applied deployment fail closed before
it tags an image or stops/removes the API container. This preserves an
intentional maintenance stop. To resolve a stale marker, first inspect the
service/container health and decide whether the API should run. If service
recovery is intended, run `npm run api:start`; that supported command removes
the marker and starts the existing API only after PostgreSQL readiness checks.
If the API should remain stopped, leave the marker in place. Do not remove it
manually or run a deployment to clear it.

Use the project lifecycle command for deliberate API stops; an out-of-band
`systemctl stop sathsec-zen-api.service` does not write the marker. If DB later
restarts, it can start the API again. Unexpected DB failure is rate-limited;
inspect the user journal and service state after three starts in five minutes.
The rate limit prevents a tight restart loop but is not a permanent circuit
breaker: a persistent fault can be retried in a later window. No external
watchdog or competing supervisor is installed.

The existing Podman `unless-stopped` policies are checked and left unchanged.
The host `podman-restart.service` does not supervise these containers under
its current policy filter. When the Zen units are installed, systemd user
services are the active supervisors; do not add another restart supervisor.

## Prepared unit files

- `infra/systemd/sathsec-zen-db.service`
- `infra/systemd/sathsec-zen-api.service`

They call the project scripts by fixed path and validate stable container
names, expected image/network/volume/port/credential configuration and the
production API profile. The supervisor attaches to a running container or
starts an existing stopped container; a missing container is an error, never a
request to create one. `ExecStop` uses `podman stop` with a 20-second grace
period. The DB `ExecStartPost` performs bounded readiness/recovery; the API
`ExecCondition` enforces explicit-stop/deployment inhibition. Both templates
are installed in the user's systemd directory, enabled, and active. Initial
adoption reused the existing DB and API container IDs; no container was
created or recreated. Database-free mocks verify scripts, while the controlled
API lifecycle checks below provide limited real systemd/Podman verification.

## Existing command compatibility

`npm run db:start` and `npm run api:start` use `systemctl --user start` only
when the corresponding unit is active or enabled. Otherwise they retain the
existing direct Podman behavior. API stop/restart and deploy similarly use the
user unit only when systemd manages it. The API deploy script stops the API
unit before removing the container, creates the candidate by the existing
explicit Podman method, verifies it, then starts the unit to attach to it.
Database start remains a DB-only action. Routine deploy does not start/stop
PostgreSQL and does not apply migrations. Rollback uses the retained image and
the same supervisor coordination.

## Installation procedure (completed 2026-12-10; repeat only after review)

The following sequence was run as the project owner without `sudo`. The DB
unit was enabled and started first. After it reported healthy, the API unit
was enabled and started. This kept initial adoption ordered and avoided a
database restart:

```bash
cd /var/www/sathsec/sathsec-zen
unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
install -d -m 0755 "$unit_dir"
install -m 0644 infra/systemd/sathsec-zen-db.service "$unit_dir/sathsec-zen-db.service"
install -m 0644 infra/systemd/sathsec-zen-api.service "$unit_dir/sathsec-zen-api.service"
systemctl --user daemon-reload
systemd-analyze --user verify \
  "$unit_dir/sathsec-zen-db.service" \
  "$unit_dir/sathsec-zen-api.service"
systemctl --user enable sathsec-zen-db.service
systemctl --user start sathsec-zen-db.service
systemctl --user enable --now sathsec-zen-api.service
systemctl --user --no-pager --full status sathsec-zen-db.service sathsec-zen-api.service
podman ps --filter name='sathsec-zen-' --format '{{.Names}} {{.ID}} {{.Status}}'
```

If `XDG_CONFIG_HOME` is unset, use `"$HOME/.config/systemd/user"` for the
installation directory. Both services are enabled at the user's default
target; ordering and the API's bounded DB readiness check protect startup
sequencing. Rootless user lingering is enabled. Review logs with:

```bash
journalctl --user -u sathsec-zen-db.service -u sathsec-zen-api.service --since today --no-pager
```

## Disable and rollback commands (prepared; do not run without approval)

This returns lifecycle control to the existing direct Podman scripts and does
not alter restart policies, images, networks, volumes, or databases:

```bash
unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
systemctl --user disable --now sathsec-zen-api.service sathsec-zen-db.service
rm -f "$unit_dir/sathsec-zen-api.service" "$unit_dir/sathsec-zen-db.service"
systemctl --user daemon-reload
systemctl --user reset-failed sathsec-zen-api.service sathsec-zen-db.service
npm run db:start
npm run api:start
```

Use the same `$HOME/.config/systemd/user` fallback if `XDG_CONFIG_HOME` is
unset. The two `npm run` commands are recovery actions, not part of unit
removal. Review container identities before any such operation.

## Controlled reboot verification plan (not executed)

Before a production reboot, first perform a separately approved controlled
systemd integration check using unique temporary user-unit names and mocked
Podman commands. Exercise DB attached-process exit, unhealthy health status,
DB restart, readiness-gated API recovery, API inhibition during a queued start,
API deployment/rollback inhibition, start-limit exhaustion and graceful
stops. Remove only those exact temporary units and files afterward.

The actual Podman/DB recovery path requires an isolated disposable rootless
PostgreSQL container/network/volume and independent credentials in a later
approved integration step; never point this verification at the production
container or volume.

After those checks and separate reboot approval, schedule a maintenance window
and record container/image/network/volume identities and service health. Then
reboot through the owner's normal host procedure. Verify lingering,
`systemctl --user` unit state, DB health before API readiness, unchanged
container/image/network/volume identities, loopback-only API binding, no DB
published port, HTTPS availability, and unrelated application health. Do not
run migrations or create application records. If startup fails, inspect the
user journal and use the disable/rollback procedure; do not recreate containers
or alter data as an automatic response.

## Limitations

The unit files hard-code the project root and reviewed production profile by
design. A future API runtime profile or container configuration change needs a
corresponding reviewed unit/supervisor update. Reboot behavior and database
failure recovery have not been tested. `systemd-analyze verify` checks syntax
only; mocked tests do not prove DB recovery. The graceful API-only stop test
did demonstrate API recovery under the active systemd unit without changing
the container identity. The API stop/start test also produced a Podman warning
that it could not connect to the user systemd private socket while removing a
health-check timer; API recovery succeeded, but this warning merits observation
in the next controlled verification.

## Activation and lifecycle verification (2026-12-10)

Systemd 255 and rootless Podman 4.9.3 were verified; lingering was enabled and
the user manager was accessible. Before installation, neither Zen unit nor its
unit file existed. The API inhibition marker was absent. Both containers used
Podman's `unless-stopped` policy. The host `podman-restart.service` is active
but starts only containers filtered to restart policy `always`; it therefore
does not compete for these Zen containers.

The installed units are enabled and active. PostgreSQL was adopted with
`podman attach`; the API was adopted with `podman attach` initially and later
restarted with `podman start --attach` after the controlled stop. Current
identities remain DB `a1fa597d…` / image `de3a4eab…`, API `cf9ba891…` / image
`b4a4c77e…`, network `6ae50c8f…`, and volume `sathsec-zen-pgdata`. DB systemd
restart count is zero. API systemd restart count is one, corresponding to the
intentional graceful container stop used to verify automatic API recovery.
Container restart policies remain unchanged.

`npm run api:stop` created the private mode-0600 inhibition marker and stopped
only the API. It remained exited for a 12-second observation while PostgreSQL
stayed healthy. `npm run api:start` cleared the marker and restored API health.
A separate graceful `podman stop --time 10 sathsec-zen-api` caused the attached
process to exit; systemd restarted the same container and readiness returned.
No DB failure was induced, and automatic DB recovery remains unverified.

The first `npm run db:migrate:status` used the stale `migrator:dev` image, which
contains only three migrations; its “up to date” result was not accepted as a
four-migration verification. A read-only `prisma migrate status` invocation
using the existing immutable `archive-prod-candidate` migrator image reported
four migrations found and the database schema up to date. No migration was
applied. The normal status wrapper should be updated separately to select a
migrator image built from the current migration chain before future checks.

The normal migration-status wrapper was corrected to reject stale images and verify the selected local migrator inventory against source checksums before invoking read-only Prisma status. It rejected the three-migration `migrator:dev` image and selected the exact four-migration local candidate; status reported four migrations found and no pending migrations. No migration was run.

The M5 frontend was activated on 2026-12-10 without changing services. Its origin index SHA-256 is `333f1087133821dd49144fe5467fc66fd127fc078297e0bcd54d24898ccaa5ba`. The M4 rollback copy is `backups/frontend-releases/m4-20261210T054831Z` with a verified manifest. Caddy was not reloaded; static route and asset checks passed. The owner reported M5.6 browser acceptance PASS on 2026-12-12; individual scenarios were not specified. The deployment and asset verification details are in [DEPLOYMENT.md](../DEPLOYMENT.md#https-production-and-m5-frontend-release-2026-12-10).

The non-mutating auth preflight passed. Liveness, readiness and production HTTPS
returned 200; unauthenticated auth, task, category and timetable routes returned
401; an untrusted Origin was rejected with 403; protected API responses had
`Cache-Control: no-store`. The production frontend index SHA-256 remained
`977dc6b538cb988a49c49b23f0287a34f403602c7339e9c223e9dde70929158a`.
Unrelated container identities and states were unchanged. User journal entries
could not be read with the current account's journal permissions; service
status and sanitized command output were used instead.

## Test isolation and date-dependent tests

The normal backend unit-test command sets `NODE_ENV=test`, local-only Origin
values, `COOKIE_SECURE=false`, and unreachable dummy database URLs before
Vitest loads application modules. `vitest.unit.setup.ts` repeats these values
before dotenv-backed configuration is imported, so values from the production
`backend/.env` cannot replace them. The environment regression test asserts the
effective Origins and dummy database host/user. Unit tests use repository
mocks and do not connect to a database. Database-backed integration tests use
separate opt-in configurations and explicit isolated-environment identity
checks; do not run them with production credentials.

Task-route date assertions freeze the clock at `2026-11-27 00:00` in
`Asia/Colombo` (`2026-11-26T18:30:00Z`) and restore real timers after each test.
Boundary tests cover local midnight and UTC offsets. This keeps the overdue,
today and upcoming assertions stable as calendar time advances without
changing production date logic.

The final database-free regression run passed 59 backend tests, 48 frontend
tests, and 33 operations tests. The 33 operations tests include the 20
supervisor tests; do not count those twice. One supervisor test was added for
the maintenance-marker deployment guard during activation review. These are
unit/mocked results, not evidence of DB-failure recovery or reboot behavior.

## M5.6 owner acceptance and open checks (2026-12-12)

The owner reported M5 browser acceptance PASS. No individual screens, actions,
devices or viewport widths were listed; this document makes no per-scenario
claim. Startup supervision remains enabled for the existing containers. A
controlled API-only recovery was observed, but host reboot startup and
automatic recovery after a PostgreSQL failure have not been verified and
remain open. See `DEPLOYMENT.md` for the M5 release record.
