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
| `GET /auth/sessions` | Session | Returns active session metadata, marks the current session, excludes token/hash fields. |
| `DELETE /auth/sessions/:id` | Session + Origin and CSRF | Revokes a session belonging to the owner; returns `204`. Deleting the current one also clears cookies. |
| `POST /auth/sessions/revoke-others` | Session + Origin and CSRF | Revokes all other sessions; returns `{revoked}`. |
| `POST /auth/sessions/revoke-all` | Session + Origin and CSRF | Revokes all sessions and clears cookies; returns `{revoked}`. |

All unsafe requests require an exact allowlisted `Origin`, reject `Sec-Fetch-Site: cross-site`, and send `X-CSRF-Token` matching the host-only CSRF cookie. Authenticated requests also compare its SHA-256 digest with the current session’s stored CSRF hash. Login uses the pre-login double-submit token plus Origin validation to prevent login CSRF. No wildcard credentialed CORS is enabled.

Failed login credentials are intentionally indistinguishable for unknown usernames and incorrect passwords. Five failures per 15-minute window create 15-minute account and direct-peer-IP restrictions. A restricted IP is rejected before password verification; an account-only restriction still verifies a candidate so the valid owner password can succeed. A wrong password during account cooldown gets `429`; success clears the account/current-IP rows. A process-local limit also returns `429` after 20 requests/minute per observed peer. Error messages do not disclose account existence. See the security document for distributed-source and proxy-address limitations.

The currently deployed auth routes are live, but no owner account exists. Bootstrap locally with interactive `npm run auth:bootstrap`; do not submit passwords to API endpoints or chat.

## Planned feature routes

The following product routes are not implemented in M2; when added, they inherit authentication from the `/api/v1` catch-all guard:

| Area | Planned routes |
|---|---|
| Dashboard | `GET /dashboard?date=YYYY-MM-DD` |
| Tasks and categories | `/tasks`, `/categories` and item/status operations |
| Timetable | `/timetable/routines`, `/timetable/week`, `/timetable/day`, occurrence status and exceptions |
| Water and sleep | `/water/*`, `/sleep/*` entries, summaries, goals and history |
| Notifications | `/notifications` and preference/read/dismiss operations |
| Settings and exports | `/settings`, `/exports/json`, and module CSV exports |

Zod validates request bodies. Feature work will add bounded list pagination, stable sorting and response schemas alongside each module.
