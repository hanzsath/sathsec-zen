# Authentication operations

These procedures are for the private SatHSec-Zen server. Migration `20261126120000_auth_session_controls` is applied, and the M2 API is running. No owner account has been created automatically.

## Owner account bootstrap

From `/var/www/sathsec/sathsec-zen`, with the dedicated DB healthy and M2 deployed:

```sh
npm run auth:bootstrap
```

The command starts a temporary container on the private Podman network. It prompts for a 3–80 character username and asks for the password twice without echo. Passwords must be at least 12 Unicode code points and at most 1024 UTF-8 bytes. Spaces and Unicode are accepted. It uses Argon2id and the app DB role. PostgreSQL uniqueness and the transaction prevent concurrent duplicate owner creation. The command reports success or that the account already exists; it never prints a password. Do not pass credentials in command-line arguments or environment variables.

## Start and sign in

The frontend development server is started independently with `npm run dev:frontend`; it binds to `127.0.0.1:5174` and proxies `/api` to the API at `127.0.0.1:4310`. From a client machine, use `ssh -N -L 5174:127.0.0.1:5174 <server-user>@<server-host>`, then open `http://localhost:5174/login`. Do not bind Vite/API to a public interface. The login endpoint has no public registration or reset links.

## Session behavior

Session idle timeout defaults to 24 hours; absolute lifetime defaults to seven days. Activity timestamps are written at most every ten minutes. Sessions can coexist across devices. Authenticated `/auth/sessions` lists user-agent and timestamps (not tokens). Revoke a session, revoke other sessions, or revoke all from the API; password change also revokes every session and requires a fresh login. The UI currently exposes sign-out; session management endpoints are ready for the later Settings UI.

## Password change and recovery

Password change is authenticated at `POST /api/v1/auth/password/change`, and requires current password, new password, confirmation, Origin and CSRF header. It revokes every session after updating the hash.

For authorized server-side recovery, run:

```sh
npm run auth:recover
```

The CLI prompts for the existing owner username and a new password twice without echo. It changes the hash transactionally, revokes all sessions, clears temporary login restrictions and records a safe event. It cannot create an account and does not reveal the prior password. Do not run it as a test against a real owner account.

## Rate limits and lockout recovery

Five failures in a 15-minute window temporarily restrict the account identity and direct socket peer IP for 15 minutes. An IP restriction rejects every login from that peer before Argon2 work. During an account-only restriction, the candidate password is still checked: a correct owner password succeeds and clears the account and current-IP rows; a wrong password receives 429. This reduces denial-of-service lockout but means an attacker who can distribute requests across source IPs can continue guessing during cooldown. A process-local 20 requests/minute limiter and bounded Argon2 queue (2 concurrent, up to 8 waiting) add resource limits; the request limiter and queue reset on API restart and neither is a distributed edge limiter. Persistent account/IP failure rows survive API restarts; CLI recovery clears temporary login-attempt rows. Failed attempts store hashed identifiers, not raw IPs or passwords. Unknown and wrong usernames use the same 401 contract and Argon2 work path, but no formal statistical timing test has been run.

## CSRF and origin configuration

Unsafe requests require an exact `Origin` in `TRUSTED_ORIGINS`, a matching `sathsec_zen_csrf` cookie and `X-CSRF-Token` header; authenticated requests also require a match with the session's CSRF hash. The SPA holds the token only in memory. Do not add wildcard CORS. Development uses the same-origin Vite proxy and `http://localhost:5174` allowlist.

Production must explicitly set comma-separated HTTPS origins and `COOKIE_SECURE=true`; API startup rejects insecure production configuration. Session cookies are HttpOnly, host-only, `Path=/`, Secure in production and SameSite=Lax. The CSRF cookie is host-only, Strict and readable by the SPA. Both are cleared on logout/revocation where applicable.

Express proxy trust is disabled. Before future Caddy deployment, establish the container peer address and configure only that trusted address/CIDR; arbitrary `X-Forwarded-For` is ignored.

Behind the current host Vite proxy, the API sees the Vite process/host-side socket peer rather than each browser's remote address. When requests pass through the loopback API endpoint, individual remote clients are therefore not distinguishable by this IP control. Keep the API loopback-only. For future Caddy, use a private container network and set Express `trust proxy` only to the exact Caddy container address (or a narrowly scoped dedicated proxy subnet); firewall/network-isolate that address, configure Caddy to replace rather than append untrusted forwarded headers, and never trust arbitrary client-supplied `X-Forwarded-For`.

## Troubleshooting

- **Bootstrap says account exists:** no second account can be created. Use `npm run auth:recover` from the authorized server environment.
- **Sign-in is throttled:** wait 15 minutes after failed attempts or use authorized CLI password recovery if access must be restored.
- **CSRF/origin rejection:** open the exact trusted frontend origin, reload to obtain a fresh CSRF token, and avoid direct cross-origin API calls.
- **Cookie missing in production:** confirm HTTPS, `COOKIE_SECURE=true`, the trusted origin and that the browser is using the same host that issued the host-only cookie.
- **Readiness unavailable:** check `podman ps` and safe API/DB health; do not print secret mounts or connection strings.
- **Schema mismatch:** check the approved migration status with `npm run db:status`. Do not use `migrate reset` or `db push`.

Security events should be retained for 365 days and older rows removed during reviewed maintenance. Automated retention and a UI for session management are not included yet.

## Verification and rollback

The M2 migration was applied using the one-shot migration service. The fresh pre-migration custom-format archive is under the ignored `backups/` directory; its checksum and `pg_restore --list` were verified. The prior API image is retained as `localhost/sathsec-zen-backend:m1-rollback`.

If an application rollback is needed, tag that retained image as `localhost/sathsec-zen-backend:dev` and recreate only the backend with a method that does not recreate dependencies. The current Podman Compose 1.0.6 `up --no-deps --force-recreate backend` unexpectedly recreated the DB container too; do not repeat it for rollback. Use a reviewed direct `podman run`/container replacement procedure or a Compose override that keeps the DB service outside the operation. The additive migration is not automatically reversed by an M1 API rollback. The M1 API can leave the added columns/tables unused; do not drop schema or restore the archive over the live database without separate explicit approval.

The API and database-backed tests have not created an owner or test rows. Unit/mocked tests pass. DB integration testing remains pending approval for a separate temporary PostgreSQL environment. A shared browser-control tool was unavailable, so visual desktop/mobile rendering and keyboard operation have not been directly observed; source, responsive CSS, app HTML delivery and automated tests were checked.
