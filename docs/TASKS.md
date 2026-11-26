# Task module (M4)

## Behavior

Tasks have a required title (1–240 characters), optional description (up to 10,000 characters), optional category, priority (`LOW`, `MEDIUM`, `HIGH`), and optional local-date deadline. New tasks begin `PENDING`. Pending tasks may become `COMPLETED` or `MISSED`; completed and missed tasks may be reopened to pending. Completion sets `completedAt`; reopening clears it. Overdue is computed at response/query time only for pending tasks whose deadline instant is before now. The system does not automatically mark tasks missed. Tasks without deadlines are never overdue.

The shared schema also contains `CANCELLED`. M4 does not create that state, but existing cancelled tasks remain visible and filterable, can be reopened, edited or deleted, and count separately in summaries.

`deadlineDate` represents a calendar date in the account timezone, default `Asia/Colombo`. The service stores the end of that local day as a UTC `timestamptz` and converts it back to `YYYY-MM-DD` in responses. A timezone change can therefore change the local date representation of historical instants; settings/timezone history is not yet available. Today and upcoming are deadline-based views (there is no scheduled-date editor in this milestone).

## Data and concurrency

M4 reuses the existing `Task` and `Category` tables, enums, constraints, and indexes. No Prisma schema change or migration is required. All queries scope by authenticated `accountId`; the API never trusts a client owner ID. Category deactivation retains historical references. Task updates require the previously-read `updatedAt` value as `expectedUpdatedAt`; stale mutations receive `409 TASK_CHANGED`.

The four category starter ideas (`Personal`, `Work`, `Learning`, `Health`) are suggestions, not seeded records. They are inserted only if the owner explicitly chooses one. No default task/category seeding runs automatically.

## API overview

See [`API.md`](API.md#tasks-and-categories-m4) for contracts. Task lists use `GET /api/v1/tasks` with bounded page/pageSize, text search across title and description, status, priority, category, named view and stable sort. Summary counts are available at `/api/v1/tasks/summary`. Unsafe task/category requests require authenticated session, exact trusted Origin and CSRF validation.

## Verification

Task unit tests use mocked Prisma repositories and synthetic records. A separate, approved PostgreSQL integration environment has also run **12/12 tests successfully**. It used container `sathsec-zen-tasks-it-db`, database `sathsec_zen_tasks_it`, private network `sathsec-zen-tasks-it-net`, volume `sathsec-zen-tasks-it-pgdata`, and separate temporary admin/runtime/migration credentials. Before migrations and again before test setup writes, the runner checked the exact host/database/role/port, database comment marker, zero-record state and restricted runtime privileges. Only the three existing migrations were applied to that temporary database. Tests covered task lifecycle and authorization, database constraints, safe handling of an internal database error, deadline conversion and views, search/filter/pagination, category behavior, rollback, summary consistency, and concurrent edits/deletes/category assignment. The temporary container, network, volume, runner image and credential files were removed by exact names/IDs after the passing run. No records in the main database were read or written, and no main migration was applied.

The M4 API image is deployed. Liveness/readiness and unauthenticated access checks passed; the frontend development route responded successfully. These checks did not create a session or access owner task/category data. The owner reports that the application works at `https://zen.sath-holdings.com` without observed browser errors. No individual viewport, interaction, or accessibility scenarios are inferred from that report.

The integration run command is `npm run tasks:integration:test -- --approved`; without `--approved` it performs a dry run. The test code fails closed unless `ZEN_TASKS_IT_APPROVED=yes`, `NODE_ENV=test`, the exact temporary database host/name/runtime role/port are set, the database marker matches, no owner/task/category/auth records exist, and the app role lacks database/schema creation and migration-table access. Never point this runner at the main database.

## Browser verification checklist

- Open `/tasks` while signed in and confirm the task page loads with no fabricated records.
- Check 360px/390px mobile, 768px tablet, 1024px, 1366px, and 1920px layouts for overflow and readable controls.
- Search title and description; try Today, Upcoming, Overdue, Completed, and Missed views and filters.
- Create/edit a task with no deadline and with a local date deadline; confirm dates display as selected.
- Complete, mark missed, reopen, and confirm completion timestamp behavior through the interface.
- Open task actions and confirm delete requires an explicit confirmation.
- Create a suggested category, rename it, and deactivate it; verify existing task category history remains visible.
- Test keyboard-only navigation, visible focus, labels, Escape/cancel behavior, loading/error/retry states, and session expiry.
- Verify a failed request does not create duplicate tasks; inspect browser console for errors.

These steps have not yet been manually performed for M4. Automated frontend tests use mocks.
