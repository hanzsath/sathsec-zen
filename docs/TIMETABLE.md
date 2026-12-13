# Weekly timetable (M5)

## Scope and storage

M5 models a recurring weekly plan, not a generated calendar. It reuses `Routine` for stable identity/active state and effective-dated `RoutineVersion` rows for weekday, local wall-clock start/end, description, category and color. There is no migration. Existing `Category` records are shared with Tasks. Creating or changing a timetable activity never creates or changes a task.

API weekday numbers are ISO Monday=1 through Sunday=7; persistence maps Sunday to the existing database value 0. Week views start Monday and include seven local dates. `time` values are interpreted in the owner's configured IANA timezone, falling back to `Asia/Colombo`; they are not UTC instants. Summaries use wall-clock duration. Activities crossing midnight are rejected. Adjacent intervals are valid because overlap is tested as half-open `[start,end)` intervals.

Definitions begin on the current account-local date. Editing a definition on a later local date closes its prior version on the previous date and adds a new version effective today, retaining historical schedule definitions. Same-day schedule edits update the current effective version (M5 does not create occurrence snapshots). Disabled definitions are visible in the manager but omitted from agenda, summary and overlap checks; re-enabling performs a conflict check.

Lifecycle has three states: active (`archivedAt` null and `active=true`), disabled (`archivedAt` null and `active=false`), and archived (`archivedAt` set). Disabled rows remain in the manager and can be re-enabled after overlap validation. `DELETE /timetable/:id` archives instead of permanently deleting; archive retries return `204`. Archived rows disappear from ordinary management, current/future schedules, summaries, and overlap checks and cannot be changed or re-enabled through the ordinary API. Existing routine versions and relationships remain preserved. No restore or archive-management UI is included.

Archive boundary: the server stores an absolute UTC timestamp and evaluates its local calendar date in the owner's current configured timezone (fallback `Asia/Colombo`). This is **calendar-day** behavior, not an exact intra-day cutoff: an archive made partway through a day removes that routine for the entire archive-local day. Historical calendar dates before that date continue to resolve the applicable effective-dated routine version; historical occurrences and definitions carry `archived: true` and are read-only. The enabled flag is preserved when archiving, allowing historical schedules to retain the pre-archive enabled/disabled state. Because the account timezone is mutable, changing it can shift the local date corresponding to an old archive timestamp; M5.4B verified this with `Asia/Colombo` and `America/Los_Angeles`. Storing a timezone snapshot or exact cutoff would require a separate schema decision.

M5.4A adds the nullable `Routine.archivedAt` field mapped to `routines.archived_at`. The migration contains exactly one additive statement:

```sql
ALTER TABLE "routines"
  ADD COLUMN "archived_at" TIMESTAMPTZ(3);
```

M5.4B applied this migration to the approved isolated test databases. On 2026-11-26 the same reviewed migration was applied to production under the M5.5A approval; execution details are recorded below. Existing routine IDs, enabled flags, versions, category links, exceptions and occurrences were preserved in isolated compatibility testing; legacy `archived_at` values were `NULL` before migration. No index is proposed because existing owner/activity indexes serve manager and overlap access, while timetable schedule loading filters a bounded owner-scoped set in service code. Permanent deletion and archive restoration remain out of scope; a restore interface may be considered later.

Migration compatibility and rollback: PostgreSQL adds a nullable `TIMESTAMPTZ(3)` column without a default or row backfill; existing rows read as `NULL` (unarchived). `ALTER TABLE` takes an `ACCESS EXCLUSIVE` lock. Use a bounded lock wait and statement timeout and check for long-running transactions before the maintenance window. The currently deployed M4 API ran in an isolated container against the fully migrated test database; liveness/readiness both returned HTTP 200. This verifies basic runtime compatibility, not every M4 endpoint. After the archive-aware API writes archive timestamps, roll back application code only to the currently deployed M4 image if necessary; the prior M5 implementation does not understand archives and must not be used. Keep the additive column and archive data on application rollback. Do not drop the column or restore a backup automatically.

## API and behavior

See `API.md` for endpoint tables. All endpoints are authenticated and owner scoped; all mutations use existing Origin and CSRF enforcement. Schemas reject unknown keys, invalid UUIDs, duplicated/out-of-range weekdays, unsupported colors, invalid local times, blank/overlong titles, and end times not later than start times. Mutations require optimistic `expectedUpdatedAt` to reject stale writes. Responses are no-store; safe error messages distinguish schedule overlap and stale activity conflicts.

The weekly view supports category filtering, all 24 hours, current weekday/time marking and selection of activities. The daily agenda provides chronological activities and current/upcoming labels. Summary values are calculated from enabled definitions effective on each date. The page uses real API data and explicit loading/error/empty states; no sample records or dashboard aggregation were added.

## Concurrency and integrity

Every routine create/update/archive uses a database transaction and obtains `SELECT ... FROM accounts ... FOR UPDATE` for the authenticated owner before reading conflicting definitions. Since all API schedule writers acquire this same lock first, simultaneous overlapping creates/edits serialize; the later transaction observes the committed earlier write and receives `409 SCHEDULE_OVERLAP`. Updates and first-time archives compare `expectedUpdatedAt`; repeated archive requests are idempotent. Archived routines are excluded from conflict checks. A stale edit that races with archiving fails because the row is archived; an archive racing with an edit either archives the current expected version or returns a stale conflict. A selected category is row-locked `FOR SHARE` and checked as active and owner-scoped before use, coordinating with category deactivation. Existing foreign keys and schedule checks remain the final record-level constraints.

There is no database exclusion constraint capable of expressing overlap across weekday arrays and effective-dated versions. The guarantee applies to writes through this API; a direct SQL writer that bypasses the owner lock can create conflicts. M5.4 verified the API locking behavior with concurrent PostgreSQL-backed requests; direct SQL writers remain outside that guarantee. The lock order is owner row first, then category shared lock, then routine updates. Category deactivation locks only the category row and does not wait on the owner row, so the tested operations did not form a lock cycle; no deadlocks occurred.

## Local verification

Backend timetable tests use mocked Prisma and an explicit test environment; frontend tests use synthetic fixtures. Run from the repository root:

```sh
env NODE_ENV=test APP_ORIGIN=http://localhost:5174 FRONTEND_ORIGIN=http://localhost:5174 TRUSTED_ORIGINS=http://localhost:5174 COOKIE_SECURE=false LOGIN_REQUESTS_PER_MINUTE=100 DATABASE_URL=postgresql://test:test@127.0.0.1:55432/test DIRECT_URL=postgresql://test:test@127.0.0.1:55432/test npm run test -w backend
npm run test -w frontend
```

The M5.4 database-backed suite passed **20/20** before archive behavior was added. M5.4B reran the complete suite against the four-migration schema and passed **27/27** scenarios. Stage A applied the original three migrations, created synthetic active/disabled routines, three versions, a category relationship, an exception and a historical occurrence, then snapshotted IDs, values, constraints and indexes. Stage B applied the archive migration and verified the snapshot was unchanged and all pre-existing archive timestamps were null. Stage C applied all four migrations to a second fresh isolated database. An isolated instance of the deployed M4 API returned HTTP 200 for liveness and readiness against that fresh schema.

M5.4 found one API summary gap: the weekly scheduled duration existed, but the occurrence count for the selected week did not. Added `activitiesThisWeek` to the summary response. M5.4B verified archived/disabled distinction, idempotent archive, optimistic timestamps, historical reads, timezone boundaries, slot reuse and archive races against edit, enable, create and category deactivation using concurrent requests and actual PostgreSQL. No deadlocks or inconsistent final states occurred in the exercised cases. The lock order remains owner row, category shared lock when needed, then routine writes. Direct SQL writers bypassing the owner lock remain outside the overlap guarantee.

## Production migration runbook (prepared, not executed)

Production migration and deployment still require separate approval. The deployed M4 migrator image contains only the first three migrations, so its current status command cannot see the archive migration in source. Before a future approved run:

1. Record production API/DB/network/volume identities and confirm health. Build a candidate `migrator` image from reviewed source without replacing the API:

   ```sh
   podman build --target migrator -f backend/Dockerfile -t localhost/sathsec-zen-migrator:archive-candidate .
   ```

   Check status using that candidate and confirm only `20261127100000_routine_archiving` is pending.
2. Create a fresh custom-format backup with `npm run db:backup`. Verify the checksum using `sha256sum -c <backup>.sha256` and inspect the archive using `pg_restore --list <backup>`. Do not restore over production.
3. Read-only inspect `pg_stat_activity`; stop if long transactions or unexpected blockers exist. Before applying, set bounded role defaults through the approved administrative path and verify `pg_roles.rolconfig`:

   ```sql
   ALTER ROLE sathsec_zen_migrator SET lock_timeout = '5s';
   ALTER ROLE sathsec_zen_migrator SET statement_timeout = '60s';
   ```

   These role settings and the migration are future production operations and require approval. On timeout, stop, inspect status/blockers and retry only in a later approved window. Do not edit migration ledger rows or restore a backup automatically.
4. Apply only with the reviewed candidate migrator. The one-shot container runs on the private network, mounts only the migration credential and has no published port:

   ```sh
   podman run --rm --network sathsec-zen-net --requires=sathsec-zen-db --user 1000:70 \
     -e NODE_ENV=production -e ZEN_DB_ROLE=migrator -e DATABASE_NAME=sathsec_zen \
     -v "$PWD/infra/secrets/migrator-password:/run/secrets/migrator_password:ro,rprivate,rbind" \
     localhost/sathsec-zen-migrator:archive-candidate \
     npx prisma migrate deploy --schema backend/prisma/schema.prisma
   ```

   Immediately reset the role settings through the approved administrative path whether the command succeeds or fails:

   ```sql
   ALTER ROLE sathsec_zen_migrator RESET lock_timeout;
   ALTER ROLE sathsec_zen_migrator RESET statement_timeout;
   ```

   Then run `prisma migrate status` with that same image. Read-only verify `routines.archived_at` is nullable `TIMESTAMPTZ(3)` and the migration is recorded. Keep the M4 API running until migration verification completes.
5. Under separate API deployment approval, build/deploy the archive-aware M5 API using the API-only lifecycle helper. Verify liveness/readiness and production resource identities. On API failure, restore the retained M4 API image/profile only; leave the database column and data intact.
6. Build frontend output in an isolated directory. Frontend deployment is separate; preserve the live build until approved. Do not reload Caddy as part of this runbook.

Rollback is application-only to the currently deployed M4 image, with its production runtime profile. Keep the archive column and any archive data. Do not revert to the prior M5 image, drop the column, run `migrate reset`/`db push`, or restore a backup over the production database.

## Production migration execution — 2026-11-26

M5.5A applied only `20261127100000_routine_archiving`; the API and frontend remained on M4. The migration file SHA-256 and Prisma ledger checksum are both `b32e5fd3576289b34ed6c5f320b3770c2b607fb636e3cdb69fa7a8e891531818`. The production preflight found the intended `sathsec_zen` database, the original three migrations applied, no archive column, and no long-running transaction or lock waiter. The candidate migrator reported exactly this migration pending.

Before migration, a custom-format backup was created at `backups/sathsec-zen-20261126T194413Z.dump` (55,316 bytes, mode `0600`). SHA-256: `7efa8f6650dd076ce772696c7e04e86f97d413dcb99d5ea08f7c2afc5464f9a8`. The sidecar checksum passed verification and `pg_restore --list` succeeded. This verifies the archive format and checksum, not a restore. The documented `npm run db:backup` wrapper could not execute `scripts/backup-db.sh` because its executable bit is absent; the same reviewed backup script was run explicitly with Bash. No permissions were changed.

Candidate migrator image: `localhost/sathsec-zen-migrator:archive-prod-candidate`, image ID `1681b3ffd0ca65fa2c69903822ac4869f3aab3bb9abd8295f869630ba35b6337`. The actual Prisma CLI connection was checked with URL startup options and a non-mutating assertion: `lock_timeout=5s`, `statement_timeout=60s`. Those settings were connection-scoped; role configuration was unchanged. The one-shot runner used only the migration credential, the existing internal `sathsec-zen-net`, no published ports and no database volume mount. It applied the migration in approximately 21 ms (Prisma ledger: 19:46:08.899–19:46:08.920 UTC) and was automatically removed.

Afterward Prisma reported four migrations applied and no pending migrations. Metadata confirmed `routines.archived_at` is nullable `timestamp with time zone`, precision 3, with no default; migration ledger has four successful entries and none failed. Post-migration metadata reports 47 constraints and 49 indexes; the reviewed SQL contains no constraint or index changes. The app role remains a non-superuser with no CREATEDB/CREATEROLE, schema USAGE but no CREATE, and no access to `_prisma_migrations`; the migrator remains a non-superuser with migration metadata/schema privileges. No application rows were inspected or changed.

Before/after infrastructure identities matched: API `cdcb9d6419c7…`, image `608882a844ca…`; PostgreSQL `a1fa597d321f…`, image `de3a4eab8fdf…`; network `6ae50c8f5753…`; volume `sathsec-zen-pgdata`. The database remains healthy and has no published port. API liveness/readiness returned HTTP 200, unauthenticated `/auth/me` returned 401 with `Cache-Control: no-store`, and the HTTPS root returned 200. Frontend index checksum remained `977dc6b538cb988a49c49b23f0287a34f403602c7339e9c223e9dde70929158a`. Unrelated application containers were unchanged. The backup has not been restored or restore-tested.

The migration is additive and remains in place for the next stage. The archive-aware M5 API and frontend still require separate deployment approval. If API rollback is needed after a later deployment, use the current M4 API/frontend and retain this column; do not drop it or restore the backup automatically.

## Manual browser acceptance checklist

Use a private authenticated session after an approved API deployment. Development frontend is loopback-only at `127.0.0.1:5174`; production assets must not be overwritten by development builds.

- Check laptop and narrow mobile layouts; use the daily agenda on mobile.
- Switch weekly/daily, navigate dates, use Today and change weekday/category.
- Confirm the week begins Monday, all 24 hours are reachable, and the account timezone is shown.
- Create, edit, disable and re-enable an activity; confirm removal requires a dialog, hides the archived activity from normal management and preserves its history.
- Check required title, weekday selection, invalid/end-before-start time and overnight rejection.
- Confirm server-reported overlap feedback; adjacent schedules should remain permitted.
- Confirm category selection, empty/loading/error states and retry behavior.
- Keyboard through controls and dialogs; confirm visible focus, Escape behavior and no horizontal page overflow.
- Check the browser console for errors.

The M5 API and frontend are deployed. HTTP route and static asset checks passed, but these do not by themselves verify authenticated interactions. On 2026-12-12 the owner reported M5.6 authenticated browser acceptance PASS. The owner did not enumerate individual scenarios, so none are claimed as separately verified here.

Production M5 frontend release on 2026-12-10: the direct Caddy origin serves index SHA-256 `333f1087133821dd49144fe5467fc66fd127fc078297e0bcd54d24898ccaa5ba`. The verified M4 rollback copy is `backups/frontend-releases/m4-20261210T054831Z`, with manifest `backups/frontend-releases/m4-20261210T054831Z.sha256`; its original index checksum is `977dc6b538cb988a49c49b23f0287a34f403602c7339e9c223e9dde70929158a`. Activation copied content-hashed assets before atomically switching the index and retained old assets. No Caddy reload was performed. See [DEPLOYMENT.md](DEPLOYMENT.md#https-production-and-m5-frontend-release-2026-12-10) for the full check record.

M5.4 used the isolated resources `sathsec-zen-timetable-it-db`, database `sathsec_zen_timetable_it`, network `sathsec-zen-timetable-it-net`, and volume `sathsec-zen-timetable-it-pgdata`. M5.4B used the separate archive resource identities and five temporary credentials. Both harnesses verify test markers, exact host/database/role/port, privileges, private network, dedicated volume and no published database port before writes. Fixtures were synthetic. Cleanup verified exact resource identities; no broad prune, production credential or production volume was used.

## Accepted release follow-ups (2026-12-12)

- **Archived historical rows:** the service returns archived routine information for historical dates with an explicit `archived` flag. The Activity Manager now keeps those entries visible and labels them archived/read-only, without Edit, Enable/Disable, or Delete controls. Backend archive protections remain in place; there is no archive management page.
- **Archive date semantics:** the existing calendar-day boundary and current-timezone interpretation remain as documented above.
- **Retention SQL:** the SecurityEvent model and initial migration use `security_events.occurred_at`; the manual preview in `docs/operations/AUTH-DATA-RETENTION.md` now uses that column and retains the strict older-than-365-days boundary. No retention SQL was executed as part of A03; historical execution status remains unverified. Any execution requires separate owner approval.
- **Startup supervision:** adoption and API-only recovery were observed, but host reboot recovery and recovery after PostgreSQL failure remain unverified. Preserve these as open checks.
