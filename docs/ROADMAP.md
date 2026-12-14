# Roadmap

Milestones after A03 reflect the owner-approved product direction. Future numbering and technical sequencing remain provisional and require review at each milestone. Historical milestone records below are preserved. No milestone authorization implies database, migration, or deployment approval; those gates are separate.

## Historical milestones

| Milestone | Outcome |
|---|---|
| M0 — Architecture and planning | Planning and architecture documentation established. |
| M1 — Application foundation | **Complete.** Isolated PostgreSQL/API running; foundation migrations applied; verified backup; Git checkpoint `0823073`. |
| M2 — Authentication | **Deployed; checkpoint `6bc2a705a6d43402853779152124aa94920192f4`.** Single-owner CLI bootstrap/recovery; Argon2id; opaque sessions; rate limits; CSRF/origin; protected API and login page. Migration `20261126120000_auth_session_controls` is applied. The original M2 deployment verification found no owner/auth records; current owner data is not inferred from that historical check. |
| M2.1 — Authentication and infrastructure stabilization | **Complete; final stabilization checkpoint `f85f459`.** API-only deployment succeeded with PostgreSQL container/network/volume identities unchanged. The historical isolated database-backed suite passed 15/15 tests and its temporary resources were removed. Unit tests, builds, lint/type checks, Prisma validation and both audits passed. The owner subsequently created the account. |
| M3 — UI foundation | **Complete.** Dark design tokens; reusable UI primitives; protected responsive shell, routes and forthcoming-notification state; honest page/dashboard foundations. Owner-reported browser review is recorded without inferring individual viewport results. |
| M4 — Tasks | **Complete.** Reuses the existing Task/Category schema without a migration; adds owner-scoped API/UI, filters, search, sorting, status rules and category customization. Historical test/deployment reports remain in their milestone evidence. Task outcome history and recovery remain open under A01-H01. |
| M5 — Timetable | **Complete and owner-accepted (2026-12-12).** Recurring definitions, weekly/daily views, archive behavior and production release are recorded in `TIMETABLE.md` and `DEPLOYMENT.md`. Occurrence and execution history remain open under A01-H02. A03 makes archived definitions read-only in the manager; it is not deployed by this checkpoint. |

## Approved product sequence (provisional)

| Checkpoint | Scope and dependencies | Schema / verification / release gates |
|---|---|---|
| A03 — Scoped audit remediation | Record AD-001–AD-009; correct retention documentation; keep archived timetable rows visible/read-only; database-free regressions. | No schema. Database-free checks only. No retention execution or deployment. |
| M6 — Water Tracker | **Released; M6.5 checkpoint `a0fcc4e`.** Source, database-free and isolated PostgreSQL verification, production migration/deployment, and owner-reported authenticated browser acceptance (2026-12-13) are complete. See `WATER.md` and `DEPLOYMENT.md`. | Five migrations applied. Actual backup restoration, host reboot recovery, and database failure recovery remain unverified. |
| M7 — Shared date/time and tracking foundations | **Locally checkpointed at `c56be26`; accepted as M8 baseline.** Adds reusable date/time helpers and tracking conventions. | Source verified only; not separately deployed or PostgreSQL integration-tested. |
| M8 — Task history, recovery, timetable occurrence tracking | **Released; owner reported browser acceptance passed 2026-12-13.** Six migrations applied; M8 API and frontend are active. | M6 unrestricted write rollback is unsafe after M8 tracking writes. Timetable corrections preserve the latest corrected outcome, not a full immutable correction chain. Production-scale migration locking, full backup restoration, reboot recovery and database-failure recovery remain unverified. |
| M9 — Calisthenics and Yoga | **Complete and released.** Adds the owner-managed exercise library, ordered plans, manual session recording, history, linked corrections/recovery and separate repetition/duration progress. The owner reported authenticated browser acceptance PASS; date and individual scenarios were not specified. | Seven migrations applied; source and isolated PostgreSQL verification passed. No exercise seed data. Operational limitations are recorded in `TRAINING-M9.md` and `DEPLOYMENT.md`. |
| M10 — Sleep Tracker | **Deferred.** Actual sleep periods, naps, corrections, local attribution and planned-versus-actual schedule. | Retained for later; review existing models first and use additive changes only after approval. No medical scoring. |
| M11 — Personal Calendar | **Deferred.** Canonical personal events plus projections of tasks, timetable, practice and habits; avoid duplicate source records. | Retained for later; bound query windows and obtain schema and deployment approvals. |
| M12 — Habit Tracker | **Deferred.** Recurrence, check-ins, outcomes and streaks per AD-005; depends on M7 occurrence semantics. | Retained for later; schema and database approval required, and schedule history must support streak recomputation. |
| M13 — Cross-module recovery completion | **Deferred.** Missed activity queue and typed recovery relationships for applicable modules. Depends on M8–M12 source outcomes. | Retained for later; no general activity audit log; schema and database review before implementation. |
| M14 — Knowledge Base | **Complete and released; owner-reported browser acceptance passed.** Private Markdown library with hierarchical categories, tags, search, internal links/backlinks, revisions, favorites, archive/restore, private images and bounded Obsidian import/export. | Eight migrations applied; operational backup, storage and rollback limits remain in `KNOWLEDGE-M14.md` and `DEPLOYMENT.md`. |
| M15 — Dashboard and Analytics | **Complete and released; owner-reported authenticated browser acceptance passed.** Read-only daily and weekly summaries from existing canonical records; modern responsive application shell and sidebar. | Schema-free release. Owner-reported acceptance; no individual browser scenarios are inferred. See `DASHBOARD-M15.md` and `DEPLOYMENT.md`. |
| M16 — Privacy and Session Management | **Complete and released; owner-reported browser acceptance passed.** Settings-based active-session management, bounded login history, password management reuse, privacy-preserving browser/OS labels, and no client-IP claim without a verified proxy chain. | Reuses existing session/security-event structures; no schema change. See `PRIVACY-M16.md` and `DEPLOYMENT.md` for verification and operational limits. |
| M17 — Reminders and Notifications | Private in-app reminders for supported canonical schedules; define deduplication and quiet hours. | Do not add a queue/scheduler until concrete volume/reliability need. Separate privacy and deployment approval. |
| M18 — Final production hardening | Accessibility, security, performance, backup/restore and recovery evidence, release review. | Restore, reboot, service lifecycle, migration, and deployment actions each require explicit separate approval. |

## Audit finding gates

- **A01-H01 / A01-H02:** M8 task history/recovery and timetable occurrence preservation were isolated-verified and released. Retain the documented limitations; no further M8 release gate is pending.
- **A01-H03:** documentation query is corrected to `occurred_at`; retention operation remains separately gated and historical execution is unverified.
- **A01-M01:** M6 Water release is complete. **A01-M02:** M6.3 isolated PostgreSQL verification completed under explicit approval. **A01-M03:** archived timetable read-only correction is included in the deployed M6 frontend.
- **A01-M06:** source alignment for Task/Timetable now uses fixed Asia/Colombo; historical database records are not rewritten. Keep operational verification pending.
- **A01-M04–M08:** remain open for the module/operational work above; security-critical proxy verification is not postponed by milestone numbering.
- **A01-L01–L05 and A01-I01–I04:** remain as recorded in `ARCHITECTURE-DECISIONS.md` until supported evidence closes them.

## Current stopping point

M14, M15 and M16 are released and the owner reports authenticated browser acceptance passed for each. M10–M13 remain deferred without deleting their planned scope. M17–M18 retain their existing scope. Meal Tracker remains excluded.

## Milestone reporting

For each approved milestone, report implemented behavior, files, schema changes, security considerations, checks/results, limitations, and the next approval gate. Do not stage, commit, deploy, migrate, or access databases unless the milestone instruction separately authorizes that action.
