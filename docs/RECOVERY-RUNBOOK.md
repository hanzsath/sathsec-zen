# SatHSec-Zen Recovery Runbook

## Status and scope

This procedure records the M18.2 isolated recovery rehearsal. It is an operator procedure for a future, separately authorized recovery; it does not authorize production restoration or cutover. The rehearsal restored a production-derived PostgreSQL archive and an empty Knowledge archive into isolated PostgreSQL 16 and private storage, then started the immutable M17 API image. Production was not queried or changed.

The tested backup set uses the file prefix `backups/sathsec-zen-20261214T184343Z`:

| Artifact | Size | SHA-256 |
|---|---:|---|
| `.dump` | 147,312 bytes | `baf3e069af4c3b8f99ae6da7752d9b22c4b928d6ad9f5a6a6e2f74ff6615857f` |
| `-knowledge.tar.gz` | 97 bytes | `22c9bb704a585eb6674f64af8ad07514a4a3a5533a065fd745b6f9a523980d17` |
| `.manifest` | 896 bytes | `99b96311e8fb24e29132b7192986ae5391bf65225d5b3d4ae99dfa523e88f307` |

The directory was mode 0700 and each backup artifact mode 0600. The archive had one directory entry and no files. The backup was approximately 13.4 hours old when checked. This does not establish a backup schedule, source-to-restore completeness, actual image recovery, RPO or RTO.

## Recovery procedure

1. **Authorize and preserve the source.** Confirm the incident, target, approved recovery point and owner authorization. Do not query or alter a damaged production database during this procedure. Preserve source volumes, logs and all backup files. If recovering a live application, use the approved maintenance and restart-inhibition boundary before coordinating the database and Knowledge file set. Do not begin a production cutover from this runbook alone.
2. **Verify the backup set.** Check private directory/file permissions and all supplied SHA-256 sidecars. Require a non-empty custom-format dump and successful `pg_restore --list`. Inspect the Knowledge archive before extraction; reject absolute/traversal paths, links, device entries and unsupported member types. Stop on any mismatch or unreadable archive.
3. **Create an isolated target first.** Use a unique internal-only Podman network, dedicated disposable PostgreSQL data volume and dedicated private Knowledge volume. Use PostgreSQL 16 for this backup. Create fresh recovery-admin, migrator and runtime roles with synthetic credentials; do not import production passwords or global role objects. Publish no database/API ports and do not attach Caddy, Cloudflare or unrelated containers.
4. **Reconstruct roles and restore.** Follow `infra/postgres/init/20-create-roles.sql` for the application/migrator privilege boundary. Restore with errors fatal and without importing source ownership, assigning restored objects to the restricted migrator role, for example:

   ```sh
   pg_restore --exit-on-error --no-owner --role=sathsec_zen_migrator \
     --username=<recovery-admin> --dbname=sathsec_zen <verified.dump>
   ```

   Use the target's private credential mount, not command-line password arguments or logged environment dumps. Do not run `prisma migrate deploy` during restore. The rehearsed backup already contained the nine-migration schema.
5. **Restore private Knowledge storage.** Extract only after archive member validation, into the dedicated storage volume. Keep the root private and owned by the API runtime identity (`1000:70`, mode 0700); files must remain private. Compare attachment metadata (`storage_key`, expected byte size and SHA-256) with stored files. Report missing references and orphan files; do not automatically delete files or metadata. The rehearsed archive was empty, so this step did not test recovery of real uploaded production images.
6. **Verify the database before app startup.** Use the matching source's restricted migrator procedure for read-only `prisma migrate status`. Require nine successful migrations, no pending migrations and no unresolved failures. Check expected schema objects, validated constraints, indexes, triggers/functions, migration checksums, referential integrity and runtime privileges. The runtime role must not create schema objects or read/write migration metadata. Check aggregate counts by module without displaying record values. These checks do not prove source-to-restore completeness unless comparable source aggregates were captured separately under explicit approval.
7. **Start the exact compatible API image in isolation.** Mount only the restored private database, fresh runtime secret, private Knowledge volume and a valid maintenance-control file. Keep the API unexposed outside the internal network. Verify liveness/readiness, storage initialization, `no-store` responses and unauthenticated protected-route rejection. Never use restored owner credentials or sessions as a recovery smoke test. Use a separate synthetic database and synthetic account for authenticated module tests.
8. **Decide on cutover separately.** A verified isolated restore is not production recovery approval. Obtain explicit owner authorization for any production container replacement, DNS/proxy action, service lifecycle operation or restore. Keep the original data volumes and backups protected until the owner accepts the recovery. Do not drop schema or restore over production automatically.
9. **Clean test resources by identity.** Stop only the named isolated test containers. Verify their labels, IDs, networks and mounts before removing their containers, volumes, networks and private synthetic credential files. Never use system-wide prune commands. Do not claim secure erasure from container/volume removal.

## M18.2 evidence

- PostgreSQL restore used `pg_restore --exit-on-error --no-owner --role=sathsec_zen_migrator`. The matching M17 migrator found nine migrations and reported the restored schema up to date; nine successful checksums matched repository SQL, with no unresolved failure. A resolved rollback-history entry remained in migration metadata.
- Catalog verification: 33 application tables, 120 indexes, 160 validated constraints, six non-internal triggers and seven public functions. Runtime was non-superuser and lacked database/schema creation and migration-table access. The schema uses UUID identifiers and no sequences/identity columns.
- The empty production-derived Knowledge archive restored into a private directory owned by `1000:70`, mode 0700. It corresponded to zero attachment records and zero files.
- The immutable M17 API image returned liveness/readiness 200 and a protected unauthenticated request returned 401 with `no-store`. It was never exposed publicly and was not authenticated as the restored owner.
- A separate synthetic source/restore test uploaded and restored a PNG and WebP through the M17 Knowledge API. Metadata/file size and SHA-256 matched; authenticated retrieval succeeded and unauthenticated retrieval returned 401. A synthetic consistency check detected a missing file and a checksum mismatch. Eleven authenticated module/security read routes returned 200 in the synthetic target.
- Measured steps: isolated PostgreSQL network/volume/container readiness 22.0 seconds; database restore 2.343 seconds; empty Knowledge archive extraction 0.293 seconds; API restart-to-readiness 2.599 seconds; integrity SQL checks 0.199 seconds. These measured components sum to about 27.4 seconds. Synthetic database restore was 1.943 seconds and its two-file archive extraction 0.300 seconds. The full verification/documentation exercise took 26 minutes 16 seconds from first recovery network creation to closeout, including operator and verification pauses. Neither figure is a guaranteed production RTO.
- M18.2R final verification confirmed the owner removed all six recovery/synthetic containers, six volumes, three internal networks and four exact `/var/tmp` paths. The original backup files and checksums remain unchanged. Volume removal does not establish secure erasure. No restoration or integration tests were repeated during M18.2R.

## Backup strategy decisions still required

The M18.2 recommendation is daily coordinated database and Knowledge backups, encrypted client-side before transfer to a separately administered host or encrypted object-storage destination. Store the recovery key independently in an owner-controlled password manager or offline record. Verify hashes after transfer, propose (but do not apply) 30 daily, 12 monthly and 3 annual copies, and test retrieval/restoration quarterly. A monitored daily schedule could target a 24-hour maximum backup age; there is no verified schedule, off-host copy, approved retention, RPO or production RTO yet. Obtain owner approval before configuring a destination, credentials, schedule, encryption tooling or retention.

M18.3B synthetic service recovery and owner cleanup are complete with the limits in [PRODUCTION-HARDENING-M18.md](PRODUCTION-HARDENING-M18.md). M18.3C API and M18.3D PostgreSQL production drills are deferred and require separate approval; neither is a release prerequisite. A full host reboot exercise is optional, requires separate server-wide approval, and is not a release gate. Full disaster recovery readiness is not established by the isolated restore exercise alone.

## M18.2R retained-resource inventory and completed manual cleanup record

The following inventory and command sequence document the owner cleanup that has now been completed. The table records identities and state at the pre-cleanup inspection; do not rerun its removal commands. All exact resources were subsequently confirmed absent. No active service/process depended on them; the test networks were internal-only. No alternative cleanup mechanism was used.

| Resource | Exact identity | State / binding at pre-cleanup inspection |
|---|---|---|
| Recovery PostgreSQL container | `m182-20261215-76c3b79b-pg` — `d21737d8f5b2c095479ef0d43cee4358cd1f18481e689133f5c7c28bd5a87a10` | Exited; internal test network; no published port |
| Recovery API container | `m182-20261215-76c3b79b-api` — `55f739b537eeb02c2ccbe938369fb72c6e63c20458d16d5ec9f7c3a464c14893` | Exited; M17 image; internal test network; no published port |
| Synthetic source PostgreSQL | `m182s-20261215-373e94db-pg` — `65a3d17792cac5b8f0bb40313a5086282d891c5674350ac5cc97ebfb9916edd8` | Exited; internal test network; no published port |
| Synthetic source API | `m182s-20261215-373e94db-api` — `c622f80eb81a8b4bbb687606d413deda24517a51b00b262706bf4ac33e7f98c7` | Exited; M17 image; internal test network; no published port |
| Synthetic restore PostgreSQL | `m182t-20261215-0555a218-pg` — `06dcf876cd5c9d2ef860a24b445d2215a6a486cf85eb9dba0633d8cba8f5c09a` | Exited; internal test network; no published port |
| Synthetic restore API | `m182t-20261215-0555a218-api` — `de758dd71c874bf9e9ef88408a4e5eb9bf5b224fbe0b69496e4683f9384d0da2` | Exited; M17 image; internal test network; no published port |
| Recovery network | `m182-20261215-76c3b79b-net` — `51e10822281311e06dba872682c95eff66fd996a3e13c8d35bcccbb30fe91f08` | Internal; recovery group only |
| Synthetic source network | `m182s-20261215-373e94db-net` — `6abc48f1d07a2c6ad26e0762f14200e1223d2d39b7fcdbebb18ff9170e1f87ab` | Internal; synthetic source group only |
| Synthetic restore network | `m182t-20261215-0555a218-net` — `7b53a3d7a4eae6e1a6708149b3138069ee0e8f01e7d6686c1e0145bac72abe49` | Internal; synthetic restore group only |
| Recovery volumes | `m182-20261215-76c3b79b-dbdata`, `m182-20261215-76c3b79b-knowledge` | Dedicated; mounted only by the two exited recovery containers |
| Synthetic source volumes | `m182s-20261215-373e94db-dbdata`, `m182s-20261215-373e94db-knowledge` | Dedicated; mounted only by the two exited source containers |
| Synthetic restore volumes | `m182t-20261215-0555a218-dbdata`, `m182t-20261215-0555a218-knowledge` | Dedicated; mounted only by the two exited restore containers |
| Private temp directories | `/var/tmp/sathsec-zen-m182-20261215-76c3b79b` (1,094 bytes), `/var/tmp/sathsec-zen-m182s-20261215-373e94db` (145,814 bytes), `/var/tmp/sathsec-zen-m182t-20261215-0555a218` (731 bytes) | Exact paths, resolved in place; mode 0700, owned by `sathadmin`; synthetic credential files remain |
| Regression log | `/var/tmp/sathsec-zen-m182-20261215-regression.log` (43,097 bytes) | Owner `sathadmin`, mode 0600; no credentials; preserve sanitized historical test evidence before removal |

### Pre-execution verification (owner)

Run as `sathadmin` using rootless Podman. Confirm the preconditions below before any removal. The expected result is `true`, exact production IDs as recorded, six matching test container IDs in `exited` state, three matching networks with `Internal=true`, and exactly the listed volume mounts. Stop if anything differs, is shared, or has an active dependency. These commands do not display environment variables or credential values:

```sh
podman info --format '{{.Host.Security.Rootless}}'
podman inspect --format '{{.Id}} {{.Image}} {{.State.Status}}' sathsec-zen-api sathsec-zen-db
podman network inspect --format '{{.Name}} {{.Id}} {{.Internal}}' sathsec-zen-net
podman volume inspect --format '{{.Name}} {{.Driver}}' sathsec-zen-pgdata sathsec-zen-knowledge-data
podman inspect --format '{{.Id}} {{.State.Status}} {{.Config.Labels}} {{json .Mounts}} {{json .NetworkSettings.Networks}}' d21737d8f5b2c095479ef0d43cee4358cd1f18481e689133f5c7c28bd5a87a10 55f739b537eeb02c2ccbe938369fb72c6e63c20458d16d5ec9f7c3a464c14893 65a3d17792cac5b8f0bb40313a5086282d891c5674350ac5cc97ebfb9916edd8 c622f80eb81a8b4bbb687606d413deda24517a51b00b262706bf4ac33e7f98c7 06dcf876cd5c9d2ef860a24b445d2215a6a486cf85eb9dba0633d8cba8f5c09a de758dd71c874bf9e9ef88408a4e5eb9bf5b224fbe0b69496e4683f9384d0da2
podman network inspect --format '{{.Name}} {{.Id}} {{.Internal}} {{.Labels}}' 51e10822281311e06dba872682c95eff66fd996a3e13c8d35bcccbb30fe91f08 6abc48f1d07a2c6ad26e0762f14200e1223d2d39b7fcdbebb18ff9170e1f87ab 7b53a3d7a4eae6e1a6708149b3138069ee0e8f01e7d6686c1e0145bac72abe49
podman volume inspect --format '{{.Name}} {{.Driver}} {{.Labels}}' m182-20261215-76c3b79b-dbdata m182-20261215-76c3b79b-knowledge m182s-20261215-373e94db-dbdata m182s-20261215-373e94db-knowledge m182t-20261215-0555a218-dbdata m182t-20261215-0555a218-knowledge
for p in /var/tmp/sathsec-zen-m182-20261215-76c3b79b /var/tmp/sathsec-zen-m182s-20261215-373e94db /var/tmp/sathsec-zen-m182t-20261215-0555a218 /var/tmp/sathsec-zen-m182-20261215-regression.log; do realpath -e -- "$p"; stat -c '%a %U:%G %n' -- "$p"; done
for v in m182-20261215-76c3b79b-dbdata m182-20261215-76c3b79b-knowledge m182s-20261215-373e94db-dbdata m182s-20261215-373e94db-knowledge m182t-20261215-0555a218-dbdata m182t-20261215-0555a218-knowledge; do podman ps -a --filter "volume=$v" --format '{{.ID}} {{.Names}} {{.Status}}'; done
```

Expected protected production identities: API `212c95798fa111fbec4736fa998c834042d03bbc2ccc570126412d041b472bc6`, image `612cb11202674b9c51b50a2539a1831e02dc6b00cfe2f6f0ee08f43b77b1f249`; PostgreSQL `a1fa597d321ffc17507ff9d10c5ad9dd82fcb4172d424e331ee44bb2178a0f1d`, image `de3a4eab8fdfa507ea92aac488b916b08089e515db49b055fe71dfa271ba3a28`; network `sathsec-zen-net`, volumes `sathsec-zen-pgdata` and `sathsec-zen-knowledge-data`. **Never include these production resources in cleanup commands.**

Reconfirm the six test container IDs/statuses, labels, mounts and single-network membership with `podman inspect`; confirm the three test network IDs are internal; confirm all six volume names/labels; and resolve each private path with `realpath -e`. Do not start a container or inspect database/file contents.

### Historical exact cleanup commands (completed by owner)

The owner ran these exact commands individually as rootless `sathadmin` after prechecks. They are retained as an audit record only; **do not rerun them**. They used no force flag, wildcard or prune operation:

```sh
podman rm d21737d8f5b2c095479ef0d43cee4358cd1f18481e689133f5c7c28bd5a87a10 55f739b537eeb02c2ccbe938369fb72c6e63c20458d16d5ec9f7c3a464c14893 65a3d17792cac5b8f0bb40313a5086282d891c5674350ac5cc97ebfb9916edd8 c622f80eb81a8b4bbb687606d413deda24517a51b00b262706bf4ac33e7f98c7 06dcf876cd5c9d2ef860a24b445d2215a6a486cf85eb9dba0633d8cba8f5c09a de758dd71c874bf9e9ef88408a4e5eb9bf5b224fbe0b69496e4683f9384d0da2
podman volume rm m182-20261215-76c3b79b-dbdata m182-20261215-76c3b79b-knowledge m182s-20261215-373e94db-dbdata m182s-20261215-373e94db-knowledge m182t-20261215-0555a218-dbdata m182t-20261215-0555a218-knowledge
podman network rm 51e10822281311e06dba872682c95eff66fd996a3e13c8d35bcccbb30fe91f08 6abc48f1d07a2c6ad26e0762f14200e1223d2d39b7fcdbebb18ff9170e1f87ab 7b53a3d7a4eae6e1a6708149b3138069ee0e8f01e7d6686c1e0145bac72abe49
rm -r -- /var/tmp/sathsec-zen-m182-20261215-76c3b79b /var/tmp/sathsec-zen-m182s-20261215-373e94db /var/tmp/sathsec-zen-m182t-20261215-0555a218
rm -- /var/tmp/sathsec-zen-m182-20261215-regression.log
```

If any command fails, stop and retain the remaining resources for review. Do not substitute `--force`, another tool or another deletion mechanism.

### Final post-cleanup absence checks

These exact-name checks were run after owner execution and all candidates were absent:

```sh
for n in m182-20261215-76c3b79b-pg m182-20261215-76c3b79b-api m182s-20261215-373e94db-pg m182s-20261215-373e94db-api m182t-20261215-0555a218-pg m182t-20261215-0555a218-api; do podman container exists "$n" && { echo "still present: $n"; exit 1; }; done
for n in m182-20261215-76c3b79b-dbdata m182-20261215-76c3b79b-knowledge m182s-20261215-373e94db-dbdata m182s-20261215-373e94db-knowledge m182t-20261215-0555a218-dbdata m182t-20261215-0555a218-knowledge; do podman volume exists "$n" && { echo "still present: $n"; exit 1; }; done
for n in m182-20261215-76c3b79b-net m182s-20261215-373e94db-net m182t-20261215-0555a218-net; do podman network exists "$n" && { echo "still present: $n"; exit 1; }; done
for p in /var/tmp/sathsec-zen-m182-20261215-76c3b79b /var/tmp/sathsec-zen-m182s-20261215-373e94db /var/tmp/sathsec-zen-m182t-20261215-0555a218 /var/tmp/sathsec-zen-m182-20261215-regression.log; do test ! -e "$p" && test ! -L "$p" || { echo "still present: $p"; exit 1; }; done
```

Then verify the original backup hashes and production identities/health again. For this M18.2R run, the owner reported successful manual cleanup and all absence checks passed. Volume removal is not secure erasure. No restoration or integration tests need to be repeated for cleanup verification.

## M18.3 service-recovery approval gates

M18.3A was a read-only preflight plus 46 database-free operations tests. The installed Zen user units match the repository units; no recovery drill has run. The detailed findings and proposals are in [PRODUCTION-HARDENING-M18.md](PRODUCTION-HARDENING-M18.md#m183a-service-recovery-preflight).

M18.3B and owner-managed cleanup are complete with the documented scenario limits. M18.3C requires a separate production Zen API-only maintenance approval; M18.3D requires separate explicit production database-access approval, a fresh coordinated backup, write quiescence and a graceful Zen PostgreSQL window. Neither drill is a release prerequisite. A VPS reboot can interrupt every hosted application and network service; it is optional and is not a release gate. No production recovery drill is authorized by this runbook.

### M18.3B isolated service recovery and owner cleanup

M18.3B-R1 exercised the isolated synthetic PostgreSQL/API fixtures through temporary rootless user units. The scenario results, timings, adaptations and cleanup inventory are in [PRODUCTION-HARDENING-M18.md](PRODUCTION-HARDENING-M18.md#m183b-r1--isolated-service-recovery-2026-12-15). Delayed readiness used delayed health observation, not slow PostgreSQL startup. Scenario I verified missing-resource fail-closed behavior; unexpected-present identity substitution remains unverified.

The owner completed manual cleanup. Final exact checks confirmed both test containers, both volumes, the internal network, both temporary units and the private directory are absent. Volume removal does not prove secure erasure. Production M18.3C/D were not started and remain deferred.

## Simplified hardening behavior

The API supervisor now checks the loopback liveness endpoint after a 30-second startup grace, every five seconds. Three consecutive failures while PostgreSQL is healthy cause a graceful stop of the existing API container and a nonzero supervisor exit for the existing bounded systemd restart policy. No container recreation or migration is performed. Database-unhealthy periods reset the probe counter; deliberate TERM exits cleanly. This source behavior has database-free tests only and has not been exercised by restarting production services.
# M18 final hardening release record — 2026-12-15

API-only release completed using the existing maintenance and restart-inhibition procedure. New API image: `09ad6911a32198be4c9a908c4e73429352898ee8bc458e1b6190edf32b50f6fe`; container: `0c69089c2ec955c94af7445205e88b7859b948fa4d7f905e809f6ddd4066bccf`. The exact prior M17 image remains available as `localhost/sathsec-zen-backend:m18-final-rollback-20261215` and the deployment-created rollback tag. Prior supervisor/systemd support files are preserved under the private, checksum-verified `backups/m18-final-20261215-supervisor-rollback` directory.

Direct/public liveness and readiness passed. PostgreSQL identity/image, private network, database and Knowledge volumes, API loopback binding, service enablement, frontend index and all nine migrations were preserved. No backup, migration, frontend activation, database query or failure-injection drill was performed. A transient Podman health-check timer warning during API replacement was followed by successful explicit health checks. If rollback is needed, use the existing API-only maintenance-first deployment procedure, restore the preserved M17 supervisor files and exact M17 image, and repeat direct/public liveness/readiness checks; do not roll back database or attachments. Runtime recovery after an induced API failure remains unverified.

Owner browser acceptance is pending. Do not start M19 until acceptance is received.
