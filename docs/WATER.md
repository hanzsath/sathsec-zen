# Water Tracker (M6)

## Time and attribution

Water uses fixed `Asia/Colombo` time under AD-010. The API stores actual instants in UTC and derives a `localDate` on the server. Daily summaries query the authenticated account and stored local date; configurable account timezone settings do not affect Water totals. Sri Lanka midnight begins each selected date.

The current additive schema change adds nullable `WaterEntry.localDate`. New entries receive a date; existing rows remain `NULL` and unresolved until the owner explicitly confirms a preview derived from the original UTC instant. There is no automatic backfill. Unresolved records have their own paginated section and do not enter verified daily totals until attribution.

## Daily entry behavior

- Daily summary shows total, entry count, applicable goal, uncapped percentage, remaining amount, and an explicit no-goal state. Remaining amount is `max(0, goal - total)`.
- Quick-add amounts are 150, 250 and 500 mL. Today’s quick-add records the server’s current instant. For a historical date, quick-add selects the amount and requires a drinking time before submission.
- Custom entries accept positive whole-number amounts from 1 through 10,000 mL. Future drinking instants are rejected.
- Amount-only edits preserve the UTC instant and local date. Time corrections update both `occurredAt` and the derived Colombo date. Changes use the existing `expectedUpdatedAt` concurrency check.
- Deletion is confirmed in the UI and concurrency checked by the API. Water entries are measurement records; no generic archive or activity log is introduced.

## Goal history

Goals are positive whole-number values from 1 through 10,000 mL; this is a software limit, not a medical recommendation. No goal is created automatically. The applicable goal is the latest `WaterGoalHistory` row whose `effectiveDate` is on or before the selected calendar date.

Changing a carried-forward goal creates a row effective today, preserving the earlier row. Replacing a goal already effective today requires explicit confirmation and its expected integer revision. The API updates the goal and increments the revision atomically; duplicate creation, stale revisions, historical dates and stale date confirmations return safe conflicts. `AppSettings.defaultWaterGoalMl` is not treated as historical goal evidence.

## API and security

See [API.md](API.md) for daily summary, entry CRUD, unresolved attribution and today-goal contracts. Existing owner authentication, owner scoping, Origin/CSRF checks and `Cache-Control: no-store` behavior remain in place. Frontend queries invalidate after entry, attribution and goal mutations so affected dates refresh.

## Schema and verification status

The additive migration is `20261213100000_water_local_date_goal_revision`. It adds nullable `water_entries.local_date`, `water_goal_history.revision INTEGER NOT NULL DEFAULT 1` with a positive check, and the `(account_id,local_date,occurred_at)` index. Existing constraints, entry timestamp index, account foreign keys, and unique `(account_id,effective_date)` goal identity remain. M6.3 verified the upgrade and fresh five-migration chain in isolated PostgreSQL 16. M6.4 applied the migration to production after backup and verified five successful migrations, zero unresolved migrations, column types/default/nullability, constraints, indexes, and app-role restrictions. Existing entries were not backfilled; any legacy rows with null `local_date` remain unresolved.

Database-free verification passed 69 backend, 63 frontend and 37 operations tests (169 total). M6.3 additionally passed 9 Water API integration tests against isolated PostgreSQL, including concurrency and transaction rollback. M6.4 verified migration atomicity through an injected pre-COMMIT failure in disposable PostgreSQL; schema changes were absent after failure. Production API liveness/readiness and unauthenticated route behavior passed, and the Water lazy JS/CSS bundles were served with matching checksums. No production Water entries or goals were created. The owner reported authenticated browser acceptance PASS on 2026-12-13 and confirmed all browser tests passed. Individual browser scenarios were not enumerated. Actual backup restoration, host reboot recovery, and database failure recovery remain unverified; M5 API compatibility was verified through health checks only.

Weekly/monthly analytics, reminders and all non-Water modules are outside this M6 checkpoint. Meal Tracker remains excluded.
