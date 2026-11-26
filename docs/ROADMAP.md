# Roadmap

Milestones are sequential. Stop and report after each milestone before proceeding.

| Milestone | Outcome |
|---|---|
| M0 — Architecture and planning | This document set; read-only inspection; decisions and risks reported. |
| M1 — Application foundation | **Complete.** Isolated PostgreSQL/API running; foundation migrations applied; verified backup; Git checkpoint `0823073`. |
| M2 — Authentication | **Deployed; final verification/report in progress.** Single-owner CLI bootstrap/recovery; Argon2id; opaque sessions; rate limits; CSRF/origin; protected API and login page. Migration `20261126120000_auth_session_controls` is applied; API is healthy; no owner account or test records exist. |
| M3 — UI foundation | Tokens/components; header/sidebar/layout; responsive routing and navigation. |
| M4 — Tasks | Task/category schema/API/UI, filters, search, sorting and status rules. |
| M5 — Timetable | Versioned recurrence, bounded idempotent occurrences/exceptions, weekly/daily UI and historical preservation. |
| M6 — Water | Entries/goals/history, progress, charts and date boundary behavior. |
| M7 — Sleep | Entries/goals, wake-date reporting, duration and charts. |
| M8 — Dashboard | Real aggregates, historical selection, empty states and quick actions. |
| M9 — Settings and notifications | Preferences, worker/deduplication, notification center and exports. |
| M10 — Production readiness | Security/accessibility/responsive/performance reviews, backup and isolated restore verification, deployment/Caddy guidance. |

## Per-milestone report

Report implemented behavior, files, database changes, security considerations, checks run and results, limitations, remaining issues, suggested commit message and next milestone. Keep changes within approved scope. Do not create Git commits or deploy automatically. Run checks requested by the project plan before declaring a milestone complete; integration tests must target isolated data.

## Current stopping point

M2 implementation and deployment have been approved. No owner account has been created. Stop before M3 pending explicit owner approval of the M2 verification report.
