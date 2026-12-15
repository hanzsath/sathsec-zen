# Security

SatHSec-Zen is a private, single-owner application. It has no public registration or role-management system. The authenticated API enforces owner-scoped access; PostgreSQL is private to the application network, and production API access is loopback-bound behind HTTPS.

## Security controls

- Passwords use Argon2id with bounded hashing concurrency. Sessions use random opaque tokens; only token hashes are stored. Sessions have idle and absolute expiry, revocation, and secure HTTP-only cookies in production.
- Unsafe requests require an exact trusted Origin and session-bound CSRF validation. Express does not trust arbitrary forwarded headers.
- Runtime and migration database credentials are separated. The runtime role cannot alter schema or migration metadata.
- Requests use input validation, bounded bodies and query limits, parameterized Prisma operations, centralized safe errors and security headers.
- Knowledge attachments are private, owner-authorized and stored outside the public frontend tree. Backups contain personal data and require restricted access.
- Reminder modules default to disabled and are evaluated only while the authenticated application is open.

See [the detailed security model](docs/SECURITY.md), [retention guidance](docs/operations/AUTH-DATA-RETENTION.md) and [deployment procedures](docs/DEPLOYMENT.md).

## Reporting a security issue

Do not disclose vulnerabilities, credentials, personal records or exploit details in a public issue. Contact the repository owner privately through the contact method associated with the private GitHub repository. Include a concise description, affected component and safe reproduction steps. Do not access or modify another person's data.

## Known limitations

- Proxy trust remains deliberately conservative; the application does not claim a verified end-user IP from forwarded headers.
- In-app reminders are not delivered while the application is closed. Browser throttling or network loss can delay evaluation.
- Backup restoration has been exercised in isolation, but off-host backup availability, a guaranteed RPO/RTO, production PostgreSQL failure recovery and full-server reboot recovery are not established. The paired production Knowledge archive verified during recovery contained no files, so it did not demonstrate recovery of existing uploaded images.
- Some service recovery behavior has only isolated or source-level evidence. A running-but-unhealthy API and production PostgreSQL interruption are not claimed as runtime-verified recovery scenarios.
- Retention guidance is owner-controlled; no automatic deletion of personal history is performed. Security event and notification retention policies require operational review.

Report limitations responsibly. A clean dependency audit is not a claim that the system is free of all security risk.
