# M10 — Sleep Tracker

## Scope and schema

M10 is a basic manual Sleep Tracker on `/sleep`, using the existing Zen Monochrome shell. It supports main sleep, naps, manual bedtime/wake times, optional awake minutes, subjective quality and notes, editing, confirmed deletion, effective-dated goals, daily/weekly summaries and a seven-day chart. It does not infer sleep, create automatic records, provide medical advice, or add reminders.

The existing `SleepEntry` provides account ownership, UTC bedtime/wake instants, optional `SleepQuality`, notes and `updatedAt`. Existing `SleepGoalHistory` and `AppSettings.defaultSleepGoalMinutes` are reused. Existing quality values are retained; `GREAT` displays as “Excellent”.

Approved additive schema changes:

- `SleepEntryType { MAIN, NAP }`.
- Required `SleepEntry.type`, default `MAIN`.
- Nullable integer `SleepEntry.awakeMinutes`, constrained to null or nonnegative.

For legacy entries, migration default `MAIN` is an operational classification assumption, not a verified historical fact. Awake duration remains null for existing entries; no values are fabricated. No new table or redundant duration field is added. Prisma schema and the first eight migrations remain unchanged from their baselines.

## Ninth migration

Path: `backend/prisma/migrations/20261217100000_sleep_tracker/migration.sql`
SHA-256: `1f50170aac77b7a75380d16ae21873f3467e277dbdce0315219a47704293457f`

```sql
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TYPE "SleepEntryType" AS ENUM ('MAIN', 'NAP');

ALTER TABLE "sleep_entries"
  ADD COLUMN "type" "SleepEntryType" NOT NULL DEFAULT 'MAIN',
  ADD COLUMN "awake_minutes" INTEGER,
  ADD CONSTRAINT "sleep_entries_awake_minutes_nonnegative_check"
    CHECK ("awake_minutes" IS NULL OR "awake_minutes" >= 0);

COMMIT;
```

The immutable deployed M16 API starts successfully against the nine-migration isolated database. Representative M16 Tasks, Timetable, Water, Training, Knowledge, Dashboard and Privacy reads passed; a synthetic Sleep entry and goal remained unchanged. M16 does not expose the Sleep routes. Rollback after M10 data exists remains maintenance-first: preserve the ninth migration, Sleep entries and goals, and keep writes disabled until the M10 API is repaired or a specific rollback boundary is approved.

## Time, duration and goal semantics

All timestamps are UTC instants; local input and display use fixed `Asia/Colombo`. Main sleep and naps are both attributed to their local wake-up date. Duration is elapsed time less known awake minutes. Null awake minutes mean the elapsed interval is an estimate; zero means explicitly no awake time. Future wake times, invalid ordering, awake time at or above the interval and overlapping sessions are rejected. Adjacent intervals are valid.

Create and edit lock the owner row inside a transaction before checking for overlap and writing. This serializes application writes for the same owner; direct SQL bypass is outside the guarantee. `updatedAt` is the stale-edit token. Sleep goals select the latest effective `SleepGoalHistory` row on or before the local date, falling back to the existing settings default. Reading the page/dashboard never creates a goal. A goal change creates or updates today’s effective row; the existing schema stores one value per date.

Weekly averages include only days with at least one recorded entry; no-record days are reported separately and are not treated as zero. The daily response also distinguishes no entries (`hasRecords:false`, null progress) from a recorded duration. Main and nap totals are shown separately. Existing overlapping legacy rows remain visible; a deterministic earliest-first selection excludes later overlapping rows from totals and reports an overlap warning, preventing aggregate double counting without rewriting history. No clinical or cross-metric score is calculated.

## API and UI

- `GET /api/v1/sleep?date=YYYY-MM-DD`: daily entries, main/nap totals and effective goal.
- `GET /api/v1/sleep/overview`: seven-day chart/history, last main sleep, latest quality, goal and recorded-day average.
- `POST /api/v1/sleep`: create `{type,bedtime,wakeTime,awakeMinutes,quality?,notes?}`.
- `PATCH /api/v1/sleep/:id`: owner-scoped edit with `expectedUpdatedAt`.
- `DELETE /api/v1/sleep/:id`: requires matching `expectedUpdatedAt` and `confirm:true`.
- `POST /api/v1/sleep/goals/today`: set bounded goal minutes for today.

Routes use the existing authentication guard, exact-Origin and CSRF mutation checks, strict request schemas and private no-store headers. The sidebar places Sleep Tracker between Water and Training. The page provides main/nap forms, last-main/daily/weekly summaries, subjective quality, goal control, seven-day chart and recent history with edit/delete actions. Dashboard reads include last main duration, today’s total, goal and progress, without creating records.

## Verification

Database-free checks passed: backend **131**, frontend **79**, operations **38** (**248 total**), no failures or skips. The separate isolated PostgreSQL run passed **9 Sleep**, **4 Dashboard**, and **11 Knowledge** integration tests. No live-browser verification was performed.

## M10.3 isolated verification

- Fresh PostgreSQL 16 chain: all nine migrations applied; Prisma reported schema up to date.
- Eight-to-nine upgrade: synthetic legacy Sleep IDs, ownership, bedtime/wake timestamps, created/updated timestamps, quality, notes and effective goal remained unchanged. Legacy entries became `MAIN` with `awake_minutes=NULL`; no backfill or seed rows were created. Synthetic Training data was unchanged.
- PostgreSQL accepted null and zero awake minutes; rejected negative minutes with check violation and invalid enum labels. Runtime DML remained usable while schema creation and migration metadata access remained restricted.
- Test-only ninth-migration fault before COMMIT rolled back the enum, column and check. Prisma recorded the failure and blocked retry with P3009. After confirming no partial M10 objects, isolated `resolve --rolled-back` and replay succeeded.
- A verified `ACCESS EXCLUSIVE` lock on `sleep_entries` caused the exact migration to time out after **7,009 ms** end-to-end (five-second PostgreSQL lock timeout plus runner overhead); no partial M10 objects remained.
- Sleep API tests passed under the restricted runtime role: Colombo wake-date attribution, UTC storage, main/naps, duration and awake-minute semantics, invalid/future times, overlap and adjacency, stale concurrent edits, concurrent overlapping creates, create-versus-edit serialization, same-day goal update serialization, confirmed deletion and private API controls. Existing overlapping legacy rows remain unchanged and do not double count.
- Dashboard PostgreSQL tests verified the Sleep summary against the Sleep service, an empty account and non-mutating reads.
- The exact deployed M16 image passed liveness/readiness and representative authenticated module reads against the nine-migration database. It returned 404 for the not-yet-implemented Sleep route and did not change the synthetic Sleep record or goal.

Migrations were run only in disposable PostgreSQL 16 resources on an internal network with test-only roles and credentials; the harness verified cleanup and production identity preservation. No production database was accessed. The final migration SHA-256 remains `1f50170aac77b7a75380d16ae21873f3467e277dbdce0315219a47704293457f`.

Remaining limits: overlap prevention is application-lock based, not a database exclusion constraint; direct SQL writers can bypass it. Same-day goal edits replace that date’s single effective value. Legacy `MAIN` classification is an assumption. No independent live-browser test was run for this checkpoint. M11–M13 remain deferred, M17 follows M10, M18 remains pending, and Meal Tracker stays excluded.

## M10.4 production release (2026-12-14)

The exact approved ninth migration (`20261217100000_sleep_tracker`, SHA-256 `1f50170aac77b7a75380d16ae21873f3467e277dbdce0315219a47704293457f`) was applied through the restricted source-matched Prisma migrator in **7.277 seconds**. Final inventory: **9 successful, 0 pending, 0 unresolved failures**. PostgreSQL verified the enum, `MAIN` default, nullable integer awake field, nonnegative constraint, and unchanged restrictions on application schema creation and migration metadata. No seed records or manual backfill were performed. The legacy `MAIN` classification remains an assumption.

The API was stopped under the Zen maintenance marker and systemd recovery inhibition while a coordinated backup was made. Backup set: `backups/sathsec-zen-20261214T125810Z`. Database dump: 146,688 bytes, SHA-256 `53bbf2c4b637c7b3c11b205af6d121066cb4192a406d910cd635828f8cf625b4`; `pg_restore --list` passed. Knowledge archive: 97 bytes, zero files, SHA-256 `22c9bb704a585eb6674f64af8ad07514a4a3a5533a065fd745b6f9a523980d17`. Manifest SHA-256: `33026aa92dd1162a1db7bb02ddd675445a74237682cd129460cae9ddabb01b09`. All files have mode `0600`; checksums and archive listings passed. A full restore was not performed.

The M10 API image is `6b41dc6c5bbfe6eef3516f9c658d6555b0dc32c27314043915177fc02e122503`; container `06696f3e47a6549eaf4d6cc818048c9917a51c704575bbb72469738c6560f427`. The previous M16 image is retained as `localhost/sathsec-zen-backend:rollback-20261214T125941110690021`. The frontend index SHA-256 is `05828ac374351047b675f26db08d532ff659cea2c545162c5721f53ae09a26f6`; candidate manifest `backups/frontend-releases/m10-20261214.sha256` SHA-256 `fff948bf4c6ce7aea5a2715577d115ecc4b797f609aff9dd2f0cc24e23b8ca7a`. The M16 rollback copy is `backups/frontend-releases/m16-pre-m104-20261214T1259Z`, with manifest SHA-256 `4b502e3f81cfbf66cc54f369c64a3a5a5580ec4a19d5d5ac18e3950da6c76305`.

Direct and public health checks, all requested SPA routes, protected API routes, no-store headers, and rejected untrusted Origin checks passed. Candidate JavaScript and CSS bytes, including the Sleep lazy bundle, matched staging. PostgreSQL container/image, private network, database and Knowledge volumes, and API loopback binding were preserved. Both Zen services ended active and enabled with zero restarts; maintenance and inhibition were cleared. The owner reports M10 browser acceptance **ALL PASS**; no individual scenarios are inferred.

Release-time database-free checks passed: backend **131**, frontend **79**, operations **38** (248 total); TypeScript, lint, Prisma validation/generation, isolated builds, shell/Node/systemd checks, `git diff --check`, and full/production dependency audits passed (zero vulnerabilities). The **Sleep 9, Dashboard 4, Knowledge 11** PostgreSQL test results are prior M10.3 isolated evidence, not tests run against production.

Previously retained M10.2/M10.3 build directories remain under `/tmp` (about 5.4 MB combined); inspection found no credentials or active users. Cleanup was rejected by the execution safety layer and was not bypassed. The current M10.4 frontend staging directory also remains as a non-sensitive build artifact. M11–M13 remain deferred; M17 follows M10, M18 follows M17, and M19 remains the deferred visual-polish milestone. Meal Tracker remains excluded.
