# Authentication operations

These procedures are for the private SatHSec-Zen server. Migration `20261126120000_auth_session_controls` is applied, and the M2 API is running. No owner account has been created automatically.

## Owner account bootstrap

From `/var/www/sathsec/sathsec-zen`, with the dedicated DB healthy and M2 deployed:

```sh
npm run auth:bootstrap
```

The command starts a temporary container with explicit rootless `podman run --rm --interactive --tty` on `sathsec-zen-net`, using the running API image and the compiled `node dist/cli/admin.js bootstrap` command. It does not use Podman Compose, publish ports, or restart either service. The only mounted database secret is the read-only runtime app credential; migration and PostgreSQL administrative credentials are not mounted. It verifies PostgreSQL/API health and service identities before and after the command. It prompts for a 3–80 character username and asks for the password twice without echo. Passwords must be at least 12 Unicode code points and at most 1024 UTF-8 bytes. Spaces and Unicode are accepted. It uses Argon2id and the app DB role. PostgreSQL uniqueness and the transaction prevent concurrent duplicate owner creation. The command reports success or that the account already exists; it never prints a password. Do not pass credentials in command-line arguments or environment variables.

The previous Compose invocation appended `bootstrap` to the `auth-admin` service command. Podman Compose replaced the configured `node dist/cli/admin.js` command, so the entrypoint attempted to execute a program literally named `bootstrap` and returned 127. The recovery command was affected the same way. The current npm wrappers pass the action after the compiled CLI explicitly; both require an interactive terminal and preserve the CLI's exit status. Use `npm run auth:bootstrap` or `npm run auth:recover` only from the project directory.

Before either operation, run `npm run auth:check`. It inspects the running API and PostgreSQL, confirms private network and persistent volume identities, checks that the runtime credential file is readable without displaying it, and starts the packaged CLI with no action to verify its usage path. This does not create or change account data. On Podman 4.9, `.Image` is reported as a bare 64-character hex ID; the runner uses that exact immutable ID and verifies it against `podman image inspect` rather than requiring a `sha256:` prefix or falling back to a tag. Bootstrap and recovery still require a TTY.

## Start and sign in

The frontend development server is started independently with `npm run dev:frontend`; it binds to `127.0.0.1:5174` and proxies `/api` to the API at `127.0.0.1:4310`. From a client machine, use `ssh -N -L 5174:127.0.0.1:5174 <server-user>@<server-host>`, then open `http://localhost:5174/login`. Do not bind Vite/API to a public interface. The login endpoint has no public registration or reset links.

## Session behavior

Session idle timeout defaults to 24 hours; absolute lifetime defaults to seven days. Activity timestamps are written at most every ten minutes. Sessions can coexist. Settings → Privacy & Security lists up to 100 valid sessions using approximate browser/OS labels and timestamps (never tokens, hashes, or raw User-Agent), and supports confirmed revocation of another session or all other sessions. The current session is ended through the existing Sign out flow. Password change revokes every session and requires a fresh login. Recent login history is bounded and owner-linked; attempts for unknown usernames cannot be attributed to the account.

## Password change and recovery

Password change is authenticated at `POST /api/v1/auth/password/change`, and requires current password, new password, confirmation, Origin and CSRF header. It revokes every session after updating the hash.

For authorized server-side recovery, run:

```sh
npm run auth:recover
```

The same one-shot Podman isolation and runtime-only app credential described above are used. The CLI prompts for the existing owner username and a new password twice without echo. It changes the hash transactionally, revokes all sessions, clears temporary login restrictions and records a safe event. It cannot create an account and does not reveal the prior password. Do not run it as a test against a real owner account.

## Rate limits and lockout recovery

Five failures in a 15-minute window temporarily restrict the account identity and direct socket peer IP for 15 minutes. Either active restriction rejects all login attempts before Argon2, including a correct password. The account cooldown is fixed and does not slide when additional requests arrive. It expires automatically after 15 minutes; the authorized `npm run auth:recover` CLI resets the password and clears all temporary login-attempt rows sooner. This closes the distributed-IP path to repeated owner-password verification, at the cost of a temporary owner lockout during attack traffic. The process-local request limiter defaults to 20 requests/minute (`LOGIN_REQUESTS_PER_MINUTE`) and the bounded Argon2 queue (2 concurrent, up to 8 waiting) adds resource limits; both reset on API restart and are not a distributed edge limiter. The integration runner alone sets a higher test-only request limit so it does not self-throttle; production defaults are unchanged. Persistent account/IP failure rows survive API restarts. Failed attempts store hashed identifiers, not raw IPs or passwords. Unknown and wrong usernames use the same 401 contract and Argon2 work path, but no formal statistical timing test has been run.

## CSRF and origin configuration

Unsafe requests require an exact `Origin` in `TRUSTED_ORIGINS`, a matching `sathsec_zen_csrf` cookie and `X-CSRF-Token` header; authenticated requests also require a match with the session's CSRF hash. The SPA holds the token only in memory. Do not add wildcard CORS. Development uses the same-origin Vite proxy and `http://localhost:5174` allowlist.

Production must explicitly set comma-separated HTTPS origins and `COOKIE_SECURE=true`; API startup rejects insecure production configuration. Session cookies are HttpOnly, host-only, `Path=/`, Secure in production and SameSite=Lax. The CSRF cookie is host-only, Strict and readable by the SPA. Both are cleared on logout/revocation where applicable.

Express proxy trust is disabled. Vite proxy requests may share one peer IP. Before future Caddy deployment, isolate the backend from direct client access, place Caddy on a private network with a fixed address, trust only that exact proxy, and have Caddy replace/sanitize forwarded headers. Arbitrary client-supplied `X-Forwarded-For` remains ignored.

Behind the current host Vite proxy, the API sees the Vite process/host-side socket peer rather than each browser's remote address. When requests pass through the loopback API endpoint, individual remote clients are therefore not distinguishable by this IP control. Keep the API loopback-only. For future Caddy, use a private container network and set Express `trust proxy` only to the exact Caddy container address (or a narrowly scoped dedicated proxy subnet); firewall/network-isolate that address, configure Caddy to replace rather than append untrusted forwarded headers, and never trust arbitrary client-supplied `X-Forwarded-For`.

## Troubleshooting

- **Bootstrap says account exists:** no second account can be created. Use `npm run auth:recover` from the authorized server environment.
- **Sign-in is throttled:** wait 15 minutes after failed attempts or use authorized CLI password recovery if access must be restored.
- **CSRF/origin rejection:** open the exact trusted frontend origin, reload to obtain a fresh CSRF token, and avoid direct cross-origin API calls.
- **Cookie missing in production:** confirm HTTPS, `COOKIE_SECURE=true`, the trusted origin and that the browser is using the same host that issued the host-only cookie.
- **Readiness unavailable:** check `podman ps` and safe API/DB health; do not print secret mounts or connection strings.
- **Schema mismatch:** check the read-only migration status with `npm run db:migrate:status`. Do not use `migrate reset` or `db push`.

Security events should be retained for 365 days and older rows removed during reviewed maintenance. Automated retention and a UI for session management are not included yet.

## Verification and rollback

The M2 migration was applied using the one-shot migration service. The fresh pre-migration custom-format archive is under the ignored `backups/` directory; its checksum and `pg_restore --list` were verified. The prior M2 API image is retained as `localhost/sathsec-zen-backend:rollback-20261126T131302385184822`.

If an application rollback is needed, tag that retained image as `localhost/sathsec-zen-backend:dev` and recreate only the backend with a method that does not recreate dependencies. The current Podman Compose 1.0.6 `up --no-deps --force-recreate backend` unexpectedly recreated the DB container too; do not repeat it for rollback. Use a reviewed direct `podman run`/container replacement procedure or a Compose override that keeps the DB service outside the operation. The additive migration is not automatically reversed by an M1 API rollback. The M1 API can leave the added columns/tables unused; do not drop schema or restore the archive over the live database without separate explicit approval.

The API and database-backed tests have not created a real owner or written records to the main database. The isolated integration suite passed 15/15 tests; its temporary database resources and credentials were removed. Backend unit tests passed 21 tests and frontend tests passed 2. A shared browser-control tool was unavailable, so visual desktop/mobile rendering and keyboard operation have not been directly observed; follow [BROWSER-VERIFICATION.md](BROWSER-VERIFICATION.md) from the owner's laptop.
