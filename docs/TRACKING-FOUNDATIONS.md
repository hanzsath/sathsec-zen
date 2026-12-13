# Shared tracking foundations (M7)

## Date and time

The fixed application timezone is `Asia/Colombo` (AD-010). Store actual instants in UTC; use Sri Lankan local dates for daily attribution and calendar navigation. `backend/src/shared/tracking-time.ts` provides strict calendar-date/time parsing, UTC date values, calendar arithmetic/comparison, Monday-first week boundaries, zone conversion, and fixed Colombo date/time and day-boundary helpers. It does not consult the host timezone.

Tasks and Timetable still have existing configurable account-timezone behavior in their reporting and deadline paths. M7 keeps those behaviors unchanged; M8 must align them to the fixed policy without changing already recorded historical meaning. Water already uses fixed Colombo attribution and stored `localDate`; M7 reuses the shared pure functions without regrouping stored records.

Use the shared helpers for new code when their semantics fit. Keep UTC instants, date-only values, and local wall-clock schedule values distinct. Calendar week helpers are Monday-first and expose both week boundaries. Do not expose timezone switching or add multi-timezone infrastructure.

## Outcome and history conventions

Shared concepts for future modules are **planned**, **completed**, **missed**, **skipped**, **cancelled**, and **excused** where relevant. These are vocabulary, not a universal enum or state machine; preserve existing Task and Timetable domain statuses.

Keep a planned activity, its actual execution, and its recorded outcome conceptually separate where the domain needs all three. Rescheduling must not erase a completed or missed historical outcome. A recovery activity should link to the original missed activity. Recurring definition edits apply prospectively to recorded occurrences. Archive historical records by default where appropriate; permanent deletion must be explicit and respect relationships. Water measurement deletion remains confirmed deletion under its existing domain behavior.

Do not add a universal activity table or general-purpose activity audit log. Future modules keep domain-owned models and strong relationships.

## Validation and concurrency

Use strict date and time validation and bounded positive integer inputs at API boundaries. Keep error responses stable and avoid exposing database errors. Use the existing concurrency pattern appropriate to each model: Task, Timetable, and Water-entry edits use `updatedAt` preconditions; Water goal rows use an integer revision. Do not force a single generic concurrency framework onto all modules.

## Future practice tracking (M9)

Exercise and Yoga templates must remain distinguishable from actual sessions. Preserve planned values when a template changes and record actual results independently. For example, a push-up plan of 8, 6, 4 repetitions may have actual sets of 8, 6, 1 and actual rest intervals of 5 and 20 seconds; the plan remains intact. Yoga should support manually defined poses, planned and actual holds, rest intervals, and optional manually entered video links. These are future requirements only; M7 adds no practice models, APIs, or pages.

## Scope and next work

M7 adds no schema, migration, frontend page, or database operation. It is source-verified but has not been separately deployed or PostgreSQL integration-tested. M8 remains responsible for task outcome history/recovery, timetable occurrence execution, and alignment of existing Task/Timetable timezone behavior. Meal Tracker remains excluded.
