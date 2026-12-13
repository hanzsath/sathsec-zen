# Security model

SatHSec-Zen has one owner. The Express API is the authorization boundary; PostgreSQL is only reachable over the dedicated internal Podman network. The runtime API and administrative CLI use the non-superuser app role. Prisma migrations use a separate one-shot image and credential. Neither the runtime API nor auth-admin receives the PostgreSQL bootstrap or migration credential.

## Owner account

There is no registration route. The interactive `npm run auth:bootstrap` command is available only from the server workspace and creates the owner inside a transaction. `accounts.singleton_key = 1` is unique and constrained in PostgreSQL, so concurrent bootstrap attempts cannot insert a second account. Password recovery is a separate interactive CLI action; it changes the existing owner only, revokes all sessions and clears temporary login throttles.

Usernames are trimmed, lowercased and limited to 3–80 ASCII letters, digits, dots, underscores and hyphens. Passwords preserve spaces and Unicode; require at least 12 Unicode code points, allow longer inputs, and reject inputs above 1024 UTF-8 bytes. No composition rules or silent truncation are used.

Passwords use Argon2id with a unique library-generated salt, 19,456 KiB memory, two iterations, one lane and 32-byte output. These meet OWASP’s current minimum Argon2id recommendation. Hash parameters are checked at login and upgraded after successful verification when policy changes. Password hashing and verification have a bounded process-local concurrency queue to limit memory pressure. [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

## Sessions and cookies

The API creates 32-byte cryptographically random base64url tokens. PostgreSQL stores only their SHA-256 digests. A session has a 24-hour sliding idle expiry and a seven-day absolute expiry by default; both values are validated environment settings. Activity is written at most once per ten minutes. Expired and revoked sessions are rejected. Simultaneous sessions are supported. Password change/recovery revokes all sessions; logout and session-management endpoints revoke selected sessions.

The cookie is `sathsec_zen_session`, HttpOnly, host-only (no `Domain`), `Path=/`, `SameSite=Lax`, and expires no later than the absolute session expiry. HTTPS production forces Secure and refuses configuration unless `COOKIE_SECURE=true` and explicit trusted HTTPS origins are configured. Local development uses HTTP without Secure and must stay loopback-only. The separate `sathsec_zen_csrf` cookie is host-only and `SameSite=Strict`; the 256-bit CSRF value is held in frontend memory and bound by its hash to an authenticated session. Tokens are never stored in localStorage/sessionStorage.

## Origin, CSRF and proxy behavior

Unsafe API requests require an exact origin in `TRUSTED_ORIGINS`, reject `Sec-Fetch-Site: cross-site`, and require a matching CSRF cookie and `X-CSRF-Token` header. For authenticated requests the token hash must also match the session. Login has a pre-auth double-submit token and origin validation. CORS is disabled. Vite proxies `/api` same-origin in development.

Express `trust proxy` remains disabled. Client IP throttling uses the direct socket peer and ignores arbitrary forwarded headers. Before a reverse proxy is introduced, configure only its exact private address/CIDR and verify proxy header handling; do not use blanket `trust proxy=true`.

## Login protections

Both normalized account identity and direct peer IP have persistent hashed throttle keys in `login_attempts`. Five failures in 15 minutes temporarily restrict the matching scopes for 15 minutes. An atomic PostgreSQL upsert and transaction-scoped advisory locks serialize concurrent failures. Either active restriction rejects before Argon2, including a correct owner password, preventing distributed sources from continuing owner-password verification during cooldown. The account cooldown is fixed, does not slide under blocked traffic, and expires automatically; the authorized CLI recovery resets the password and clears restrictions sooner. This trades a temporary owner lockout during attacks for bounded verification attempts and avoids permanent lockout when attack traffic stops. The 20 requests/minute limiter and Argon2 semaphore (2 active, 8 queued by default) are process-local and reset on API restart; persistent DB limits remain. Unknown-account and incorrect-password errors share the same response and Argon2 work path, though formal timing analysis has not been conducted. Account/IP identifiers are hashed in throttle/event metadata; raw IP, password, cookie and token values are not recorded.

## Database and application controls

The app role is not a superuser and cannot create databases, roles or schema objects. It can perform application table DML, including auth records. The migration role is non-superuser and owns schema objects; it is mounted only into a one-shot migration container. PostgreSQL has no published host port. Podman secrets, environment files, logs, backups and generated files are ignored by Git. Helmet headers, request size limits, Zod validation, parameterized Prisma operations and generic centralized errors are enabled. Health endpoints reveal only `ok`/`unavailable`.

M4 task and category operations are scoped by the authenticated account ID from session middleware; clients cannot provide an owner ID. Strict Zod objects reject unknown fields, category IDs are checked for owner and active state, task reads/updates/deletes include owner scope, and category deletion is soft deactivation. Mutations use Origin/CSRF protection and no-store responses. Task descriptions are not logged. Task updates require `expectedUpdatedAt`; conditional updates return a conflict on concurrent edits. No M4 database integration tests were run against the main database.

## Events and retention

Security events cover owner bootstrap, successful/failed login, temporary restrictions, logout, password changes/recovery and session revocation. They retain only account linkage, event name, session identifiers where needed, and hashed account/IP scope keys. Never store passwords, raw tokens, cookies or authorization headers. Retain events for 365 days, then delete older records during reviewed maintenance; expired/revoked sessions and expired login-attempt rows have scoped proposed retention in `docs/operations/AUTH-DATA-RETENTION.md`. Automated retention scheduling is not implemented; historical cleanup execution status is not independently verified in this source review.

Backups contain personal data: keep them mode 0600, encrypted and access-controlled off-host according to a future retention policy. Restore only into a separately approved isolated verification database/container. Never restore into the live database without explicit approval.

## M2 deployment and verification boundary

Migration `20261126120000_auth_session_controls` is applied. Its changes are additive: session CSRF/absolute-expiry columns, expiry checks, and the indexed `login_attempts` table. The API runtime has only the app secret; it has no Prisma CLI, migration secret, or bootstrap secret. Verification confirmed both DB roles are non-superusers without CREATEDB/CREATEROLE, the app cannot create schema objects or access `_prisma_migrations`, and public schema CREATE is revoked. No owner account or session exists.

Auth routes send `Cache-Control: no-store` and `Pragma: no-cache`, including auth errors. Live checks returned safe 401/403 responses for missing auth, malformed session cookies, absent/untrusted origins, and missing logout CSRF without creating persistent records. Liveness and readiness passed. No wildcard or credentialed CORS configuration is present. The owner later provisioned the account; account/password state is not repeated in project docs.

The source IP used by auth controls is `request.socket.remoteAddress`; Express proxy trust is off. Behind Vite, remote browser addresses are collapsed to the proxy peer. Before Caddy is used, isolate the backend so clients cannot reach it directly, put Caddy on a private network with a fixed address, trust only that exact proxy, and configure it to replace forwarded headers with the verified client address. Keep cookie Secure enabled over HTTPS and retain exact Origin allowlisting plus session-bound CSRF validation. Arbitrary XFF remains untrusted.

Security event retention is a documented 365-day target only; automated cleanup is not implemented. The isolated PostgreSQL authentication suite passed 15/15 tests; its temporary network/container/volume and credentials were removed after verifying test data cleanup. Backend unit tests passed 21 and frontend tests passed 2. Manual visual/keyboard checks are listed in `docs/operations/BROWSER-VERIFICATION.md` and remain for the owner.
