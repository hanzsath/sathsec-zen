# REST API

Base path: `/api/v1`. JSON requests use same-origin cookies through the Vite proxy. Responses use ISO 8601 instants and the common error shape:

```json
{"error":{"code":"VALIDATION_ERROR","message":"Request validation failed."}}
```

The API does not enable CORS. `GET /health/live` and `GET /health/ready` are public; every other `/api/v1` route is protected by default unless mounted earlier. `401` means no valid session, `403` means origin/CSRF rejection or a current-password error, `404` means no matching route or resource, `422` means invalid input, and `429` means throttling/password work is busy. Production responses never include stack traces or connection details.

## Health

| Method and path | Access | Response |
|---|---|---|
| `GET /health/live` | Public | `{"status":"ok"}` |
| `GET /health/ready` | Public | `{"status":"ok"}` or safe `503 {"status":"unavailable"}` |

## Authentication

Authentication endpoints are under `/auth`. The session token is only in the HttpOnly cookie and never appears in a response body. The separate CSRF token is intentionally returned to in-memory frontend state and mirrored in a host-only Strict cookie.

Every auth response, including errors, carries `Cache-Control: no-store` and `Pragma: no-cache`. Unsafe auth operations reject missing, malformed or untrusted Origin before authentication or mutation. There is no CORS middleware or wildcard CORS policy.

| Method and path | Access | Contract |
|---|---|---|
| `GET /auth/csrf` | Public | Returns `{csrfToken}`. With a valid session, reuses the CSRF cookie when it matches the session hash (safe across tabs), otherwise rotates and stores only its hash. Without a session, establishes a pre-login double-submit token. Sets `sathsec_zen_csrf`. |
| `POST /auth/login` | Public + Origin and CSRF | Body `{username,password}`. On success returns `{account:{id,username,displayName},csrfToken}` and sets the session and rotated CSRF cookies. Invalid credentials always use the same `401` body. |
| `POST /auth/logout` | Origin and CSRF; session optional | Revokes the current session when still valid, clears both cookies even for an expired session, returns `204`. |
| `GET /auth/me` | Session | Returns `{account:{id,username}}`; no hash or session identifiers. |
| `POST /auth/password/change` | Session + Origin and CSRF | Body `{currentPassword,newPassword,confirmPassword}`. Success changes the Argon2id hash, revokes all sessions, clears cookies and returns `204`; sign in again. |
| `GET /auth/sessions` | Session | Returns at most 100 unrevoked, idle-valid and absolute-valid owner sessions with timestamps, approximate browser/OS labels, and a server-context current-session flag. Tokens, hashes and raw User-Agent are excluded. |
| `GET /auth/login-history?limit=20` | Session | Returns up to 50 owner-linked successful, failed and temporarily restricted login events ordered by `occurredAt` then id. Only safe event fields and best-effort browser/OS labels are returned; unknown-account failures are not attributable. |
| `DELETE /auth/sessions/:id` | Session + Origin and CSRF | Revokes another unexpired owner session; returns `204`. The current session returns `409 CURRENT_SESSION`; use `/auth/logout`. |
| `POST /auth/sessions/revoke-others` | Session + Origin and CSRF | Revokes other currently valid sessions while preserving the current session; returns `{revoked}`. |
| `POST /auth/sessions/revoke-all` | Session + Origin and CSRF | Revokes all sessions and clears cookies; returns `{revoked}`. |

All unsafe requests require an exact allowlisted `Origin`, reject `Sec-Fetch-Site: cross-site`, and send `X-CSRF-Token` matching the host-only CSRF cookie. Authenticated requests also compare its SHA-256 digest with the current session’s stored CSRF hash. Login uses the pre-login double-submit token plus Origin validation to prevent login CSRF. No wildcard credentialed CORS is enabled.

Failed login credentials are intentionally indistinguishable for unknown usernames and incorrect passwords. Five failures per 15-minute window create fixed 15-minute account and direct-peer-IP restrictions. Either restriction rejects requests before password verification, including a correct password during account cooldown. The owner can wait for automatic expiry or use authorized server-side recovery, which resets the password and clears temporary restrictions. A process-local limit also returns `429` after 20 requests/minute per observed peer. Error messages do not disclose account existence. See the security document for proxy-address limitations.

The owner account is provisioned interactively with `npm run auth:bootstrap`; do not submit passwords to API endpoints or chat. Current account state is private and is not documented here.

## Tasks and categories (M4)

All task and category endpoints require the owner session. Unsafe requests require the same trusted Origin and session-bound CSRF checks as authentication routes. Responses set `Cache-Control: no-store`. IDs are UUIDs; request objects reject unknown fields. Lists are capped at 100 rows per page (default 20) and page numbers at 10,000.

| Method and path | Contract |
|---|---|
| `GET /tasks` | Query: `q`, `status`, `priority`, `categoryId`, `view`, `sortBy`, `sortOrder`, `page`, `pageSize`. Returns `{items,page,pageSize,total,totalPages}`. |
| `POST /tasks` | `{title,description?,priority?,categoryId?,deadlineDate?}`; returns `201 {task}`. |
| `GET /tasks/:id` | Returns `{task}` scoped to the owner. |
| `PATCH /tasks/:id` | One or more editable fields and required `expectedUpdatedAt`; returns `{task}`. Stale concurrent edits return `409 TASK_CHANGED`. |
| `DELETE /tasks/:id` | `{expectedUpdatedAt}`; returns `204`, with stale edits rejected as `409`. |
| `GET /tasks/summary` | Returns `{summary:{total,pending,completed,missed,cancelled,overdue,dueToday,upcoming}}`. |
| `GET /categories` | Optional `includeInactive=true`; returns `{items,suggested}`. Suggestions are not created until explicitly selected. |
| `POST /categories` | `{name,color?}`; returns `201 {category}`. Names are unique per owner. |
| `PATCH /categories/:id` | Allows name, color or active state; returns `{category}`. |
| `DELETE /categories/:id` | Deactivates the category without deleting task history; returns `204`. |

Priorities are `LOW`, `MEDIUM`, `HIGH`; new task status transitions are Pending→Completed/Missed and Completed/Missed→Pending. The existing database enum also contains `CANCELLED` for compatibility with the approved schema; existing cancelled records are visible, filterable and may be reopened, but M4 does not add a cancellation action. Completion timestamps are set on completion and cleared on reopen. Updates require an `expectedUpdatedAt` optimistic concurrency token. Overdue is derived dynamically for pending tasks with deadlines; overdue tasks remain pending. Tasks without deadlines are never overdue.

`deadlineDate` is a `YYYY-MM-DD` local calendar date in the account timezone (fallback `Asia/Colombo`). The API stores the deadline instant at the final millisecond of that local date in UTC and returns the same local date as `deadlineDate`. Views `today`, `upcoming` and `overdue` constrain status/deadline and take precedence over an explicit status filter. `today` includes deadlines on today's local date; `upcoming` is pending after local day-end; `overdue` is pending before the current instant. Summary `dueToday` and `upcoming` count pending tasks only. All list sorts have deterministic tie breakers.

## Weekly timetable (M5)

Timetable endpoints are owner-session protected and send `Cache-Control: no-store`. Unsafe requests require the same exact Origin and session-bound CSRF controls as task routes. Activity definitions reuse `Routine` and effective-dated `RoutineVersion`; no occurrence rows are generated. Unknown body/query fields are rejected. IDs are UUIDs and edits/deactivation require `expectedUpdatedAt`.

| Method and path | Contract |
|---|---|
| `GET /timetable?date=YYYY-MM-DD&view=week\|day&categoryId=UUID&includeDisabled=true\|false` | Returns `{view,timezone,date,activities,days?,day?,weekStart?,weekEnd?}`. Week is Monday–Sunday. A `day` view returns a chronological agenda. Definitions include disabled activities by default; active occurrences show enabled rows. Historical occurrences before the archive-local-date boundary may include `archived:true` and are read-only. |
| `GET /timetable/summary?date=YYYY-MM-DD&categoryId=UUID` | Returns `{summary:{date,timezone,activitiesToday,activitiesThisWeek,scheduledMinutesToday,scheduledMinutesWeek,scheduledHoursToday,scheduledHoursWeek}}`. Counts are scheduled occurrences across the selected local day/week; wall-clock durations are calculated from enabled definitions effective on each local date. |
| `GET /timetable/current` | Returns `{timezone,date,localTime,current,next}` for the current local date and next enabled occurrence within seven days. |
| `GET /timetable/:id` | Returns `{activity}` for the owner. |
| `POST /timetable` | `{title,description?,weekdays,startTime,endTime,categoryId?,color?,enabled?}`; weekdays are ISO 1=Monday through 7=Sunday; times are local `HH:mm`; returns `201 {activity}`. |
| `PATCH /timetable/:id` | One or more editable fields and required `expectedUpdatedAt`; returns `{activity}`. Stale updates return `409 ACTIVITY_CHANGED`; overlap returns `409 SCHEDULE_OVERLAP`. |
| `DELETE /timetable/:id` | `{expectedUpdatedAt}`; archives with a server timestamp and returns `204`. Repeated archive requests return `204` idempotently. Archived activities are omitted from normal manager, current/future schedule and summary results, and cannot be updated or re-enabled. Historical calendar queries include the routine only before its archive-local-date boundary; routine versions remain intact. |

The archive timestamp is not client-controlled. First-time archive requests require the current `expectedUpdatedAt`; stale requests return `409 ACTIVITY_CHANGED`. Ordinary updates to archived activities return `409 ACTIVITY_ARCHIVED`. The archive timestamp uses the account timezone only to derive the schedule boundary date; persisted timestamp remains UTC.

Supported colors are a fixed palette validated by the API. End time must be later than start time; overnight activities are rejected. Overlap uses half-open intervals, so adjacent activities are allowed. Disabled activities do not conflict; enabling/editing rechecks conflicts. The server resolves the account timezone (fallback `Asia/Colombo`) for local dates; recurring `time` columns remain wall-clock times, not UTC instants. See `TIMETABLE.md` for version and concurrency semantics.

## Water log (M6)

All `/water` routes are owner-session protected and private responses use `Cache-Control: no-store`. Mutations require exact Origin and session-bound CSRF checks. Water uses fixed `Asia/Colombo`, independent of `AppSettings.timezone`; timestamp inputs are ISO datetimes with an explicit offset. The server stores UTC `occurredAt` and derives `localDate`. Amounts/goals are positive whole millilitres from 1 through 10,000. Unknown fields are rejected.

| Method and path | Contract |
|---|---|
| `GET /water?date=YYYY-MM-DD` | Optional date defaults to today in Asia/Colombo. Returns `{date,timezone,entries,totalMl,entryCount,goal,progressPercent,remainingMl,noGoal}`. The canonical total includes entries with stored `localDate` equal to the selected date. Goal is the latest row effective on or before that date, or `null`; percentage is uncapped and remaining is never negative. |
| `GET /water/unresolved?cursor=UUID` | Returns up to 100 owner-scoped legacy entries whose `localDate` is null and a `nextCursor`. These entries are excluded from verified daily totals. |
| `POST /water` | `{amountMl,occurredAt?}`; if omitted, the server records the current instant. The server derives `localDate` in Asia/Colombo and rejects future instants. Returns `201 {entry}`. |
| `PATCH /water/:id` | Requires `{expectedUpdatedAt,amountMl?,occurredAt?}` and at least one editable value. Amount-only edits preserve `occurredAt` and `localDate`. A timestamp edit derives a new local date; stale update returns `409 WATER_ENTRY_CHANGED`. An unresolved legacy entry must be attributed before its time can be changed. |
| `DELETE /water/:id` | Requires `{expectedUpdatedAt}`; returns `204`. Missing entries return `404`; stale entries return `409 WATER_ENTRY_CHANGED`. |
| `POST /water/unresolved/:id/attribute` | `{expectedUpdatedAt,confirmedLocalDate,confirm:true}`. Server recomputes the Colombo date from the preserved UTC instant and requires it to match the confirmed preview. Returns `{entry}`; stale/changed preview returns a safe `409`. |
| `POST /water/goals/today` | `{effectiveDate,goalMl,expectedApplicableGoal,confirmReplacement}`. Server requires `effectiveDate` to equal current Colombo date. Carried-forward goal changes create a new date row; replacing a goal already effective today requires explicit confirmation and matching `{id,effectiveDate,revision}`. Goal writes use revision compare-and-swap; conflicts return safe `409` codes. |

M6 adds nullable `WaterEntry.localDate` for stable daily attribution and `WaterGoalHistory.revision` for goal concurrency. The additive migration is prepared but has not been executed. Null local dates remain in the unresolved section; no default goal is inferred from `AppSettings.defaultWaterGoalMl`. See `WATER.md` for behavior and verification gates.

## Sleep Tracker (M10)

All `/sleep` routes inherit session authentication, private `no-store` headers, and exact-Origin/CSRF checks for mutations. Instants are stored in UTC and local wake dates use fixed `Asia/Colombo`.

| Method and path | Contract |
|---|---|
| `GET /sleep?date=YYYY-MM-DD` | Returns up to 100 owner entries attributed by Colombo wake date, daily main/nap/total minutes, `hasRecords` and the effective goal. Goal progress is null when no entries exist. |
| `GET /sleep/overview` | Returns seven-day history and entries, recorded-day average, latest main sleep, quality, today total and goal. Reads do not create goals. |
| `POST /sleep` | `{type,bedtime,wakeTime,awakeMinutes,quality?,notes?}`. Type is `MAIN` or `NAP`; null awake time remains estimated. Overlapping and future intervals are rejected. |
| `PATCH /sleep/:id` | Requires `expectedUpdatedAt` and at least one editable field. Owner-scoped stale edits return `409 SLEEP_ENTRY_CHANGED`; interval overlap returns `409 SLEEP_OVERLAP`. |
| `DELETE /sleep/:id` | Requires `{expectedUpdatedAt,confirm:true}`; stale entries return a safe conflict. |
| `POST /sleep/goals/today` | `{goalMinutes}` creates or changes the Colombo-effective goal for today; the existing settings default is used until a history row is saved. |

Sleep duration is elapsed time less recorded awake minutes. Null means unknown; zero means recorded no awake time. Main sleep and naps are both attributed to their local wake-up date. Overlap prevention uses a per-account transaction row lock and is an application-level guarantee. The additive ninth migration is prepared, not executed; see `SLEEP-M10.md`.

## Planned feature routes

The following product routes are not implemented in M2; when added, they inherit authentication from the `/api/v1` catch-all guard:

| Area | Planned routes |
|---|---|
| Dashboard | `GET /dashboard?date=YYYY-MM-DD` |
| Timetable | Recurring definitions, dated outcome records, schedule exceptions, projections and M17 in-app reminders are implemented. |
| Water and sleep | Water and Sleep APIs provide entries, goals and history; M17 adds in-app reminder evaluation over those canonical records. |
| Notifications | `/notifications/preferences` GET/PUT, `/notifications/evaluate` POST, bounded `GET /notifications`, and confirmed `POST /notifications/:id/read` or `/dismiss` are implemented. All are authenticated and owner-scoped; unsafe routes require exact Origin and CSRF validation. Evaluation persists only notification rows and is rate-limited. |
| Settings and exports | `/settings`, `/exports/json`, and module CSV exports |

Zod validates request bodies. Feature work will add bounded list pagination, stable sorting and response schemas alongside each module.

## Training (M9 released)

Authenticated `/api/v1/training` routes provide exercise library and plan CRUD/archive/restore, session creation/read/update/finalization, explicit correction and missed-session recovery, filtered history, and per-exercise progress. Unsafe methods retain exact-Origin and CSRF checks; private responses use `no-store`; related records are owner-scoped. Plan and session writes use optimistic `updatedAt` values and transactions. Correction requests include `confirm`, `correctionReason`, expected update time and replacement set changes; recovery requests include confirmation, request key, target Colombo date and source update time. History filters include date range, training type, exercise, plan and status, with bounded cursor pages. See `TRAINING-M9.md` for detailed request behavior. The seventh migration is deployed; isolated PostgreSQL verification passed. The owner reported authenticated browser acceptance PASS; date and individual scenarios were not specified.

## Knowledge Base (M14 source; database migration not executed)

Authenticated routes under `/api/v1/knowledge` provide paginated article search/detail/create/update, favorites, archive/restore, revision list/restore-as-new, category create/move/archive/restore, tags, outgoing links/backlinks and explicit unresolved-link resolution. Image upload and reads use owner-scoped authenticated endpoints; bytes are stored outside the public web root. Import has bounded folder-JSON and ZIP preview/commit routes; exports return portable ZIP archives. Mutations use existing Origin/CSRF checks and private no-store responses. Article/category updates use `updatedAt` preconditions. Request validation, body/upload, file-count and pagination limits are enforced. The eighth migration is prepared but not executed; API routes are not deployable until isolated PostgreSQL verification and a separate release approval. See `KNOWLEDGE-M14.md`.
