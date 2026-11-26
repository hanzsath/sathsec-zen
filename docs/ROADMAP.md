# Roadmap

Milestones are sequential. Stop and report after each milestone before proceeding.

| Milestone | Outcome |
|---|---|
| M0 — Architecture and planning | This document set; read-only inspection; decisions and risks reported. |
| M1 — Application foundation | **Complete.** Isolated PostgreSQL/API running; foundation migrations applied; verified backup; Git checkpoint `0823073`. |
| M2 — Authentication | **Deployed; checkpoint `6bc2a705a6d43402853779152124aa94920192f4`.** Single-owner CLI bootstrap/recovery; Argon2id; opaque sessions; rate limits; CSRF/origin; protected API and login page. Migration `20261126120000_auth_session_controls` is applied. The original M2 deployment verification found no owner/auth records; current owner data is not inferred from that historical check. |
| M2.1 — Authentication and infrastructure stabilization | **Complete; final stabilization checkpoint `f85f459`.** API-only deployment succeeded with PostgreSQL container/network/volume identities unchanged. The isolated database-backed suite passed 15/15 tests and its temporary resources were removed. Unit tests, builds, lint/type checks, Prisma validation and both audits passed. The owner subsequently created the account. |
| M3 — UI foundation | **Complete.** Dark design tokens; reusable UI primitives; protected responsive shell, routes and forthcoming-notification state; honest page/dashboard foundations. The owner reports the application works correctly in a manual browser review; no individual viewport results are recorded. No feature CRUD, data persistence or API integrations. |
| M4 — Tasks | Task/category schema/API/UI, filters, search, sorting and status rules. |
| M5 — Timetable | Versioned recurrence, bounded idempotent occurrences/exceptions, weekly/daily UI and historical preservation. |
| M6 — Water | Entries/goals/history, progress, charts and date boundary behavior. |
| M7 — Sleep | Entries/goals, wake-date reporting, duration and charts. |
| M8 — Dashboard | Real aggregates, historical selection, empty states and quick actions. |
| M9 — Settings and notifications | Preferences, worker/deduplication, notification center and exports. |
| M10 — Production readiness | Security/accessibility/responsive/performance reviews, backup and isolated restore verification, deployment/Caddy guidance. |

## Per-milestone report

Report implemented behavior, files, database changes, security considerations, checks run and results, limitations, remaining issues, suggested commit message and next milestone. Keep changes within approved scope. Do not create Git commits or deploy automatically unless the milestone instructions explicitly authorize them. Run checks requested by the project plan before declaring a milestone complete; integration tests must target isolated data.

## Current stopping point

M3 implementation and automated verification are complete and owner-approved. Stop before M4 until its scope is explicitly approved.
