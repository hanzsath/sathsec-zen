# Authentication database integration test plan

Status: **planned only; not provisioned or executed**. Current backend auth tests use Prisma mocks. No test data was written to the live `sathsec_zen` database.

## Isolated environment proposal

- Temporary container: `sathsec-zen-auth-it-db` using PostgreSQL 16 Alpine.
- Temporary database: `sathsec_zen_auth_it`.
- Temporary network: `sathsec-zen-auth-it-net`, internal and separate from `sathsec-zen-net`.
- Dedicated named volume: `sathsec-zen-auth-it-pgdata`, never the application volume.
- Publish no PostgreSQL port; run test runner as a one-shot container on the test-only network.
- Generate distinct random bootstrap, migration and runtime passwords in a temporary mode-0700 directory. Do not reuse or mount any `infra/secrets` file.
- Resource limits: PostgreSQL 1 GiB memory, 1 CPU; test runner 1 GiB memory, 1 CPU. Require at least 3 GiB host available memory and 5 GiB free disk before provisioning.
- Use a test-only environment file generated at execution time, excluded from Git and deleted after test containers stop. Confirm the connection host and database name are the expected test values before running any migration/test command.

## Safeguards

1. Require explicit approval before creating the temporary network, volume or container.
2. Test configuration must require `ZEN_TEST_DATABASE_NAME=sathsec_zen_auth_it` and reject any database URL/database name containing `sathsec_zen` without the `_auth_it` suffix.
3. Test code must assert PostgreSQL server name is the temporary container and the database is exactly `sathsec_zen_auth_it`; add a hard failure if the main `sathsec-zen-db` hostname or `sathsec_zen` database is supplied.
4. Keep the live app network unreachable from the test network. Do not attach the test container to the main network or mount the main volume/secrets.
5. Before migrations, run a read-only test-target identity check and print only host/database names (never credentials). Apply migrations only to the temporary database.
6. Use deterministic synthetic usernames/passwords and transaction-scoped cleanup. Test sessions, failed-attempt keys and security events belong only to this database.
7. Cleanup only after all results are captured: stop/remove the explicitly named test runner and PostgreSQL container, then remove only `sathsec-zen-auth-it-pgdata` after verifying its exact name and test-only label. Do not run broad `podman rm`, `volume prune` or project-wide cleanup.

## Scenarios

- Two concurrent owner-bootstrap invocations: exactly one succeeds and one returns already-exists; verify one singleton row.
- Concurrent login failures across multiple clients: advisory locks maintain correct persistent account/IP counters and restrictions.
- Correct-password login creates one row with a 32-byte random token represented only by its SHA-256 digest; raw token never appears in DB.
- Expired idle and absolute sessions reject authentication; absolute lifetime cannot be extended by activity.
- Revoked session rejection; logout revokes only current session; revoke-others/current/all behavior.
- Password change and CLI recovery transactionally update hash, revoke sessions, clear throttles where applicable, and record safe events.
- Force an operation failure inside the transaction and assert no partial account/session/security-event state remains.
- DB checks/uniqueness enforce singleton account and valid session expiry/failure counts even when bypassing application validation.
- Verify security events persist only allowed metadata and no password, raw token, cookie or raw IP.

No restore is part of this plan. Do not provision or execute it without separate approval.
