# Security model

## Trust boundaries

One owner account; browser is untrusted. Express is the authorization boundary. PostgreSQL is private to a dedicated Podman network and uses a non-superuser application role. Reverse proxy is a future TLS boundary and must set trusted proxy behavior narrowly. No secrets are committed or emitted in logs.

## Authentication and sessions

- Bootstrap is an interactive CLI operation. It refuses if an account already exists and rechecks within a transaction; username/password are read without echo where possible. Recovery changes the existing owner's password and revokes sessions; it cannot create another account.
- Hash passwords with Argon2id using documented parameters, tune for target machine, and never log plaintext. Enforce sensible password length and reject empty credentials.
- Generate high-entropy opaque session tokens from a cryptographic RNG. Cookie carries raw token; DB stores only its SHA-256 digest. Rotate on login/password change; enforce idle/absolute expiry and revoke on logout. Compare digests safely.
- Cookie: `HttpOnly`, `SameSite=Strict` by default (revisit only for necessary flows), `Path=/`, `Secure` under HTTPS. No localStorage token.
- Rate-limit login by source and account with bounded storage/response behavior; return generic credential errors. Avoid permanent lockout denial-of-service.

## Request protections

Use strict origin allowlisting for unsafe browser requests and a synchronizer CSRF token or equivalent double-submit design bound to the session. Validate `Origin`/`Host` carefully behind trusted proxy settings. Apply security headers (Helmet-equivalent), CSP compatible with app, `X-Content-Type-Options`, frame restrictions, referrer policy and HSTS only on HTTPS. Limit JSON body size, use Zod validation, parameterized Prisma calls, and safe centralized errors. Do not enable broad CORS.

## Data and operations

Validate ownership at every record access even with one account. Use least-privilege DB roles, private network, secret files/environment injection, restrictive file permissions and no public DB port. Encrypt transport at reverse proxy; document backup confidentiality and retention. Backups contain sensitive personal data and must be access-controlled. Restore verification occurs in a separate database/container. Never overwrite an existing database without explicit approval.

## Audit and privacy

Security events may record successful/failed auth, password changes, bootstrap and session revocation, with bounded retention and minimized client metadata. Never log passwords, cookies, tokens, request bodies containing notes, or environment secrets. Export files are sensitive and should have safe content types and no-store caching.

## Review checklist for later milestones

Test unauthorized access, expiry/revocation, CSRF/origin failure, rate limiting, session fixation, cookie attributes, bootstrap one-account race, password recovery, data ownership, SQL injection surfaces, export headers, error redaction and backup permissions. This document is a design proposal, not evidence of implemented controls.
