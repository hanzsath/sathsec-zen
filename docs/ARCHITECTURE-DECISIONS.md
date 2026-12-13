# Architecture decisions

Status: **Owner-approved baseline; future implementation remains subject to milestone review.**

These decisions define product semantics and constraints. They do not mean the corresponding features or schema have been implemented. Implementation details below are requirements for future design work, not permission to change source, schema, production data, or infrastructure.

## AD-001 — Historical timezone semantics

- **Status:** Partially superseded by AD-010. Its UTC storage and historical local-date preservation principles remain; configurable account-timezone precedence is superseded.
- **Original requirement:** Preserve historical dates and capture the applicable timezone where local calendar attribution matters. Store actual instants in UTC. The original configurable account-timezone precedence is superseded by AD-010.
- **Context:** Re-bucketing old water, task, sleep, habit, or timetable data after a timezone change would silently change its historical meaning.
- **Consequences:** Shared date/time utilities must distinguish UTC instants, local dates, and local wall-clock recurrence values. Do not silently reinterpret old records using the current setting.
- **Affected modules:** Tasks, Timetable, Water, Sleep, Habits, Calendar, Workouts, Yoga, Dashboard, Reminders.
- **Future requirements:** Preserve the fixed Asia/Colombo local date for records whose daily attribution must remain stable. DST ambiguity controls are unnecessary for this fixed zone.
- **Outstanding (superseded):** Original-zone presentation and configurable timezone precedence no longer apply under AD-010; exact date storage remains subject to M6 schema approval.
- **Approval boundary:** Existing schema changes, any backfill, and database testing require separate approval. Do not guess historical timezone provenance.

## AD-002 — Prospective timetable definition changes

- **Status:** Approved.
- **Requirement:** Preserve recorded occurrences; edits to recurring definitions apply prospectively and do not rewrite recorded historical outcomes.
- **Context:** A recurring definition is not a completed daily occurrence.
- **Consequences:** Future design must distinguish Routine definitions, Routine versions, planned occurrences, actual execution, and recorded outcomes. Existing `RoutineVersion`, `RoutineOccurrence`, and `RoutineException` require implementation review before reuse.
- **Affected modules:** Timetable, Calendar, Habits, Workouts, Yoga, Dashboard, Reminders.
- **Future requirements:** Preserve immutable effective history and use explicit occurrence identity for exceptions, reschedules, and outcomes.
- **Outstanding:** Same-day effective-time rules and the division between on-demand occurrence expansion and persisted snapshots.
- **Approval boundary:** No schema or recurrence implementation is included in A03; database and deployment operations require separate approval.

## AD-003 — Missed task recovery

- **Status:** Approved.
- **Requirement:** Preserve the original missed outcome and create a linked recovery task when rescheduling a missed task. The recovery task must not overwrite the original outcome.
- **Context:** Reopening or changing a task's deadline in place can erase the fact that its original schedule was missed.
- **Consequences:** Future task recovery needs durable outcome history and a typed relationship between original and recovery task. Do not add a general activity audit log.
- **Affected modules:** Tasks, shared recovery views, Calendar, Dashboard.
- **Future requirements:** Define reason/notes, recovery completion, archive, and explicit correction behavior.
- **Outstanding:** Exact additive schema and API shape.
- **Approval boundary:** Schema design, migrations, data backfill, and database-backed tests require separate approval.

## AD-004 — Historical record deletion

- **Status:** Approved.
- **Requirement:** Archive completed and missed records by default. Permanent deletion is explicit, confirmed, and constrained by referential integrity. Do not automatically delete personal tracking records.
- **Context:** Historical outcomes are part of the product's value and may be referenced by recovery or analytics.
- **Consequences:** Future delete flows must distinguish archive from permanent deletion and retain related history safely.
- **Affected modules:** Tasks, Timetable, Calendar, Habits, Water, Sleep, Workouts, Yoga, Knowledge Base.
- **Future requirements:** Define which incomplete records can be deleted and how referenced records are handled.
- **Outstanding:** Module-specific retention and relationship constraints.
- **Approval boundary:** No existing model or record is removed by this decision. Schema changes and production deletion require separate approval.

## AD-005 — Habit streak semantics

- **Status:** Approved.
- **Requirement:** Completed scheduled occurrences contribute to streaks; missed scheduled occurrences break streaks; excused skipped occurrences pause streaks; unscheduled days are ignored.
- **Context:** Streaks must be calculated against the schedule that applied to each date, not every calendar day.
- **Consequences:** Streak calculations depend on dated recurrence and explicit outcome semantics. A missing check-in must not be silently treated as a missed outcome before its due cutoff is defined.
- **Affected modules:** Habits, Calendar, Dashboard, shared recurrence.
- **Future requirements:** Define cutoff behavior, partial completion, schedule edits, and display of paused streaks.
- **Outstanding:** Edge cases are reserved for Habit Tracker design.
- **Approval boundary:** No streak implementation is part of A03.

## AD-006 — Water Tracker release scope

- **Status:** Approved requirement; source implementation and isolated M6.3 PostgreSQL verification are complete. Production migration and deployment were completed in M6.4; owner-reported authenticated browser acceptance passed on 2026-12-13.
- **Requirement:** M6 includes manual logging, actual drinking time, mL amounts, multiple daily entries, editing and confirmed deletion, fixed quick-add and custom amounts, configurable daily goals, historical goal preservation, daily totals, progress, remaining amount, historical date selection, and explicit no-goal behavior. Weekly/monthly analytics are optional for initial release unless separately approved.
- **Context:** M6 source adds entry CRUD, quick-add, goal management and progress; M6.3 separately verified its additive migration and real PostgreSQL behavior in dedicated test resources.
- **Consequences:** M6 source includes entry CRUD, quick-add/custom entry, daily goal management and progress. Isolated PostgreSQL verification does not establish production migration or release readiness.
- **Affected modules:** Water, Settings, Dashboard.
- **Future requirements:** M6.4 production migration and deployment are complete under the separately approved release authorization.
- **Outstanding:** None for the approved M6 source scope. Quick-add uses the fixed 150/250/500 mL presets; custom entry amounts are entered per log.
- **Approval boundary:** The owner explicitly authorized M6 source/schema preparation and database-free verification. Migration execution, database access and deployment remain separately gated.

## AD-007 — Login and device privacy

- **Status:** Approved.
- **Requirement:** Use verified source IPs, browser and OS labels, session identifiers, login and last-activity timestamps, expiry, and manual session revocation. Do not use invasive browser fingerprinting or present proxy addresses as verified client IPs.
- **Context:** The application is single-owner and internet-accessible; authentication security remains necessary, while ordinary personal activity is not a surveillance target.
- **Consequences:** Device labels should be privacy-preserving; user-agent parsing is best effort. Proxy trust requires a verified, narrow boundary and sanitized headers.
- **Affected modules:** Authentication, Security Settings, deployment boundary.
- **Future requirements:** Verify the source IP path before displaying a client IP; otherwise omit it or label the observed proxy address accurately. Preserve secure single-owner authentication.
- **Outstanding:** Session UI details and retention presentation.
- **Approval boundary:** No proxy, Caddy, firewall, session, or retention operations are authorized here.

## AD-008 — Database testing authorization

- **Status:** Approved constraint; M6.3 was explicitly authorized and completed in isolated test resources.
- **Requirement:** Production database access and database-backed testing are prohibited unless separately approved. Each isolated database test requires explicit owner approval; the owner specifically approved M6.3, which completed in disposable test resources.
- **Context:** This checkpoint is documentation, scoped frontend corrections, and database-free verification.
- **Consequences:** Use database-free tests by default. Only the explicitly approved isolated integration checkpoint may create temporary PostgreSQL resources; never use production data.
- **Affected modules:** All modules and verification processes.
- **Future requirements:** Prepare scenarios and isolation checks before requesting a separate approval.
- **Outstanding:** Separate approval and scope for any future database test run.
- **Approval boundary:** Explicit approval is required before creating a database, container, network, volume, or synthetic database records.

## AD-009 — Excluded product scope

- **Status:** Approved exclusion.
- **Requirement:** No Meal Tracker, meal logging, calorie/nutrition tracking, food database, or meal reminders. Also exclude multi-user administration, public registration, roles/permissions management, social features, third-party analytics, general-purpose activity audit logs, and unnecessary enterprise infrastructure. Necessary authentication/session security events remain in scope.
- **Context:** SatHSec-Zen is a private, single-owner life-management system.
- **Consequences:** Keep module models and interfaces domain-owned; do not introduce enterprise or social features without a new owner decision.
- **Affected modules:** Product scope, schema, API, UI, operations.
- **Future requirements:** Keep security events narrowly scoped to authentication and session security.
- **Outstanding:** None for this checkpoint.
- **Approval boundary:** New excluded functionality requires an explicit scope change.

## AD-010 — Fixed application timezone

- **Status:** Owner-approved; Water uses this policy and M7 adds shared fixed-zone/calendar helpers. Existing Task and Timetable consumers still require M8 alignment. It supersedes AD-001's configurable account-timezone behavior.
- **Requirement:** Use `Asia/Colombo` as the fixed application timezone across modules. Store actual instants in UTC; interpret user-entered dates and times and daily boundaries in Asia/Colombo; preserve historical local calendar dates. Do not expose timezone switching, timezone filters, DST ambiguity controls, separate timezone goal histories, WaterGoalState, or persistent date high-water tracking.
- **Context:** The owner is the single user and always uses Sri Lanka time; configurable multi-timezone behavior adds unnecessary complexity.
- **Consequences:** Water uses the fixed zone and stores its attributed local date. Shared pure calendar/date-time helpers are available in M7; existing Task and Timetable configurable behavior is intentionally unchanged pending M8.
- **Affected modules:** Water and future Tasks, Timetable, Sleep, Calendar, Habits, Workouts, Yoga, Dashboard, and Reminders. This checkpoint does not redesign unrelated module implementations.
- **Future implementation requirements:** Keep UTC timestamps, calculate local days at Sri Lanka midnight, preserve captured local dates where required, and provide explicit owner confirmation for unresolved legacy attribution.
- **Approval boundary:** M7 added no schema or migration. Future schema changes, database access, backfills, and deployments require their own authorization; database testing remains separately gated by AD-008.

## Approved architecture direction

Use a modular monolith, PostgreSQL, domain-owned models, shared date/time utilities, and shared recurrence/lifecycle conventions. Keep strong module-specific foreign keys. Represent definitions, planned occurrences, actual execution, outcomes, and recovery relationships as distinct concepts where a module needs them. Calendar and dashboard should aggregate canonical module records rather than duplicate them. This is a direction for future design, not an implemented schema.

Do not introduce a universal polymorphic activity table, a general activity audit log, additional databases, microservices, queues, or schedulers without a concrete requirement and separate review.

## A03 finding status

This status records source/doc corrections only; it does not claim production deployment or close unresolved architectural and operational work.

| Original finding | A03 status |
|---|---|
| A01-H01 | Open. Task history and linked recovery require future design/schema work under AD-003/004. |
| A01-H02 | Open. Occurrence tracking and prospective timetable versioning require future design/schema work under AD-002. |
| A01-H03 | Documentation predicate corrected to `occurred_at`; any retention operation remains blocked on separate approval, and historical execution is unverified. |
| A01-M01 | M6 Water source, isolated PostgreSQL verification, production migration/deployment, and owner-reported browser acceptance are complete. |
| A01-M02 | M6.3 isolated PostgreSQL verification completed under explicit approval; future database-backed tests remain separately gated under AD-008. |
| A01-M03 | Archived timetable definitions remain visible and read-only; the correction was included in the deployed M6 frontend. |
| A01-M04 | Open; dashboard work is planned for M15. |
| A01-M05 | Open; settings and reminders are future work (M16/M17). |
| A01-M06 | Partially addressed: M7 provides shared calendar/time helpers and Water uses fixed Colombo attribution. Task and Timetable consumers remain for M8. |
| A01-M07 | Open; source IP is not claimed verified until the proxy boundary is verified (M16/operations review). |
| A01-M08 | Open; owner-facing session/security history is future M16 work. |
| A01-L01 | Open/low; reproduce dependency-tree state only in an approved disposable environment. |
| A01-L02 | Open/low; Prisma generation reproducibility remains unverified. |
| A01-L03 | Open/low; evaluate mutation response race in approved database tests. |
| A01-L04 | Open/low; no automated cleanup is approved; retention remains manual and gated. |
| A01-L05 | Open/low; review the timetable result cap if usage evidence justifies it. |
| A01-I01 | Informational; historical runtime observation only. |
| A01-I02 | Informational; bundle observation only. |
| A01-I03 | Informational; excluded models/features remain out of scope. |
| A01-I04 | Informational; audit artifacts remain preserved. |

## M8 implementation status (2026-12-13)

M7 was locally committed at `c56be26100cfb168af6325d93f0aeaecbc71ffd0`. M8 source implementation and database-free verification are complete: 80 backend, 65 frontend and 37 operations tests pass. Source work adds task outcome snapshots and correction links, task recovery links/archive metadata, and timetable occurrence snapshots/actual-time fields in one additive sixth migration. No M8 migration has run; PostgreSQL constraints/concurrency remain unverified. M8 does not change the approved AD-001–AD-010 product meanings. Timetable outcome corrections currently replace the occurrence's active outcome after explicit confirmation; there is no separate immutable correction-history model in this schema.
