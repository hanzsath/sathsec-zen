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
| M8 — Task history, recovery, timetable occurrence tracking | **Source implementation and scoped M8.5 integration verification complete.** Database-free suites: backend 80, frontend 65, operations 37. Isolated PostgreSQL: Tasks 14/14, Timetable 28/28; six-migration fresh chain and synthetic five-to-six upgrade verified. | No production migration/deployment. M5 API compatibility, production duplicate preflight, complete race matrix, and production-scale locking remain unverified. Timetable corrections update the occurrence outcome in place with confirmation; no separate correction history model is included. |
| M9 — Calisthenics and Yoga | Exercise/pose library and planned versus actual practice with historical template preservation; depends on shared time/occurrence conventions. | Domain-owned schema and typed relationships; design, database, integration, and deployment approvals required. |
| M10 — Sleep Tracker | Actual sleep periods, naps, corrections, local attribution, planned-versus-actual schedule. Uses M7 time rules; can be refined alongside M9 if dependencies allow. | Review existing models first; additive changes only after approval. No medical scoring. |
| M11 — Personal Calendar | Canonical personal events plus projections of tasks, timetable, practice and habits; avoid duplicate source records. | Bound query windows; event schema/additive migration approval and deployment approval. |
| M12 — Habit Tracker | Recurrence, check-ins, outcomes and streaks per AD-005; depends on M7 occurrence semantics. | Schema and database approval required; schedule history must support streak recomputation. |
| M13 — Cross-module recovery completion | Missed activity queue and typed recovery relationships for applicable modules. Depends on M8–M12 source outcomes. | No general activity audit log; schema and database review before implementation. |
| M14 — Personal Knowledge Base | Articles, tags/aliases, source references and typed links to exercise/muscle concepts. | Prefer PostgreSQL search; add no separate search infrastructure absent evidence. Schema/deployment gate. |
| M15 — Dashboard and Analytics | Derive daily/weekly summaries from canonical records once module contracts stabilize. | Avoid permanent duplicate summary tables absent measured need. Query/index review and release approval. |
| M16 — Privacy and Session Management | Owner-facing session and security history, revocation, privacy-preserving labels and verified IP handling per AD-007. | Proxy boundary verification before client-IP claims; any proxy config separate approval. Session schema changes require approval. |
| M17 — Reminders and Notifications | Private in-app reminders for supported canonical schedules; define deduplication and quiet hours. | Do not add a queue/scheduler until concrete volume/reliability need. Separate privacy and deployment approval. |
| M18 — Final production hardening | Accessibility, security, performance, backup/restore and recovery evidence, release review. | Restore, reboot, service lifecycle, migration, and deployment actions each require explicit separate approval. |

## Audit finding gates

- **A01-H01 / A01-H02:** M8 source work addresses task history/recovery and timetable occurrence preservation; keep open pending isolated PostgreSQL verification and production release review.
- **A01-H03:** documentation query is corrected to `occurred_at`; retention operation remains separately gated and historical execution is unverified.
- **A01-M01:** M6 Water release is complete. **A01-M02:** M6.3 isolated PostgreSQL verification completed under explicit approval. **A01-M03:** archived timetable read-only correction is included in the deployed M6 frontend.
- **A01-M06:** source alignment for Task/Timetable now uses fixed Asia/Colombo; historical database records are not rewritten. Keep operational verification pending.
- **A01-M04–M08:** remain open for the module/operational work above; security-critical proxy verification is not postponed by milestone numbering.
- **A01-L01–L05 and A01-I01–I04:** remain as recorded in `ARCHITECTURE-DECISIONS.md` until supported evidence closes them.

## Current stopping point

M6 is locally checkpointed at `a0fcc4e`; M7 is locally checkpointed at `c56be26`. M6 owner-reported authenticated browser acceptance passed on 2026-12-13. M8 source and migration preparation are complete and remain uncommitted; database access, migration execution, deployment, and Git checkpoint are not authorized in this milestone.

## Milestone reporting

For each approved milestone, report implemented behavior, files, schema changes, security considerations, checks/results, limitations, and the next approval gate. Do not stage, commit, deploy, migrate, or access databases unless the milestone instruction separately authorizes that action.
