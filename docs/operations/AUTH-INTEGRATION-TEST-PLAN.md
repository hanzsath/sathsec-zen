# Authentication database integration test plan

Status: **executed successfully and cleaned up** on 2026-11-26. The dedicated Vitest suite `backend/src/modules/auth/auth.db.integration.ts` passed 15/15 tests against the isolated PostgreSQL environment. The main `sathsec_zen` database received no writes and remained at zero accounts, sessions, login attempts and security events. The temporary container, network, volume and three credentials were removed after verifying test record counts were zero. No test database or test credentials remain.

## Isolated environment proposal

- Temporary container: `sathsec-zen-auth-it-db` using PostgreSQL 16 Alpine.
- Temporary database: `sathsec_zen_auth_it`.
- Temporary network: `sathsec-zen-auth-it-net`, internal and separate from `sathsec-zen-net`.
- Dedicated named volume: `sathsec-zen-auth-it-pgdata`, never the application volume.
- Publish no PostgreSQL port; run test runner as a one-shot container on the test-only network.
- Generate distinct random bootstrap, migration and runtime passwords in `infra/secrets/auth-it/`, a mode-0700 directory excluded from Git. Files are mode 0640 with rootless container group 70 so PostgreSQL's unprivileged init process can read them; values were never printed. Do not reuse or mount production `infra/secrets` credentials.
- Resource limits: PostgreSQL 1 GiB memory, 1 CPU; test runner 1 GiB memory, 1 CPU. Require at least 3 GiB host available memory and 5 GiB free disk before provisioning.
- The approved run used only test-only app/migrator credentials and a marked test database. Confirm connection host, name and role before running any migration/test command.

## Safeguards

1. Require explicit approval before creating the temporary network, volume or container. The prepared runner exits in dry-run mode unless `--approved` is passed.
2. The test file refuses to load unless `ZEN_AUTH_IT_APPROVED=yes`, `NODE_ENV=test`, host `sathsec-zen-auth-it-db`, database `sathsec_zen_auth_it`, and role `sathsec_zen_auth_it_app` all match exactly.
3. Before starting tests, it connects read-only and requires the database comment marker `sathsec-zen-auth-integration-only`. It never deletes data unless this marker has first been verified.
4. The test network is internal and separate from `sathsec-zen-net`; the test DB has no published port. Do not attach the runner to the main network or mount main credentials/volume.
5. The wrapper refuses existing test container, network or volume names instead of reusing them. Three test-only 256-bit credentials are generated mode 0640/container GID 70 only after explicit `--approved`; secrets are mounted, never committed or printed.
6. The entrypoint applies checked-in migrations with the test-only migrator role, then switches to the test-only app role before importing the integration suite.
7. Use synthetic owner/password values. Each test cleans its own test database records; suite teardown also cleans records, but only after the marker check.
8. After a run, cleanup must target only `sathsec-zen-auth-it-db`, `sathsec-zen-auth-it-pgdata`, and `sathsec-zen-auth-it-net`, verify their test-only names/labels, then remove only the three files under `infra/secrets/auth-it`. This cleanup was completed. Never use broad `podman rm`, `volume prune` or project-wide cleanup.

The approved command was `npm run auth:integration:test -- --approved`. It applied the three checked-in migrations to the isolated database and used a test-only request limit so the scenario suite would not self-throttle; production defaults remain unchanged. No host port or live service was used.

## Scenarios

- Two concurrent owner-bootstrap invocations: exactly one succeeds and one returns already-exists; verify one singleton row.
- Concurrent login failures: advisory locks maintain correct persistent account/IP counters and account-wide cooldown; active restrictions reject before Argon2.
- Five distinct unknown usernames from one peer trigger and persist the IP-only restriction; the owner's correct password is rejected while either account or IP restriction remains active.
- Fixed cooldown timestamps do not slide under blocked traffic, persist across an API listener restart, expire when their timestamp passes, and are cleared by CLI recovery.
- Correct-password login creates one row with a 32-byte random token represented only by its SHA-256 digest; raw token never appears in DB.
- Expired idle and absolute sessions reject authentication; absolute lifetime cannot be extended by activity.
- Revoked session rejection; logout revokes only current session; revoke-others/current/all behavior.
- Password change and CLI recovery transactionally update hash, revoke sessions, clear throttles where applicable, and record safe events.
- Force an operation failure inside the transaction and assert no partial account/session/security-event state remains.
- DB checks/uniqueness enforce singleton account and valid session expiry/failure counts even when bypassing application validation.
- Verify security events persist only allowed metadata and no password, raw token, cookie or raw IP.

No restore is part of this plan. Do not provision or execute it without separate approval.

## Results and scope

All 15 database-backed tests passed with zero skips. Coverage included concurrent singleton bootstrap, application and database constraints, correct/incorrect password checks, Argon2 hash upgrade, account/IP restrictions, concurrent failures, fixed cooldown/restart behavior, hashed session tokens, idle/absolute expiration, simultaneous sessions, revoke/logout/password-change/recovery, CSRF/Origin, runtime role restrictions, transaction rollback and event persistence. Synthetic records were removed by suite teardown; final isolated record counts were zero before its volume was removed.

The restart scenario launches a separate API process on an isolated test-only port against the same temporary database, then shuts it down; it does not alter or restart the deployed API. Manual browser checks remain for the owner.
