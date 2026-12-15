# M18.1 — Production Hardening Assessment

## Executive summary

M17 is locally checkpointed at `344dc0b95d9549f55ab0231d581b15f3885f48a7`. The owner reports M17 browser acceptance **ALL PASS**; this records general acceptance only and does not infer individual scenarios.

The audit found no confirmed critical or high severity application defect. Authentication, owner scoping, parameterized SQL, private Knowledge storage, Markdown sanitization, bounded reminder evaluation, and current production asset delivery have source or non-mutating evidence. The main release-hardening gaps are unverified restoration and disaster recovery, lack of demonstrated off-host/encrypted backups and defined RPO/RTO, plus bounded but potentially high-cost image parsing and Knowledge export paths. The timetable outcome correction behavior remains a known accepted history limitation.

This checkpoint made no hardening implementation changes. It did not access any production or isolated database, restore a backup, inspect private article/attachment contents, run a disruptive recovery test, execute retention, restart services, or change infrastructure.

## Scope and evidence

- Reviewed authentication, authorization, API middleware, active modules, migrations/schema source, Knowledge attachment/import/export code, deployment scripts, backup/restore procedures, systemd supervision, Caddy configuration, retention documentation and M17 build guard.
- Newly reran the M17 database-free suites: backend **144 passed**, frontend **84 passed**, operations **46 passed**; **274 total, zero failed/skipped**. TypeScript, ESLint, Prisma validation and no-install client generation, guarded builds, shell/Node syntax, systemd unit verification, full and production dependency audits, and `git diff --check` passed. Both dependency audits reported zero vulnerabilities.
- Historical isolated PostgreSQL evidence is M17 reminders **12 passed**. It was not rerun here. No new PostgreSQL verification was performed.
- The approved Prisma schema and all nine migrations remain unchanged. No current production migration inventory was queried because production database access was prohibited. The last deployment record says nine migrations were applied; that historical evidence is not a new inventory check.
- Production asset and infrastructure checks below were non-mutating. Detailed infrastructure observations were not copied into a separate private evidence file because the audit collected no credentials, personal records or private attachment contents.

## Current production baseline and preservation

- `scripts/infra-status.sh` and Podman metadata show the expected M17 API image/container, the existing healthy PostgreSQL container, the existing internal Zen network, the existing PostgreSQL volume and Knowledge volume. The API publishes only `127.0.0.1:4310`; PostgreSQL has no published host port. The API mount remains `sathsec-zen-knowledge-data:/var/lib/sathsec-zen/knowledge`.
- Both Zen user services are active and enabled with zero restarts; user lingering is enabled. Caddy is active. No maintenance marker state was changed.
- The live frontend index SHA-256 is `b403e2bfc90a0f99c7c77bf3f1f088b199801e01dfec13b4256b20e0ac166081`. The 41-entry M17.4 manifest SHA-256 is `f677200075f264ae8595f2e40dc09c7baf602a7d4dc1b158d87bbc2375a60258`; all 41 local release files match. All 40 public hashed assets returned HTTP 200, appropriate JavaScript, CSS or WOFF2 content types, and manifest-matching bytes. Sample JS/CSS responses were Cloudflare `HIT`, `Age: 310`, `Cache-Control: max-age=14400`. Public SPA routes and health/readiness returned 200. Unauthenticated session, reminder-preference and dashboard endpoints returned 401 with `no-store`.
- The latest coordinated backup artifacts match the supplied checksums. The database archive is 147,312 bytes, mode 0600; `pg_restore --list` succeeds. The Knowledge archive is 97 bytes, mode 0600; its archive listing is readable and contains no files (one directory entry). The manifest is 896 bytes, mode 0600. The containing backup directory is mode 0700. No restoration was attempted; checksums and listings do not establish restore readiness.
- Resource snapshot: filesystem 50 GiB total, 12 GiB available (75% used); host memory 7.8 GiB total, 6.0 GiB available. Podman reported API memory about 73 MB and PostgreSQL about 1 MB at the observation instant; these are point-in-time figures, not capacity tests. Host-side volume size traversal was denied by filesystem permissions, so no volume usage figure is claimed.
- The public TLS certificate is valid through 2027-01-23. The system `certbot.timer` is enabled and active; its last trigger completed successfully and its next trigger is scheduled. Caddy’s static certificate path and the public certificate dates were inspected; no certificate change was made.
- No fresh production migration inventory is claimed. No production database query was made.

## Findings

Severity terms describe evidence and likely impact, not generic checklist failures. “Release blocker” refers to M18 final hardening sign-off, not the already accepted M17 release.

### M18-REL-001 — Coordinated backup restore is unverified

- **Severity:** Medium; reliability.
- **Affected component:** PostgreSQL and Knowledge attachment recovery.
- **Evidence:** `scripts/backup-db.sh:11-18,47-91` requires maintenance/restart inhibition, captures the dump and read-only Knowledge archive under the same API write stop, verifies checksums and archive listings. The corresponding latest artifacts pass those checks. `scripts/restore-verify.sh:1-38` restores a database dump only; the reviewed procedure does not perform an end-to-end paired database-and-attachment restore. No restore was run.
- **Impact:** A readable archive may still fail to restore or may not reproduce a consistent database/file pair, ownership, permissions and attachment retrieval.
- **Failure condition:** Backup corruption, incompatible restore roles/version, incomplete archive handling, wrong attachment ownership, or a mismatch between the restored database and files.
- **Minimum correction:** In M18.2, restore both components into a separately isolated target, verify schema and aggregate integrity, confirm a representative synthetic attachment read through the application, and document exact ownership/permissions and recovery steps. Keep production untouched.
- **Required verification:** Complete isolated restore and application-level checks; record duration and resource needs.
- **Owner approval:** Yes, for isolated restoration resources and writes.
- **Blocks final release:** Yes, M18 final-hardening sign-off until verified.

### M18-REL-002 — No evidenced off-host encrypted backup or recovery objectives

- **Severity:** Medium; reliability/privacy.
- **Affected component:** Backup storage and disaster recovery.
- **Evidence:** The verified backup set is stored under the project’s local `backups/` directory, protected by directory mode 0700 and file mode 0600. The reviewed documentation says to encrypt and store backups in a protected location, but no off-host copy, encryption process, retention configuration, RPO or RTO was evidenced in this audit.
- **Impact:** Loss or compromise of the host/storage can affect both the live data and the local backup set; recovery point and expected recovery duration are unknown.
- **Failure condition:** Host or attached storage loss, ransomware/credential compromise affecting the same host, or backup accumulation exhausting disk.
- **Minimum correction:** Owner selects an approved encrypted off-host destination, key custody, retention schedule and measurable RPO/RTO. Test transfer and retrieval without changing the existing schedule until separately approved.
- **Required verification:** Verify encrypted-copy integrity and retrieval in a separate environment, then pair with M18.2 restore.
- **Owner approval:** Yes; destination, encryption/key handling, retention and RPO/RTO are product/operations decisions.
- **Blocks final release:** Yes, hardening sign-off; not an M17 runtime defect.

### M18-REC-001 — Host reboot and PostgreSQL failure recovery remain unverified

- **Severity:** Medium; reliability.
- **Affected component:** Rootless Podman and user systemd supervision.
- **Evidence:** `docs/operations/STARTUP-SUPERVISION.md` documents enabled attached supervisors, readiness ordering, maintenance inhibition and a three-start-per-five-minute limit. Current services are active/enabled with zero restarts and lingering enabled. The document explicitly says no host reboot or database failure was tested.
- **Impact:** A clean current service state does not establish recovery following host boot, persistent PostgreSQL unhealthiness, storage failure or a start-limit condition.
- **Failure condition:** Host reboot, PostgreSQL unhealthy exit, dependency ordering failure, or repeated restart exhaustion.
- **Minimum correction:** Prepare and owner-review separate API-only, PostgreSQL-failure and host-reboot runbooks, including backup state, maintenance boundary, log evidence and recovery/rollback choices.
- **Required verification:** M18.3 controlled recovery exercises with separate approval; verify original container/volume identities and bounded readiness.
- **Owner approval:** Yes, because tests are disruptive and were not authorized in M18.1.
- **Blocks final release:** Yes, M18 hardening sign-off.

### M18-IMG-001 — Image validation permits a large synchronous PNG expansion

- **Severity:** Medium; potential reliability/security risk, not a confirmed exploit.
- **Affected component:** Knowledge image upload/import validation.
- **Source:** [storage.ts](/var/www/sathsec/sathsec-zen/backend/src/modules/knowledge/storage.ts:21) lines 21–72, especially the 100-million-pixel dimension bound at line 37, 128 MiB raster bound at line 50 and synchronous `inflateSync` at line 62. The route applies a bounded per-image request size in `backend/src/modules/knowledge/routes.ts:129-136`.
- **Observed evidence:** PNG input is validated and bounded, but a valid compressed image can still cause synchronous decompression and allocation approaching 128 MiB on the API event loop. JPEG/WebP dimension validation also permits up to 100 million pixels.
- **Impact:** Under an authenticated upload/import, a deliberately high-expansion image could cause a noticeable event-loop pause or memory pressure; a very large accepted image can also impose substantial decode memory on the user’s browser.
- **Exploitability/failure conditions:** Requires an authenticated, CSRF-valid owner session (or compromised session); no unauthenticated upload path was found. Concurrent request bodies and repeated uploads can add pressure, although the decompression itself is synchronous.
- **Minimum correction:** Evaluate a substantially lower decoded-pixel/raster cap and bounded image-validation work; retain content validation and private storage. Prefer a maintained decoder only if separately approved and needed.
- **Required verification:** Synthetic worst-case compressed images, memory/latency bounds, import/upload limits and regression against normal JPEG/PNG/WebP.
- **Owner approval:** Yes for any new dependency or changed supported-image limits; implementation is outside M18.1.
- **Blocks final release:** Not the accepted M17 release; prioritize for M18.5 before declaring resource hardening complete.

### M18-KB-001 — Knowledge export limits are checked after full article retrieval

- **Severity:** Low; potential reliability risk.
- **Affected component:** Knowledge library export.
- **Source:** [service.ts](/var/www/sathsec/sathsec-zen/backend/src/modules/knowledge/service.ts:410) lines 410–423 retrieves all selected articles and attachment metadata. [routes.ts](/var/www/sathsec/sathsec-zen/backend/src/modules/knowledge/routes.ts:91) lines 91–97 checks the 500-file and 20 MiB expanded-size bounds only after that result has been materialized.
- **Observed evidence:** The final archive is bounded, but the query/result materialization precedes those size checks and has no SQL-level result cap for a whole-library export.
- **Impact:** A large library can consume avoidable API/database memory before the endpoint rejects the export; single-owner and authenticated access limit exposure, and the feature is intentionally whole-library export.
- **Exploitability/failure conditions:** Owner requests an export after library size grows substantially, or a compromised authenticated session does so repeatedly.
- **Minimum correction:** Apply the existing file/expanded-byte bounds incrementally before loading attachment bytes and avoid materializing an unbounded full article collection.
- **Required verification:** Large synthetic library export tests prove bounded memory/results and unchanged portable output for valid exports.
- **Owner approval:** No product decision for a source-only bound-preserving correction; separate approval remains required for M18.5 implementation.
- **Blocks final release:** No immediate blocker; resolve or document before large-library operation.

### M18-PROXY-001 — Login IP throttling identifies the local proxy peer

- **Severity:** Low; accepted limitation.
- **Affected component:** Authentication rate limiting and login security-event metadata.
- **Source:** [routes.ts](/var/www/sathsec/sathsec-zen/backend/src/modules/auth/routes.ts:47) lines 47–49 reads `request.socket.remoteAddress`; Express proxy trust is disabled. `/etc/caddy/Caddyfile:68-72` proxies to loopback. The app intentionally ignores arbitrary forwarding headers.
- **Observed evidence:** Distinct remote clients forwarded through the same local proxy are not distinguishable by IP-based throttling; public-origin forwarded-header behavior was not assumed. Account-keyed failure controls remain database-backed and are independent of this IP bucket.
- **Impact:** The IP bucket may group clients behind the proxy, reducing per-client throttling precision or causing shared throttling. This is not a reason to trust client-supplied forwarding headers.
- **Exploitability/failure conditions:** Multiple clients reach the application through the shared proxy peer; no such multi-user model is currently in scope.
- **Minimum correction:** If distinct remote IP attribution becomes necessary, isolate a fixed trusted proxy peer, configure it to replace untrusted forwarding headers, then trust only that peer and test spoofing. Do not enable blanket proxy trust.
- **Required verification:** Direct-origin and proxy-path tests with spoofed headers and known test peers.
- **Owner approval:** Yes for any proxy/network changes; none are proposed in this audit.
- **Blocks final release:** No for the current single-owner design.

### M18-RET-001 — Operational history has no executed or fully defined retention policy

- **Severity:** Low; privacy/storage governance.
- **Affected component:** Expired sessions, login/security events, notifications, backups, frontend release assets and temporary artifacts.
- **Evidence:** `docs/operations/AUTH-DATA-RETENTION.md` proposes session, login-attempt and security-event retention and explicitly says no cleanup was executed. `Notification` records have no automatic retention path in `backend/src/modules/notifications/service.ts`; the list API is bounded but storage is not. Knowledge revisions are intentionally immutable and no purge path is provided. Backup retention is not set by the reviewed backup script.
- **Impact:** Operational tables, backups, old releases and temporary files may accumulate; deleting personal history without policy could harm user expectations or recovery.
- **Failure condition:** Long-term operation or growth beyond available storage; accidental broad cleanup would instead risk irreversible data loss.
- **Minimum correction:** Owner approves a written retention schedule by data class. Keep Tasks, timetable, Water, Sleep, Training, Knowledge articles/revisions and attachments indefinitely unless the owner explicitly decides otherwise. Keep cleanup manual and previewed until a separately approved implementation exists.
- **Required verification:** Dry-run counts/bytes, retention-boundary tests and a fresh verified backup before any later approved deletion.
- **Owner approval:** Yes for periods and any deletion/execution.
- **Blocks final release:** No immediate runtime blocker; retention decision remains an M18.4 gate.

### M18-TT-001 — Timetable corrections replace the latest recorded outcome

- **Severity:** Low; accepted functional limitation.
- **Affected component:** Timetable occurrence history.
- **Source:** [service.ts](/var/www/sathsec/sathsec-zen/backend/src/modules/timetable/service.ts:500) lines 500–518 updates `status`, actual times, notes and `outcomeRecordedAt` on the same occurrence row after explicit correction confirmation.
- **Observed evidence:** The schema has one current outcome per occurrence; there is no immutable correction-history model. This behavior is documented in `docs/TIMETABLE.md` and prior release documentation.
- **Impact:** The latest corrected value is available, but earlier values and the correction sequence cannot be reconstructed.
- **Failure condition:** Owner later needs an audit of prior timetable outcome values.
- **Minimum correction:** Keep this limitation explicit; any immutable history requires a separately approved schema/product decision. Do not silently add an audit model in M18.1.
- **Required verification:** If the requirement changes, design and test a history migration in a separately authorized milestone.
- **Owner approval:** Yes for schema or product change.
- **Blocks final release:** No; accepted and documented.

### M18-ORIGIN-001 — Cloudflare origin shielding was not independently verified

- **Severity:** Informational; verification gap, not a confirmed exposure.
- **Affected component:** Public reverse proxy/origin network.
- **Evidence:** The reviewed Caddy site serves the public hostname and proxies API requests to loopback; the API itself is loopback-only. Public requests passed through Cloudflare. Cloudflare account rules, DNS/origin address and host firewall policy were not inspected, and no origin-bypass test was run.
- **Impact:** This audit cannot assert that direct requests to the host origin are blocked or that Cloudflare-only restrictions are active.
- **Failure condition:** Origin address becomes discoverable/reachable and accepts traffic outside the intended edge controls.
- **Minimum correction:** In a separately authorized review, confirm the origin address and firewall/Cloudflare policy through read-only evidence; change nothing until a specific gap is demonstrated.
- **Required verification:** Approved origin-path check from an external test point, preserving service configuration.
- **Owner approval:** Yes for any firewall or Cloudflare change; this audit made none.
- **Blocks final release:** No finding of failure; evidence remains incomplete.

## Security and integrity controls that were reviewed

- Passwords use Argon2id (`backend/src/modules/auth/security.ts`); opaque 32-byte tokens are stored as SHA-256 hashes. Session middleware checks revocation, idle and absolute expiry. Password change revokes sessions. Cookies are secure in production, HttpOnly for the session, SameSite=Lax for session and Strict for CSRF. Unsafe authenticated routes use exact Origin and CSRF checks.
- Login failure scopes use sorted advisory locks and parameterized SQL. Argon2 work has a process-local bounded semaphore/queue. Failed attempts and security events store hashed scope keys, not raw submitted passwords or raw IP addresses. Request logging omits headers and request bodies; generic errors do not return database details.
- `backend/src/app.ts` applies Helmet, request-size bounds, no-store to API routes, and mounts authentication before personal-data routes. Module services consistently use account-scoped selectors. The database enforces the singleton account design and cross-owner composite references where modeled.
- Source search found no unsafe raw SQL calls on application request paths; application raw SQL uses Prisma tagged parameters. One `Unsafe` call occurs in an isolated integration bootstrap script with a fixed grant statement.
- Knowledge Markdown skips raw HTML, sanitizes rendered output and constrains URLs; remote images are not automatically fetched. Upload names are not used as storage paths; UUID storage keys, private modes, symlink checks and owner-scoped retrieval are implemented. ZIP import bounds file count, input/expanded sizes and path forms before accepted content is committed.
- M17 reminder evaluation is authenticated, uses an explicit POST, serializes per-owner evaluation/preference writes, uses persistent unique dedupe keys, and has bounded task/history/evaluation query sizes. Default module preferences are disabled; no production preferences or notifications were created during deployment.
- These are source/design observations, not new database integration proof. The separate historical M17 isolated suite remains 12 passed.

## Historical-data integrity assessment

| Area | Evidence-based assessment | Limitation |
|---|---|---|
| Tasks | Owner transactions and optimistic timestamps protect writes; terminal outcomes append linked correction snapshots; history-bearing or related tasks are not permanently deleted. | Old legacy records may lack outcome timestamps; they are represented as unknown rather than fabricated. |
| Timetable | Versioned definitions, exceptions, execution rows, uniqueness constraints and owner locks support normal schedule projection and occurrence writes. Dashboard/reminder reads do not create occurrences. | Correction updates the same occurrence row (M18-TT-001). Cross-version logical uniqueness partly depends on application locking as documented. |
| Water | Entries are owner-scoped/editable; effective-dated goal history preserves goal revisions and Colombo local dates are used for current aggregation. | Legacy entries with unresolved `localDate` remain separately counted; no historical date is fabricated by this audit. |
| Sleep | Main/nap rows use UTC instants and Colombo wake-date attribution; owner lock protects overlap validation; goals are effective-dated. | Existing entries defaulted to `MAIN` under the documented legacy classification assumption; null awake duration remains unknown/estimated. No production rows were inspected. |
| Training | Session snapshots are retained; correction/recovery relationships are owner-scoped and constrained; finalized children are protected by database triggers and effective revisions are selected. | Earlier verified behavior is historical isolated evidence; no new DB checks were run here. |
| Knowledge | Article saves/revision creation are transactional; revisions are DB-protected immutable; category and attachment references are owner-scoped; storage files are separate from DB. | DB/file backup must stay paired. A process/storage failure between file creation and transaction cleanup can require non-destructive orphan reconciliation; no automatic deletion is used. |
| Reminders | Preferences/notifications use existing models; unique dedupe identities and transaction locking suppress duplicate persisted rows; disabled defaults and module state are enforced. | Notification history has no retention implementation; persistence dedupe does not guarantee exactly-once toast display across tabs/process restarts. |

## Backup, restore and recovery readiness

The verified latest backup set uses the file prefix `backups/sathsec-zen-20261214T184343Z`:

- Database dump: 147,312 bytes; SHA-256 `baf3e069af4c3b8f99ae6da7752d9b22c4b928d6ad9f5a6a6e2f74ff6615857f`.
- Knowledge archive: 97 bytes, zero files; SHA-256 `22c9bb704a585eb6674f64af8ad07514a4a3a5533a065fd745b6f9a523980d17`.
- Manifest: 896 bytes; SHA-256 `99b96311e8fb24e29132b7192986ae5391bf65225d5b3d4ae99dfa523e88f307`.
- All artifact and sidecar checksum checks passed; `pg_restore --list` and archive listing succeeded. Artifact modes are 0600; backup directory mode is 0700.

This proves integrity against the recorded hashes and archive readability only. It does not prove a successful database restore, paired attachment recovery, application startup from restored data, or cross-component consistency. The artifacts are local to the same host/project storage; off-host availability and encryption were not evidenced. RPO/RTO are undefined.

M18.2 should use a newly authorized, separately labeled isolated PostgreSQL target and isolated private attachment directory. Verify database archive, restore roles, migration metadata, attachment archive listing, safe path extraction, ownership/mode, record-to-file references, representative authenticated retrieval using only synthetic/non-personal fixture checks where possible, and recovery duration. Record cleanup identities; never target production. M18.3 should be a separately approved staged rehearsal: API-only recovery under the existing inhibition, PostgreSQL failure/recovery, then reboot recovery, with original IDs/volumes protected and explicit stop points.

## Network, proxy and deployment safety

- The API is loopback-published, PostgreSQL has no host port, and its network is internal. Caddy adds HTTPS/security headers and `no-store` for API requests. Public API probes confirmed 401/no-store for protected routes, with HSTS, CSP, `nosniff`, frame and referrer protections present.
- Express proxy trust remains disabled and arbitrary forwarded headers are ignored. This is the safe default until a precise trusted proxy chain and sanitized forwarding configuration are independently established. The IP-throttle precision limitation is recorded above.
- The public certificate is currently valid and the enabled certbot timer provides a scheduled renewal mechanism; its last observed run succeeded. No certificate/config change occurred.
- `scripts/frontend-verify-build.mjs` requires an explicit external output directory, resolves it, rejects paths inside/above the workspace and served `frontend/dist`, and invokes Vite only after validation. Its tests cover path and symlink protection. This audit used `/tmp/sathsec-zen-m18.1-audit-dist`, outside the workspace; the served 41-file manifest still matches. Atomic activation remains a separate documented release procedure. All 40 public hashed assets match their manifest bytes and MIME types.
- API rollback retains the exact M10 image; application rollback remains maintenance-first because the older image has no reminder functionality. No rollback was attempted.

## Retention proposals (decisions only; nothing deleted)

1. **Sessions:** retain revoked/expired rows 30 days for user-visible security history, then manual reviewed cleanup; matches the existing proposal in `docs/operations/AUTH-DATA-RETENTION.md`.
2. **Login attempts:** retain active restrictions; remove expired restriction rows after one day and inactive counters after 30 days, as the existing proposal states.
3. **Security events:** the existing policy proposes 365 days based on the privacy/security review need. No retention execution was independently verified.
4. **Notifications:** owner decision needed. A proposed 180-day retention for dismissed/expired reminder rows balances recent reminder history and storage; keep unread/current notifications and do not delete records as part of feature disablement.
5. **Knowledge revisions and all module tracking history:** retain indefinitely by default; they are user history, not disposable operational telemetry. Any purge is an explicit product decision with backup and restore implications.
6. **Backups:** propose an owner-selected encrypted off-host schedule with at least one recent recovery point and a bounded retention tier; exact count/period depends on chosen RPO/RTO and available destination. Verify restore before considering older sets disposable.
7. **Frontend assets/images/temp files:** retain the current release and the agreed rollback release; expire older release assets only after a manifest/reference review. Temporary outputs should be removed only by their owner through permitted cleanup. No container/image prune or personal-file cleanup is recommended here.

All periods above are proposals, not policies in force. No cleanup or retention SQL was run.

## Resource and performance observations

- Disk has 12 GiB free with 75% used; host memory reports 6.0 GiB available. Current API/DB container resource metrics were low at the sample instant, but one sample does not establish headroom under concurrency or backup.
- Host-side `du` could not traverse the rootless volume mountpoints under current permissions; no volume byte usage is asserted. The Knowledge backup archive contains no stored image files at the backup point, based on the archive count; this does not establish present attachment contents.
- Dashboard uses bounded task/actionable/article lists and grouped water/training reads, but runs several module queries concurrently. Reminder task evaluation caps at 100 and history pages cap at 50; one owner-wide account lock serializes evaluation and many mutations, which is simple and consistent but could add latency as query volume grows.
- Knowledge search page size is capped at 50 and query length at 200, but substring predicates may require scans as the library grows; no production query plan was run. At the original audit, whole-library export materialized too much before enforcing limits (M18-KB-001); the M18.5 source correction below now fetches bounded batches and enforces the file/expanded-size limits.
- The current source image/table bounds and low observed memory are not a load test; no load or query-plan test was authorized or run.

## Temporary artifacts

No temporary artifact was removed. The previously reported set is approximately 8.4 MB and remains inactive; this checkpoint also left a 1,026,900-byte guarded M18.1 build output at `/tmp/sathsec-zen-m18.1-audit-dist`, bringing the enumerated set to about 9.5 MB. Prior inspection reports no real credentials/private records in the old outputs and no active process dependency. Current filename inspection found `.env.example` (a placeholder template) in the scratch source worktree and no actual `.env` file; file contents were not searched for secrets. All inspected paths report no active users through `fuser`. Cleanup remains deferred; no alternate deletion method was attempted.

## Prioritized M18 plan and approvals

1. **M18.2 — Isolated paired restore:** obtain explicit isolated-resource approval; restore a paired backup and test application-level recovery. This closes the largest evidence gap.
2. **M18.3 — Recovery drills:** obtain separate authorization for API-only, PostgreSQL failure and host reboot exercises. Preserve current production container and volume identities during planning; no production failure simulation.
3. **M18.4 — Retention/privacy decision:** owner chooses notification retention, backup destination/encryption/key custody, backup retention, RPO/RTO and whether session/security-event proposals are accepted. No data deletion before approval.
4. **M18.5 — Approved source hardening:** review image decoded-size/concurrency bounds and make Knowledge export reject over-limit libraries before bulk materialization. Implement only after scope approval; no dependency is currently required by the recommendation.
5. **M18.6 — Final verification:** re-run functional/security suites, approved isolated restore/recovery tests, dependency audits, asset manifest checks and non-mutating production preservation. Do not claim completion until all accepted gates have evidence.

Cloudflare origin shielding is an evidence question, not an instruction to change firewall or Cloudflare. Any demonstrated configuration change needs separate authorization. M19 UI changes remain deferred. M11–M13 remain deferred; Meal Tracker remains excluded.

## M17.1 checkpoint evidence

- Local commit: `344dc0b95d9549f55ab0231d581b15f3885f48a7`, message `feat(reminders): checkpoint M17 reminders release`; no push.
- New database-free tests: 274 passed (144 backend, 84 frontend, 46 operations), zero failed/skipped.
- Historical M17 isolated PostgreSQL suite: 12 passed; not rerun during this audit.
- TypeScript, lint, Prisma validation/generation, guarded isolated builds, shell/Node/systemd checks, dependency audits and diff check passed. Dependency audits: zero advisories.
- All nine migrations, `schema.prisma` and dependency lockfile were preserved.
- Owner acceptance is recorded as ALL PASS without inferred browser scenarios.

## M18.2 — Isolated restoration evidence (2026-12-15)

The M18.2 restore exercise completed in disposable, internal-only Podman networks using synthetic database credentials. No production database was accessed, no production service was restarted, and no production volume or frontend file was modified. The complete procedure is in [RECOVERY-RUNBOOK.md](RECOVERY-RUNBOOK.md).

- The approved backup set with file prefix `backups/sathsec-zen-20261214T184343Z` matched its supplied hashes: database dump 147,312 bytes, SHA-256 `baf3e069af4c3b8f99ae6da7752d9b22c4b928d6ad9f5a6a6e2f74ff6615857f`; Knowledge archive 97 bytes, SHA-256 `22c9bb704a585eb6674f64af8ad07514a4a3a5533a065fd745b6f9a523980d17`; manifest 896 bytes, SHA-256 `99b96311e8fb24e29132b7192986ae5391bf65225d5b3d4ae99dfa523e88f307`. The backup parent directory was mode 0700 and the artifact files mode 0600. `pg_restore --list` succeeded. The Knowledge tar had one directory entry and zero files.
- PostgreSQL 16 restored the dump with `pg_restore --exit-on-error --no-owner --role=sathsec_zen_migrator`; roles were reconstructed with fresh synthetic passwords based on `infra/postgres/init/20-create-roles.sql`. No production role password or global object was imported. No migration was executed after restore. The matching M17 migrator reported nine migrations found and the database up to date. There are nine successful migration rows, no unresolved failures, and one resolved rollback-history row; all nine successful checksums match the repository migrations.
- Catalog checks found 33 application tables, 120 indexes, 160 constraints (all validated), six non-internal triggers and seven public functions. Runtime role checks found no superuser, database-create, schema-create or migration-table access; the migrator retained the expected schema/migration access. The schema uses UUID identifiers and has no sequences or identity columns. The API's successful readiness check also verified its effective runtime database access.
- Aggregate checks covered authentication, Tasks/outcomes, Timetable, Water/goals, Sleep/goals, Training, Knowledge and Reminders. The restored Knowledge attachment table and archive both contained zero files, with no missing or orphan attachment references. PostgreSQL's validated foreign-key constraints were intact. These checks show the restored copy's structure and aggregate state; there was no production-side count comparison, so they do not independently prove source-to-restore completeness.
- The exact deployed M17 API image started against the restored database and private Knowledge volume. Liveness and readiness returned 200; an unauthenticated protected request returned 401 with `Cache-Control: no-store`. Restored owner credentials and sessions were not used.
- In a separate synthetic-only source and restore pair, the M17 API created a synthetic article and uploaded a valid PNG and WebP. A coordinated synthetic dump/archive was restored to a second isolated destination. Both attachment rows matched the restored file sizes and SHA-256 values; authenticated retrieval returned matching bytes and anonymous retrieval returned 401. A temporary synthetic copy check detected both a missing file and a same-size checksum mismatch, then restored that copy. Eleven authenticated M17 module/security read routes returned 200 in the synthetic target: Tasks, Timetable, Water, Sleep, Training, Knowledge, Dashboard, reminder preferences/history, sessions and login history. This does not claim complete module acceptance.
- Measured steps: isolated PostgreSQL network/volume/container provisioning to readiness 22.0 seconds; production-derived `pg_restore` 2.343 seconds; empty Knowledge archive extraction 0.293 seconds; M17 API restart to readiness 2.599 seconds; integrity query set 0.199 seconds. Their measured component sum is about 27.4 seconds. Synthetic database restore took 1.943 seconds and its two-file archive extraction 0.300 seconds. The full verification/documentation exercise took 26 minutes 16 seconds from first recovery network creation to closeout, including operator and verification pauses; this is not a production RTO.
- Newly rerun database-free regression: backend 144, frontend 84 and operations 46; 274 passed, zero failed or skipped. TypeScript, ESLint, Prisma generation/validation, shell and Node syntax checks, systemd unit verification, `git diff --check`, and full and production dependency audits passed; both audits reported zero vulnerabilities. No frontend build was needed because no application source changed. Historical M17 PostgreSQL evidence was not rerun or recounted.
- Production preservation was rechecked without database access: expected M17 API image/container, PostgreSQL image/container, private network, database and Knowledge volumes, loopback-only API binding, active/enabled services, frontend index hash and all 41 manifest entries remained unchanged.
- At the M18.2R final check, the owner-reported exact cleanup was independently verified: all six recorded containers, six volumes, three networks and four `/var/tmp` paths are absent. The original backup artifacts still match their checksums and private modes. Volume removal does not establish secure erasure. The 274 database-free tests and the restoration/synthetic attachment evidence above are historical M18.2 results, not tests rerun during M18.2R.

### Recovery conclusion and remaining gates

The specified empty-image backup restored successfully, and the synthetic nonempty image pair verified the database/files recovery path. Actual recovery of previously uploaded production images is **not evidenced** because the selected backup contained none. M18.2's restoration and cleanup gates are complete. This exercise does not establish historical image completeness, off-host recoverability, an approved RPO/RTO, reboot recovery or PostgreSQL failure recovery. The backup was approximately 13.4 hours old at verification; this is one artifact's age, not evidence of a scheduled backup cadence. M18.3, M18.4, approved remediation and final M18 verification remain open.

### Off-host backup proposal (not implemented)

After owner approval, retain a daily coordinated database/Knowledge backup with client-side encryption before transfer to a separately administered host or encrypted object-storage destination. Keep the decryption key in an independent owner-controlled password manager or offline recovery record, not beside the ciphertext. Verify local and remote hashes after every transfer; retain a proposed 30 daily, 12 monthly and 3 annual copies only after a separate retention decision. Perform an isolated retrieval/restore quarterly. A daily cadence would target at most 24 hours of backup age only if successful runs are monitored; no such RPO is established today. Recovery time remains workload-, host- and operator-dependent. No software, destination, credentials, schedule or retention change was made.

## M18.2R — Final cleanup verification (2026-12-15)

Owner terminal evidence reported successful exact-resource cleanup. Independent non-mutating checks confirmed all six recorded container IDs, six exact volume names, three network IDs, and the three private directories plus regression log are absent. No additional deletion was performed. Original backup files were not changed and their three artifact checksums still match; parent/artifact permissions remain 0700/0600. This verifies resource removal, not secure erasure of storage media.

Production preservation checks confirmed API container `212c95798fa111fbec4736fa998c834042d03bbc2ccc570126412d041b472bc6`, image `612cb11202674b9c51b50a2539a1831e02dc6b00cfe2f6f0ee08f43b77b1f249`; PostgreSQL container `a1fa597d321ffc17507ff9d10c5ad9dd82fcb4172d424e331ee44bb2178a0f1d`, image `de3a4eab8fdfa507ea92aac488b916b08089e515db49b055fe71dfa271ba3a28`; network `sathsec-zen-net` (`6ae50c8f5753425c21f275b121c42c2426cc7be263fd3e98e327a13dc675bb16`); and volumes `sathsec-zen-pgdata` and `sathsec-zen-knowledge-data`. Both services are active and enabled; API binds only to `127.0.0.1:4310`, and PostgreSQL has no published host port. Direct and public liveness/readiness returned HTTP 200. Frontend index hash is `b403e2bfc90a0f99c7c77bf3f1f088b199801e01dfec13b4256b20e0ac166081`; all 41 M17 manifest entries passed.

`HEAD` remains `344dc0b95d9549f55ab0231d581b15f3885f48a7`. Prisma schema, all nine migrations and both dependency lockfiles match `HEAD`; only the requested documentation files are changed/untracked. No production database was accessed and no service was restarted. No new integration or regression tests were run for M18.2R; the 274 database-free results remain historical M18.2 evidence.

## M18.3A — Service recovery preflight (2026-12-15)

### Supervision and installed configuration

- Installed `/home/sathadmin/.config/systemd/user/sathsec-zen-db.service` and `.../sathsec-zen-api.service` byte-compare equal to `infra/systemd/` source units. `systemd-analyze --user verify` passed; there are no unit drop-ins. Both units are active and enabled. User lingering is `yes`; the user manager runs with rootless Podman. No unit was changed or reloaded.
- DB starts first. Its supervisor verifies the existing named container, internal network, persistent volume and expected PostgreSQL image; it attaches to a running container or starts the existing stopped container. It does not create one. It bounds DB readiness to 90 seconds by default (validated configurable range 1–300), stops an unhealthy/not-ready existing DB after bounded health checks, and propagates failure to systemd. `ExecStartPost` waits for healthy PostgreSQL, then queues API start only if its unit is active/enabled.
- API `BindsTo`, `After` and `PartOf` bind it to DB lifecycle and ordering. The API supervisor validates its expected network, port, profile, runtime/storage config and DB health, then attaches to or starts the existing container. Startup waits at most 90 seconds for DB health. Missing containers, unexpected configuration, bad restart policy or unhealthy DB fail closed; scripts do not create a replacement or run migrations.
- Both units use `Restart=always`, 10-second delay, 3 starts per 5 minutes, 120-second start timeout, 35-second stop timeout, and `KillMode=control-group`. Container policy remains `unless-stopped`; the host `podman-restart.service` selects `always` and therefore does not supervise these containers. `ExecStop` gracefully stops the existing container with a 20-second Podman grace period. A systemd stop does not trigger its own restart. The limit bounds bursts, not a permanent circuit breaker: retries may occur in a later interval.
- The app maintenance file is a write barrier; the separate mode-0600 user-runtime inhibition file prevents API auto-start. The supported API stop/deploy paths establish inhibition before stopping/replacing the container; the start/deploy path clears it only when recovery is intended. DB `ExecStartPost` and API `ExecCondition` both honor inhibition. An out-of-band `systemctl stop` does not write the marker and is not the supported maintenance command.

### Historical runtime evidence and remaining gaps

- On 2026-12-10, the supported API-only stop/start path stopped API while DB remained healthy, observed the stop for 12 seconds, then restored API health. A separate graceful stop of the API container caused its attached supervisor to exit; systemd restarted the same container identity and readiness returned. At that historical check API `NRestarts` was 1, corresponding to the controlled stop; DB was 0. This is limited API-only evidence, not DB failure or reboot recovery.
- At this preflight, current systemd `NRestarts` is 0 for each unit; API and DB are healthy. Unit execution timestamps are available in `systemctl show`. No new runtime failure was induced. Systemd journal access was denied to this account (`journalctl` reported no journal files opened); no log cause is inferred. A previous API lifecycle check noted a Podman health-timer socket warning, while API recovery succeeded; continue to observe it under an approved test.
- The newly executed database-free operations suite passed **46/46** (zero failures/skips). Mock coverage includes missing containers/config, stopped-container adoption, DB health readiness timeout, API attach exit propagation, graceful stops, inhibition, queued DB-to-API recovery, queue failure isolation, unhealthy DB stop, unit ordering/restart limits and deployment guards. Static assertions verify the start limit; actual start-limit exhaustion is not tested. No concurrent recovery stress or real DB-unavailable test is included. These mocks do not establish systemd/Podman behavior under DB failure.
- **M18.3A-R01 — Medium reliability limitation (confirmed source behavior):** the API supervisor waits for DB readiness before attach, then only waits on the attached Podman process. If the API process/container remains running while its Podman health state/readiness becomes unhealthy, this supervisor does not stop or restart it. Podman health status alone is not configured as a restart trigger. Minimum correction for a later approved remediation: a bounded, inhibition-aware health recovery mechanism with consecutive-failure threshold and a test proving it cannot loop or interfere with deployment. Not changed here; it does not block this preflight plan, but should be considered before claiming complete service hardening.
- **M18.3A-R02 — Informational recovery boundary:** if DB becomes healthy but systemd rejects the queued API recovery, the DB remains healthy and API remains down for separate diagnosis. This is explicit source behavior and has mocked coverage, not an automatic recovery guarantee.

### Host-wide impact snapshot

At inspection: 4 CPUs; 5.9 GiB memory available; root filesystem 50 GiB total, 36 GiB used, 12 GiB free (75%); load average 0.11/0.07/0.18. Podman is a shared rootless runtime. Running containers included Bookshop PostgreSQL, n8n and its database/runners, FleetOS PostgreSQL, Gotenberg, and Zen API/PostgreSQL. `garageos-db` and `bookshop-demo-db` were stopped and left untouched; stopped status does not establish that they are unused. Zen uses its own internal network and volumes. Caddy is active/enabled and is a shared host reverse-proxy dependency; changing or restarting it can affect other hosted services. Current resource figures are a point-in-time snapshot, not capacity guarantees. Recovery bursts can contend for shared CPU, memory and disk.

### Proposed stages — no drill authorized or executed

**M18.3B — isolated service recovery (separate approval).** Use unique rootless test containers/networks/volumes and synthetic credentials/data only; internal network, no published ports, no production mounts or routes. Cap each disposable container at 1 CPU/1 GiB, precheck disk, bound all waits, and use exact-name cleanup with post-removal checks. Exercise unexpected API exit, DB unavailable/delayed readiness, ordering, bounded retries, deliberate stop, inhibition, and failure isolation. Combine existing mocked tests with an opt-in isolated runtime/systemd test; do not install permanent units. Approval must include creation, migration of the disposable test DB if needed, and cleanup.

**M18.3C — production Zen API recovery (separate explicit approval and maintenance window).** Affect only the exact API service/container; expect temporary Zen API unavailability, with no intended DB interruption. Precheck API/DB health, image/container/network/volume IDs, frontend release, free capacity, marker state and rollback image. Keep the application write-maintenance marker active, but do not set API restart inhibition for an automatic recovery test; the API must be allowed to reattach after a controlled graceful container exit. Require the same API image/container identity, DB unchanged, loopback-only binding and direct/public readiness within the unit's 120-second start timeout. Abort on identity drift, DB degradation, restart-limit exhaustion, unrelated service impact or failure to restore readiness by 120 seconds; retain maintenance and use the separately approved manual API-only recovery procedure. Clear the write marker only after success is confirmed. No DB query or migration is part of this proposal.

**M18.3D — graceful Zen PostgreSQL recovery (separate explicit approval, production DB-access approval and maintenance window).** Require a fresh coordinated DB/Knowledge backup with verified checksums/listing and API write quiescence. Target only the verified Zen DB unit/container; use a graceful systemd-managed interruption, not crash/failure injection. Keep the write-maintenance marker active. After backup, clear restart inhibition only if the approved test is intended to verify the DB unit's automatic API recovery; otherwise preserve inhibition and explicitly plan an operator-mediated API start. Expect Zen API outage because it is `BindsTo`/`PartOf` DB; DB readiness is bounded to 90 seconds and unit startup to 120 seconds, followed by API readiness. Agree an overall window/abort ceiling before action; stop if DB health, identity, permissions, checksums, or API readiness fail. Post-recovery integrity checks require separately approved DB access. Never recreate the DB container/volume or run migrations. Other apps use separate containers/networks, but host resource contention and operator targeting errors could affect them; verify their identities/states before and after.

**Full VPS reboot is optional and is not a release requirement.** If the owner later wants that exercise, obtain separate server-wide approval and a maintenance window. Inventory all applications—including stopped containers without assuming they are unused—confirm out-of-band console/SSH recovery and network access, service ordering, rootless lingering, Caddy/proxy and DNS reachability, and per-application owners. A reboot can interrupt every server application and network service.

At the time this M18.3A preflight was written, no service recovery or failure-injection drill had been performed. M18.3B was subsequently run using the owner-approved isolated synthetic scope documented below. M18.3C/D, reboot, production DB access and infrastructure changes remain unperformed and require their own approval.

## M18.3B-R1 — Isolated service recovery (2026-12-15)

The owner approved an owner-managed cleanup handoff. The reserved isolated environment was used; no production-derived data, production credentials, mounts, ports, services or routes were used. Initial capacity was 4 CPUs, approximately 5.9 GiB available memory and 12 GiB free disk. Synthetic credentials were generated in a mode-0700 private directory. The disposable API was limited to 1.5 CPUs/1 GiB and PostgreSQL to 1.5 CPUs/768 MiB. The internal-only network had no host port mappings. Only the two approved containers, one network, two volumes, two runtime user units and private work directory were created.

The test used private copies of `zen-container-supervisor.sh`, `zen-container-stop.sh`, `zen-api-start-condition.sh`, `zen-db-ready-post.sh`, `api-stop.sh`, `api-start.sh`, `lib/zen.sh` and `lib/zen-systemd.sh`. Adaptations were limited to the exact test root, reserved resource/unit names, synthetic secret paths, private inhibition/maintenance paths, and accepting no API host-port binding. Supervisor branches, checks, wait loops, attach/start behavior and inhibition logic were retained. Test unit restart delay was 2 seconds rather than production's 10 seconds to bound the exercise; the start limit remained three starts per five minutes. Units were runtime-enabled only, never enabled for host startup. All nine source SQL migration files were applied in order as the synthetic migrator. To make the disposable application-compatible fixture, the standard Prisma metadata table and matching checksum rows were created manually; Prisma Migrate CLI execution/status was not verified. No production migration command or data was used.

Podman could not connect to the user systemd socket to schedule container healthchecks. The test therefore invoked `podman healthcheck run` explicitly. Scenario C delayed that health observation by eight seconds; PostgreSQL itself had become ready before the delayed probe, so this is evidence for the supervisor's health gate, not a slow PostgreSQL recovery measurement. Scenario H replaced the healthcheck script only inside the disposable API container, observed unhealthy state, then restored the original file and verified its healthy/readiness recovery.

| Scenario | Expected / actual result | Timing and identity/data evidence |
|---|---|---|
| A — normal startup | Pass with the explicit healthcheck adaptation. DB unit/container started first; API remained stopped until DB health was observed, then API liveness/readiness returned 200. | About 9.7 s to API readiness; DB/API IDs remained `c25a8edc26dd` / `d460aafeca87`; no migration or replacement occurred during startup. |
| B — unexpected API exit | Pass. `SIGKILL` interrupted only the disposable API process; systemd/supervisor restarted the same container. | About 6.8 s; API unit restart count 0→1; API ID unchanged; readiness 200. |
| C — delayed PostgreSQL readiness | Pass for delayed health observation; actual server startup delay was not simulated. API stayed exited/inactive while DB health was `starting`, then became ready after the explicit successful probe. | Eight-second probe hold; about 16.2 s total to API readiness. |
| D — PostgreSQL interruption/recovery | Pass. Gracefully stopping disposable PostgreSQL caused the DB unit to start the same container; DB recovery queued API recovery. | About 14.8 s; DB unit restart count 0→1; DB/API IDs unchanged; synthetic account aggregate remained 1→1; API readiness 200. |
| E — restart-limit exhaustion | Pass for bounded fail-closed retry. A private config copy pointed the API supervisor at a deliberately missing expected resource; no container was created. | Three starts in about 12.3 s with test-only 2-second delay, then systemd `start-limit-hit`; unit restart count reached 3. Configuration was restored and service recovered. This is a missing-resource failure fixture, not an application crash fixture. |
| F — deliberate shutdown | Pass for API. `systemctl --user stop` stopped the API container, did not cause an automatic restart, and explicit start restored readiness. | Restart count stayed 0→0 for the deliberate stop; exact elapsed time was not captured. The final deliberate DB unit stop ended with systemd result `exit-code`/143 although PostgreSQL shut down gracefully and stayed stopped; see M18.5 follow-up. |
| G — maintenance/deployment inhibition | Pass for the supported API stop/start path. The private maintenance marker and inhibit marker were set; DB recovered while the API stayed stopped; explicit API start cleared the markers and restored readiness. | API stayed exited throughout inhibited DB recovery; no tracking module was exercised or mutated; the synthetic account remained intact. |
| H — running but unhealthy API | Pass; limitation reproduced. A test-only failing healthcheck made the container `running/unhealthy`; API systemd unit stayed active and did not restart it. Restoring the original in-container healthcheck returned health/readiness to normal. | Four failed probes to unhealthy; container ID unchanged; API unit restart count stayed 0→0. Healthchecks were manually invoked due the Podman timer limitation. |
| I — missing/unexpected resource | Missing-resource case passed: supervisor emitted a sanitized missing-container error and did not create a replacement. An unexpected but present API image/config identity was not injected. | Same reserved resources remained isolated; identity substitution remains unverified. |

At pre-cleanup inspection, the test API and DB container IDs were `d460aafeca878ac926f8e24e95628416a6116ecc067a805580116bf86fe7338c` and `c25a8edc26ddaaf7020e57059bfffc8ea4e51718034fd759730a5d052bbd535f`. The exact cleanup inventory and owner procedure are below. On 2026-12-15, the owner confirmed cleanup and this checkpoint reverified both containers, both volumes, the network, both temporary units and private directory absent. Volume removal does not prove secure erasure.

The original M18.3B evidence confirmed the unhealthy-running API gap and a deliberate DB stop reported exit 143. M18.5 source changes now add bounded liveness observation and clean intentional DB-supervisor shutdown. These fixes have database-free tests but no production restart or live recovery test; they are not yet deployed.

The database-free operations suite newly passed 46/46 (zero failures/skips). These are separate from live container/systemd evidence. M18.3B's source state at that time was unchanged. The owner later completed cleanup; final exact absence checks are recorded below.

### Historical owner cleanup procedure (completed; do not rerun)

Use the rootless Podman owner account `sathadmin`. Before removal, verify the exact identities below and that both test containers remain exited. Do not include production objects: `sathsec-zen-api`, `sathsec-zen-db`, `sathsec-zen-net`, `sathsec-zen-pgdata`, `sathsec-zen-knowledge-data`, backups, or any unrelated containers/volumes.

| Type | Exact identity |
|---|---|
| DB container | `m183b-20261215-76c3b79b-db` — `c25a8edc26ddaaf7020e57059bfffc8ea4e51718034fd759730a5d052bbd535f` |
| API container | `m183b-20261215-76c3b79b-api` — `d460aafeca878ac926f8e24e95628416a6116ecc067a805580116bf86fe7338c` |
| Network | `m183b-20261215-76c3b79b-net` — `5cb08639141abb831196d4adac920b248be4ca7de991a63ff7fddee157c18272` |
| Volumes | `m183b-20261215-76c3b79b-dbdata`, `m183b-20261215-76c3b79b-knowledge` |
| Runtime unit files | `/run/user/1000/systemd/user/m183b-20261215-76c3b79b-db.service`, `/run/user/1000/systemd/user/m183b-20261215-76c3b79b-api.service` |
| Private work/config/credentials/markers/log | `/var/tmp/sathsec-zen-m183b-20261215-76c3b79b` |

Pre-checks:

```sh
systemctl --user show m183b-20261215-76c3b79b-db.service m183b-20261215-76c3b79b-api.service -p ActiveState -p UnitFileState -p NRestarts
podman inspect m183b-20261215-76c3b79b-db m183b-20261215-76c3b79b-api --format '{{.Id}} {{.Name}} {{.State.Status}} {{json .Config.Labels}}'
podman network inspect m183b-20261215-76c3b79b-net --format '{{.ID}} {{.Name}} {{.Internal}} {{json .Labels}}'
podman volume inspect m183b-20261215-76c3b79b-dbdata m183b-20261215-76c3b79b-knowledge --format '{{.Name}} {{.Mountpoint}} {{json .Labels}}'
realpath -e /var/tmp/sathsec-zen-m183b-20261215-76c3b79b
```

The following exact commands record the owner-approved cleanup performed at the time. Cleanup is complete; do not rerun them. They are retained as a historical audit record.

```sh
podman rm m183b-20261215-76c3b79b-api m183b-20261215-76c3b79b-db
podman volume rm m183b-20261215-76c3b79b-dbdata m183b-20261215-76c3b79b-knowledge
podman network rm m183b-20261215-76c3b79b-net
rm -- /run/user/1000/systemd/user/m183b-20261215-76c3b79b-api.service /run/user/1000/systemd/user/m183b-20261215-76c3b79b-db.service
systemctl --user daemon-reload
rm -r -- /var/tmp/sathsec-zen-m183b-20261215-76c3b79b
```

Post-check with these exact commands and expect each resource to report absent / each unit to report `not-found`:

```sh
podman container exists m183b-20261215-76c3b79b-api && echo STILL_PRESENT || echo absent
podman container exists m183b-20261215-76c3b79b-db && echo STILL_PRESENT || echo absent
podman volume exists m183b-20261215-76c3b79b-dbdata && echo STILL_PRESENT || echo absent
podman volume exists m183b-20261215-76c3b79b-knowledge && echo STILL_PRESENT || echo absent
podman network exists m183b-20261215-76c3b79b-net && echo STILL_PRESENT || echo absent
systemctl --user show m183b-20261215-76c3b79b-api.service m183b-20261215-76c3b79b-db.service -p LoadState
test ! -e /var/tmp/sathsec-zen-m183b-20261215-76c3b79b && echo private-path-absent
```

Do not claim secure erasure. The owner completed the approved manual cleanup; subsequent checks confirmed exact absence. Volume removal does not prove secure erasure.

### M18.5 health-monitor source correction

The packaged `backend/healthcheck.mjs` probes `/api/v1/health/live`; M18.5 adds a bounded direct loopback liveness check to the existing supervisor after startup grace and restarts only after repeated failures while PostgreSQL is healthy. It preserves the existing unit rate limit, maintenance/deployment inhibition, container identity, and no-migration/no-recreation behavior. Readiness failures during database recovery do not by themselves trigger API restart. The correction is source-tested only; no production service restart or runtime recovery was performed.

### M18.3B production preservation check

Final non-mutating checks matched the production M17 API ID/image, PostgreSQL ID/image, internal Zen network, database and Knowledge volumes, API `127.0.0.1:4310` binding, no published PostgreSQL port and active/enabled Zen units (both restart counters 0). Direct and public liveness/readiness returned HTTP 200. The active frontend index remained `b403e2bfc90a0f99c7c77bf3f1f088b199801e01dfec13b4256b20e0ac166081`; all 41 M17 manifest entries matched. The Prisma schema, nine source migrations and dependency lockfiles matched `HEAD` `344dc0b95d9549f55ab0231d581b15f3885f48a7`. No production database was accessed and no production or unrelated service was targeted. The owner later removed the disposable units and resources; current exact absence checks passed.

## Simplified final hardening — 2026-12-15

M18.3B cleanup is complete. Non-mutating checks confirmed the two reserved containers, two volumes, internal network, two temporary units and `/var/tmp/sathsec-zen-m183b-20261215-76c3b79b` are absent. The paired backup files retain their expected SHA-256 values and mode 0600; their parent `backups/` directory is mode 0700. Production M17 API/PostgreSQL IDs and images, Zen network/volumes, loopback API binding, active/enabled units and zero restart counters match the recorded baseline. Direct and public liveness/readiness are HTTP 200. All 41 local frontend manifest entries match the M17 index checksum. No production database was accessed.

Focused source corrections:

- `scripts/zen-container-supervisor.sh` checks API loopback liveness after a 30-second startup grace, then every five seconds. Three consecutive failures while PostgreSQL is healthy gracefully stop the existing container and return failure to the existing systemd restart policy. Existing restart limits, container identity checks, maintenance inhibition, startup ordering and no-recreation behavior remain in place. During a database outage the API liveness counter resets; DB-dependent readiness alone does not trigger an API restart. Deliberate TERM now exits cleanly from the DB supervisor.
- Knowledge PNG validation caps decoded raster output at 32 MiB (uploads remain capped at 5 MiB). This bounds per-image decompression but does not prevent aggregate memory pressure from many simultaneous uploads.
- Knowledge export checks the 500-file and 20 MiB expanded limits before ZIP compression, checks generated content and attachment bytes as they are packaged, fetches only export-needed relations in 20-row batches, and rejects oversized category sets. Existing ZIP download limit remains 25 MiB. No new dependency or schema change was made.

New database-free regression results: backend **148 passed**, frontend **84 passed**, operations **48 passed**; **280 total, zero failed/skipped**. Focused Knowledge archive/storage/export tests passed 12/12; supervisor behavior passed in the full 48-test operations suite, including running-but-unhealthy recovery and clean deliberate shutdown. TypeScript, ESLint, Prisma validation and matching client generation, backend build, guarded external frontend build, shell/Node syntax checks, systemd unit verification, `git diff --check`, and full/production dependency audits passed; both audits report zero vulnerabilities. The frontend build output was `/tmp/sathsec-zen-m18-final-20261215`. No database or live-browser test was run. The nine migrations, Prisma schema and lockfile are unchanged.

### Practical retention and remaining recovery limits

Do not automatically delete Tasks/outcomes, Timetable history, Water/Sleep/Training records, Knowledge articles/revisions, or notification history. Existing session expiry and the documented 365-day SecurityEvent preview remain the only established policies; no retention SQL or cleanup ran. Keep database and Knowledge backups paired, protected with current private permissions, and verify checksums. An encrypted off-host copy, backup cadence, key custody and retention period still need owner decisions; there is no verified RPO/RTO. Avoid automatic temporary or release-artifact cleanup until a separate exact-scope policy is approved.

The new liveness monitor waits five seconds between bounded probes after its 30-second startup grace; each probe has a four-second maximum. Failure-injection behavior was not runtime-tested in production. M18.3C API and M18.3D PostgreSQL production drills remain deferred. A full VPS reboot is optional and is not required for release.

### M18 final hardening deployment — 2026-12-15

The approved API-only release is active. Candidate API image `09ad6911a32198be4c9a908c4e73429352898ee8bc458e1b6190edf32b50f6fe` runs in container `0c69089c2ec955c94af7445205e88b7859b948fa4d7f905e809f6ddd4066bccf`. The prior M17 image `612cb11202674b9c51b50a2539a1831e02dc6b00cfe2f6f0ee08f43b77b1f249` remains available under rollback tags; prior supervisor and lifecycle files are privately preserved at `backups/m18-final-20261215-supervisor-rollback` with a verified checksum file. No frontend release was needed or changed: the local M17 index remains SHA-256 `b403e2bfc90a0f99c7c77bf3f1f088b199801e01dfec13b4256b20e0ac166081`, and all 41 local manifest entries match.

Direct and public liveness/readiness returned HTTP 200. Unauthenticated Dashboard, reminder preferences and session/attachment probes were rejected (401); untrusted Origin and missing-CSRF mutation probes were rejected (403), with private `no-store` on the protected mutation response. All 40 public hashed M17 assets returned HTTP 200 with expected MIME types and manifest-matching bytes. Cloudflare-transformed public SPA HTML has a different raw digest from the local index; its referenced assets were checked directly. No Cloudflare or Caddy changes were made.

The existing PostgreSQL container/image, internal network, database volume and Knowledge volume/mount remain unchanged; PostgreSQL has no published host port and API binding remains `127.0.0.1:4310`. Both Zen user services are active and enabled with zero restarts; the corrected API supervisor script is the running service process. No migration ran, and the Prisma schema, all nine migrations and dependency lockfiles remain unchanged. The source regression evidence for this exact candidate is backend 148, frontend 84 and operations 48 (280 total), all passing; these were run before deployment and are not post-deployment tests. The known Podman health-check timer warning appeared during container replacement; explicit bounded liveness/readiness checks passed and the service is healthy.

The liveness recovery logic is source-tested but has not been verified through production failure injection. Owner browser acceptance is pending. M18.3C/D remain deferred; no VPS reboot is required. M19 should wait for owner acceptance of this release. Existing backup and recovery limitations, including no verified off-host backup/RPO/RTO, remain.
