# Authentication data retention and maintenance

This is a proposed manual maintenance policy; no cleanup job is scheduled. A01/A02 audit work did not execute retention SQL; historical execution status is not independently verified.

**Schema follow-up:** the security-event timestamp is `SecurityEvent.occurredAt`, mapped to `security_events.occurred_at` in Prisma. The security-event preview below uses that column. Do not execute this preview or any cleanup without separate owner approval.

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
WHERE occurred_at < now() - interval '365 days';
```

The strict `<` boundary selects events older than 365 days; events exactly at the cutoff and newer remain. This predicate is scoped only to `security_events` and does not affect sessions, login attempts, or personal activity records. It is a read-only count preview. Any DELETE requires separate explicit owner approval, a fresh verified backup, confirmed database identity, reviewed exact predicates, and recorded before/after counts. No such cleanup is wired into application startup or API deployment.
