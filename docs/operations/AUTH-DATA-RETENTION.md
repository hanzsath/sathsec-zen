# Authentication data retention and maintenance

This is a proposed manual maintenance policy; no cleanup job is scheduled and no cleanup has been run.

**Schema follow-up (2026-12-12):** the security-event timestamp is `SecurityEvent.occurredAt`, mapped to `security_events.occurred_at` in Prisma. The preview query below currently refers to `created_at`; correct and review it before any retention operation. No retention SQL has been executed.

- **Sessions:** delete only rows whose absolute expiry is more than 30 days old, or whose revocation timestamp is more than 30 days old. This keeps recently expired/revoked device history available for review.
- **Login attempts:** delete a restriction row once `restricted_until` is more than one day old; delete non-restricted counters after `updated_at` is more than 30 days old. Active restrictions are always retained.
- **Security events:** retain for 365 days, matching the existing policy, then delete older events after review.

Maintenance should be a separate, approved operator task: verify a fresh backup and its checksum first; preview counts using the exact predicates below; confirm the database name is `sathsec_zen`; then execute the reviewed deletes together in one transaction and capture row counts. Do not use `TRUNCATE`, broad table clears, or cascade account deletion. Keep errors visible to the operator without printing secrets. This work remains deferred to production readiness.

Read-only preview:

```sql
SELECT 'sessions' AS kind, count(*)
FROM sessions
WHERE absolute_expires_at < now() - interval '30 days'
   OR revoked_at < now() - interval '30 days';

SELECT 'login_attempts' AS kind, count(*)
FROM login_attempts
WHERE (restricted_until IS NOT NULL AND restricted_until < now() - interval '1 day')
   OR (restricted_until IS NULL AND updated_at < now() - interval '30 days');

SELECT 'security_events' AS kind, count(*)
FROM security_events
WHERE created_at < now() - interval '365 days';
```

After separate approval, use these same predicates inside `BEGIN`/`COMMIT`; first verify current database identity and record before/after counts. No such command is wired into application startup or API deployment.
