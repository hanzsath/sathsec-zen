# Requirements

## Product

Provide a calm, responsive, dark-mode personal organizer for one owner. All dashboard figures derive from database records. The user can select a date to inspect historical data. Empty, loading, success and error states are explicit. Do not invent productivity or health scores.

## Functional scope

- **Authentication:** single owner, interactive bootstrap once, login/logout, server-side expiring/revocable sessions, password change and secure CLI recovery. No registration or account management UI.
- **Tasks:** title, description, category, low/medium/high priority, optional scheduled local date and deadline, pending/completed/missed/cancelled state, created/updated/completed timestamps. Overdue is derived from deadline and status. CRUD, completion/reopen, mark missed, search, filters, sorting, named views and category customization. M4 supports the existing Task and Category schema without a migration. New task actions use pending/completed/missed; legacy cancelled records remain visible and can be reopened or deleted. Default category ideas: Personal, Learning, Work, Projects, Homelab, Health, Reading; task module suggestions currently include Personal, Work, Learning and Health and are created only on explicit selection.
- **Timetable:** M5 implements reusable weekly definitions, selected weekdays, local wall-clock start/end, effective-dated versions, shared categories/colors and enabled state. Weekly and daily views, current/next and real duration summaries are available. Enabled overlaps are rejected server-side; adjacent blocks are permitted. M5 rejects overnight activities and does not generate dated occurrences. Per-occurrence completion, skip/reschedule exceptions, reminders and future-only occurrence editing remain future scope; see `TIMETABLE.md`.
- **Water:** integer millilitre entries with individual timestamps, customizable daily and historical goals and quick-add amounts (150/250/500 ml defaults), correction/deletion/undo, daily and historical views, weekly/monthly charts. Daily totals are computed from entries; date rollover retains history. Goal values are not medical advice.
- **Sleep:** bedtime and wake timestamps, derived duration, optional quality (Poor/Fair/Good/Great) and notes, multiple sessions/naps, customizable historical goals, summaries/charts/history. Wake must follow bedtime. Assign an overnight session to the local wake-up date; missing is distinct from zero. No diagnosis.
- **Dashboard:** date/greeting; task, water and routine progress; latest sleep duration; scheduled activities, upcoming activity, pending/overdue tasks and scoped quick actions.
- **Notifications:** in-app upcoming activity, approaching/overdue task, water/bedtime reminders and daily summary. Preferences, intervals, quiet hours, unread count, read-all/read-one, dismiss and history. Idempotent server-side processing. No external delivery in v1.
- **Settings:** display name, IANA timezone, date/time formats, Monday-first week; accent/sidebar/reduced-motion preferences; water/sleep goals and preferences; timetable reminder; notification preferences/quiet hours; password/session management; JSON export and suitable CSV exports. Document backups/restores; no browser-driven database restore.
- **Infrastructure:** PostgreSQL 16, isolated named Podman network and persistent volume, non-superuser application role, environment configuration, health checks, restart policy, backup/restore scripts and verification instructions. No public database binding or secrets in Git.

## Quality requirements

Use TypeScript, modular code, separate CSS and CSS variables. Use request validation, database constraints, transactions and parameterized ORM operations. Protect all non-health API routes. Use accessible labels, keyboard operation, visible focus, touch-sized controls, reduced-motion support and responsive layouts without horizontal overflow. Lazy-load feature pages and avoid N+1 queries.

## Acceptance by milestone

Each milestone gets type checking, lint/build and relevant automated coverage as required by the project plan; no checks have run in M0 because there is no implementation. Integration tests use isolated databases only. Never run destructive tests or restore procedures against a live or existing project database.
