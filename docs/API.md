# REST API proposal

Base path: `/api/v1`. JSON requests/responses; same-origin cookie auth. All protected endpoints require a valid server-side session and CSRF checks for unsafe methods. Use ISO 8601 timestamps with offsets or `Z`; local date fields use `YYYY-MM-DD`; wall-clock values use `HH:mm`. Paginate history/list endpoints with bounded `limit` and cursor or stable offset semantics. Consistent error shape:

```json
{"error":{"code":"VALIDATION_ERROR","message":"Request is invalid","details":[]}}
```

Do not return stack traces or secret configuration. `401` unauthenticated, `403` forbidden/CSRF, `404` missing, `409` conflict, `422` invalid input, `429` throttled.

## Routes

| Area | Routes (initial proposal) |
|---|---|
| Health | `GET /health/live`, `GET /health/ready` (readiness checks DB without exposing details) |
| Auth | `GET /auth/csrf`, `GET /auth/session`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/password` |
| Dashboard | `GET /dashboard?date=YYYY-MM-DD` |
| Tasks | `GET/POST /tasks`; `GET/PATCH/DELETE /tasks/:id`; `POST /tasks/:id/complete`, `/reopen`, `/miss` |
| Categories | `GET/POST /categories`; `PATCH/DELETE /categories/:id` (delete means deactivate when referenced) |
| Timetable | `GET/POST /timetable/routines`; `GET/PATCH /timetable/routines/:id`; `POST /timetable/routines/:id/disable`; `GET /timetable/week?date=`; `GET /timetable/day?date=`; `POST /timetable/occurrences/:id/status`; `POST /timetable/routines/:id/exceptions`; future-effective version update endpoint |
| Water | `GET/POST /water/entries`; `PATCH/DELETE /water/entries/:id`; `GET /water/summary?date=`; `GET /water/history?from=&to=&bucket=week|month`; `GET/PUT /water/goals` |
| Sleep | `GET/POST /sleep/entries`; `GET/PATCH/DELETE /sleep/entries/:id`; `GET /sleep/summary?date=`; `GET /sleep/history?from=&to=&bucket=week|month`; `GET/PUT /sleep/goals` |
| Notifications | `GET /notifications`; `POST /notifications/:id/read`; `POST /notifications/read-all`; `POST /notifications/:id/dismiss`; `GET/PUT /notifications/preferences` |
| Settings | `GET/PATCH /settings`; `GET /settings/sessions`; `DELETE /settings/sessions/:id`; `POST /settings/sessions/revoke-others`; `POST /settings/sessions/revoke-all` |
| Exports | `GET /exports/json`; `GET /exports/tasks.csv`, `/exports/water.csv`, `/exports/sleep.csv` |

## Contract rules

Zod schemas validate all input, including enum values, date ranges, limits and cross-field constraints. Create endpoints return `201`; updates `200`; deletes/status commands `204` or canonical `200`. List responses include `items` and pagination metadata. Search/filter/sort parameters are allowlisted; never interpolate user strings into SQL. Duplicate occurrence generation and notification creation must be idempotent. Data-changing operations use transactions when multiple records must move together.

## Decisions for M1

Finalize exact response envelopes and pagination after scaffolding. Confirm CSRF bootstrap mechanics, timetable version update command shape, and CSV column/date conventions. Health readiness is internal and should not disclose database host, credentials or stack details.
