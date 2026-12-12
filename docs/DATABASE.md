# Database schema (M1 foundation, M2 authentication and M4 tasks and M5 timetable)

PostgreSQL 16; Prisma migrations; UUID primary keys where records are externally addressed. Use `timestamptz` for absolute timestamps, `date` for local calendar dates, and PostgreSQL `time` for recurring wall-clock times. Persist instants in UTC and convert at the account's IANA timezone boundary. Use explicit FK delete behavior; preserve history by deactivating/versioning definitions. Index by account-independent owner scope as appropriate and date/time query patterns. Single-user does not justify omitting ownership validation at service boundaries.

## Entities

| Entity | Important fields and constraints |
|---|---|
| `Account` | UUID, unique lowercase username, display name, Argon2id hash, created/updated timestamps. `singleton_key = 1` plus unique/check constraints and transactional bootstrap enforce one owner. |
| `Session` | UUID, account FK, unique SHA-256 token hash, session-bound CSRF token hash, created/last-seen/idle-expiry/absolute-expiry/revoked timestamps and minimized user-agent metadata. Index active expiry; never store raw session or CSRF token. |
| `LoginAttempt` | Scope (`ACCOUNT` or `IP`), unique SHA-256 scope key, failure count, rolling window start, temporary restriction expiry and update timestamp. No raw username or IP. Atomic upserts serialize concurrent failures. |
| `AppSettings` | One-to-one account FK; timezone (`Asia/Colombo`), date/time format, Monday week start, accent, sidebar/reduced motion, water/sleep defaults and timetable settings. |
| `Category` | UUID, unique normalized name per owner, optional color, active flag, sort order. Tasks/routines refer optionally; do not cascade-delete records. |
| `Task` | Existing M1 task model reused by M4: owner FK, title, description, nullable category FK, priority/status enums, optional scheduled `date`, optional deadline `timestamptz`, created/updated/completed timestamps. Existing status/deadline and scheduled-date indexes are used. Overdue is derived. |
| `Routine` | Stable identity, title, active state, created timestamp. Definition changes create versions. |
| `RoutineVersion` | Routine FK, version number unique per routine, effective start/end dates, weekdays, local start/end, description/category/color/reminder. Check end after start, valid weekdays and date interval. |
| `RoutineException` | Version/routine and original local occurrence date unique; kind skip/reschedule; optional replacement date/time and metadata. |
| `RoutineOccurrence` | Routine/version FK, local occurrence date, current scheduled local date/time, status pending/completed/missed/skipped, completed timestamp. Unique `(routineVersionId, occurrenceDate)`; bounded generation and immutable source date. |
| `WaterEntry` | Positive integer `amountMl`, occurred-at `timestamptz`, created/updated timestamps, optional note. Index occurred-at. |
| `WaterGoalHistory` | Effective local date, goal in integer ml; unique effective date; dated lookup preserves prior targets. Quick-add amounts/settings live in `AppSettings` or a related settings JSON/value table, not duplicated per entry. |
| `SleepEntry` | Bedtime/wake `timestamptz`, derived duration (do not trust client), optional quality/notes, created/updated timestamps; check wake > bedtime. Index wake timestamp. Reporting date derives from wake instant in account timezone. |
| `SleepGoalHistory` | Effective local date and goal duration; unique effective date. |
| `Notification` | Type, dedupe key unique, title/body, created/read/dismissed timestamps, optional related record. Dedupe key and bounded retention prevent repeats/unbounded clutter. |
| `NotificationPreference` | Unique notification type, enabled flag, intervals, quiet-hours local times and timezone behavior. |
| `SecurityEvent` | Event type/time and minimal metadata for bootstrap/login/password/session audit; never credentials, raw tokens or sensitive payloads. Target retention is 365 days; cleanup remains manual/deferred. |

## Constraints and deletion

Use enums or checked values for states and qualities. Positive quantities and valid ranges are database checked where practical. Categories are deactivated when in use. Task and tracker entries may be explicitly deleted by the owner; their FKs should not silently cascade from settings or category changes. Routine versions and completed occurrences are retained. Account deletion is outside the UI scope and should require a documented administrative procedure. Session revocation is explicit.

The initial migration adds database checks Prisma's schema language cannot encode: exactly one account (`singleton_key = 1` plus unique), positive water/sleep goals and water amounts, nonblank task titles, valid weekly recurrence values/times/effective dates, valid reschedule fields, wake after bedtime, and complete/positive notification preferences. The M1 follow-up migration removes app-role access to Prisma's `_prisma_migrations` table. Migration `20261126120000_auth_session_controls` is applied; it adds session CSRF hash and absolute-expiry columns/checks and `login_attempts` with uniqueness, lookup indexes and nonnegative failure-count check. No owner or sessions existed before the migration, so no backfill was needed. The initial `AppSettings` water quick-add list is configurable (150/250/500 ml); the 2000 ml placeholder goal is not a medical recommendation.

## Date semantics

Settings timezone controls local day boundaries for task views, water aggregation, sleep reporting and timetable dates. Convert local day start/end to instants using timezone-aware code; handle daylight saving transitions if the timezone is later changed to one that uses them. Weekly chart buckets use the configured first day (default Monday). Goal lookup selects the latest effective local date not after the reporting date.

For M4, task `deadlineDate` is a local date input/output, not a UTC date slice. The service converts it to the final millisecond of that local day and stores the instant in the existing `Task.deadline` `timestamptz`; responses convert back using the current account timezone (fallback `Asia/Colombo`). This preserves the intended date-only deadline. There are no task schema changes or migrations in M4. Category deactivation preserves existing task references. The existing `CANCELLED` enum value is retained for compatibility, surfaced as read-only except reopen/delete, and is counted separately in summary data.

## Migration and backup

Prisma migrations are append-only and reviewed. Application credentials have no schema-owner/superuser privilege; the runtime role has DML on application tables, including `login_attempts`, no access to `_prisma_migrations`, and no schema CREATE. The separate non-superuser migration role can create schema objects and owns the migration objects; it is used only by the one-shot migrator. The M2.1 isolated test environment used its own network, volume, database and roles, applied the same migrations, passed 15 tests and was removed; no records were copied from production. Backup with custom-format `pg_dump`, verify archive listing/checksum, and restore only into a separately approved isolated verification database. Never use `migrate reset` or automate destructive restore into the configured application database. M2's pre-migration backup was verified and retained in the ignored backup directory.

M4.5 task verification used a separate rootless PostgreSQL 16 container/database/network/volume and independent credentials. It applied the same three migrations only to the marked temporary database, verified the runtime role could not create databases/schemas or access `_prisma_migrations`, passed 12 database-backed tests, and removed the exact temporary resources and credentials. Main database records and migrations were untouched.

## M5 timetable implementation

M5 reuses the existing `Routine`, `RoutineVersion` and `Category` tables. M5.4A adds nullable `Routine.archivedAt` mapped to `routines.archived_at` with exactly `ALTER TABLE "routines" ADD COLUMN "archived_at" TIMESTAMPTZ(3);`. It has no default or backfill and preserves all rows and versions. M5.4B applied it to the approved isolated PostgreSQL environment; the same migration was later applied in production under separate M5.5A approval (see `TIMETABLE.md`). No index is proposed because existing owner/activity indexes and bounded owner-scoped service reads cover current query patterns. The API maps ISO weekdays (Monday=1 through Sunday=7) to the database convention (Sunday=0). `start_time` and `end_time` remain PostgreSQL `time` wall-clock values interpreted in the account timezone, with `Asia/Colombo` fallback. M5 rejects overnight schedules. Archive history uses a calendar-day cutoff in the current owner timezone, not an exact intra-day cutoff; changing the timezone can shift an old boundary. Routine mutations lock the owner row `FOR UPDATE` before checking conflicts; category references use `FOR SHARE`. M5.4B passed 27/27 PostgreSQL-backed scenarios including concurrent archive/edit/enable/create and category deactivation races. Direct SQL or another writer bypassing the API lock can create cross-row overlaps.
