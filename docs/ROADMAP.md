# Roadmap

Milestones are sequential. Stop and report after each milestone before proceeding.

| Milestone | Outcome |
|---|---|
| M0 — Architecture and planning | This document set; read-only inspection; decisions and risks reported. |
| M1 — Application foundation | React/Vite and Express TypeScript foundations; pinned dependencies; environment validation; isolated PostgreSQL 16 Podman configuration; Prisma initial schema/migration; health endpoints. Infrastructure startup and migration require owner approval. |
| M2 — Authentication | Single-owner CLI bootstrap/recovery; Argon2id; opaque DB sessions; login/logout, rate limits, CSRF/origin, protected API and login page. |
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

## M1 implementation state

Application source, schema/migration, lockfile, Podman configuration, and backup/restore scripts are prepared. No Git repository exists, no commit was created, and no Podman resource or database was created. M1 still needs approval to generate credentials and start PostgreSQL, then apply and verify the initial migration through the private network. Do not begin M2 until M1 verification/report is complete and separately approved.
