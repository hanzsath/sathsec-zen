# Requirements

## Product

Provide a calm, responsive, dark-mode personal organizer for one owner. All dashboard figures derive from database records. The user can select a date to inspect historical data. Empty, loading, success and error states are explicit. Do not invent productivity or health scores.

Approved product semantics and future implementation constraints are recorded in [ARCHITECTURE-DECISIONS.md](ARCHITECTURE-DECISIONS.md). Requirements in this file describe target behavior; they do not imply that a module is implemented or released.

## Functional scope

- **Authentication:** single owner, interactive bootstrap once, login/logout, server-side expiring/revocable sessions, password change and secure CLI recovery. No registration or account management UI.
- **Tasks:** title, description, category, low/medium/high priority, optional scheduled local date and deadline, pending/completed/missed/cancelled state, created/updated/completed timestamps. M8 adds append-only outcome records, missed-task recovery links, terminal task archiving, and explicit outcome correction. Legacy terminal tasks remain marked as legacy until a recovery/correction operation snapshots known context; absent historical event times remain unknown. M8 is released; isolated PostgreSQL verification and production release evidence are recorded in `TASK-TIMETABLE-M8.md` and `DEPLOYMENT.md`.
- **Timetable:** M5 recurring weekly definitions remain. M8 adds a daily execution endpoint and on-demand planned activities, persisted outcomes, actual UTC start/end times, notes, title snapshots, optimistic updates, and duplicate protection serialized by the owner lock. Routine exceptions continue to represent cancelled/rescheduled slots. No background scheduler or unlimited future materialization is added. Timetable correction updates the effective occurrence row with explicit confirmation; no separate immutable occurrence-correction history exists. M8 is released; isolated PostgreSQL verification and production release evidence are recorded in `TASK-TIMETABLE-M8.md` and `DEPLOYMENT.md`.
- **Water:** M6 source implements owner-scoped entries, fixed Asia/Colombo local-date attribution, custom and quick-add amounts, edit/delete, daily summaries, goal history/replacement, progress, remaining amount, historical date browsing and unresolved legacy attribution. M6 is released to production and owner browser acceptance was reported PASS on 2026-12-13. See [WATER.md](WATER.md), AD-006, and AD-010.
- **Sleep:** actual bedtime/wake timestamps, derived duration, multiple periods/naps, optional notes, manual correction and history; planned schedule and actual comparison are future scope. Preserve UTC instants and Asia/Colombo local attribution under AD-001/AD-010. No diagnosis.
- **Dashboard:** date/greeting; task, water and routine progress; latest sleep duration; scheduled activities, upcoming activity, pending/overdue tasks and scoped quick actions.
- **Notifications:** in-app upcoming activity, approaching/overdue task, water/bedtime reminders and daily summary. Preferences, intervals, quiet hours, unread count, read-all/read-one, dismiss and history. Idempotent server-side processing. No external delivery in v1.
- **Settings:** display name, date/time formats, Monday-first week; accent/sidebar/reduced-motion preferences; water/sleep goals and preferences; timetable reminder; notification preferences/quiet hours; password/session management; JSON export and suitable CSV exports. Document backups/restores; no browser-driven database restore.
- **Calendar and habits:** future modules aggregate canonical task, timetable, workout, Yoga and habit records in a calendar without duplicating them. Habit recurrence uses shared date/time conventions; streak rules follow AD-005.
- **Exercise and Yoga:** future modules use manually managed exercise/pose references and preserve planned targets separately from actual session results. No exercise or medical claims are automatically seeded.
- **Excluded:** Meal Tracker, meal logging, nutrition/calorie tracking, food databases/reminders, public registration, multi-user administration, roles/permissions, social features, third-party analytics, and general-purpose activity audit logs (AD-009).
- **Infrastructure:** PostgreSQL 16, isolated named Podman network and persistent volume, non-superuser application role, environment configuration, health checks, restart policy, backup/restore scripts and verification instructions. No public database binding or secrets in Git.

## Quality requirements

Use TypeScript, modular code, separate CSS and CSS variables. Use request validation, database constraints, transactions and parameterized ORM operations. Protect all non-health API routes. Use accessible labels, keyboard operation, visible focus, touch-sized controls, reduced-motion support and responsive layouts without horizontal overflow. Lazy-load feature pages and avoid N+1 queries.

## Acceptance by milestone

Each milestone gets type checking, lint/build and relevant automated coverage as required by the project plan. Database-backed tests are currently deferred and require separate explicit approval (AD-008); until then use database-free tests and synthetic mocked fixtures only. Never run destructive tests or restore procedures against a live or existing project database.
- **Training (M9):** released module adds manually managed Calisthenics/Yoga exercises, ordered workout plans, immutable finalized session snapshots, explicit linked corrections, missed-session recovery, date-filtered history and separate repetition/duration progress. Fixed `Asia/Colombo` dates and UTC actual instants follow AD-010. Database-free and isolated PostgreSQL verification passed; the owner reported authenticated browser acceptance PASS (date and scenarios unspecified). See `TRAINING-M9.md` and `DEPLOYMENT.md`.
