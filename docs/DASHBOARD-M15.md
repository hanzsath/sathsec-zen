# M15 Dashboard & Application Shell

## Scope

M15 adds a read-only dashboard and replaces the authenticated horizontal header with a compact responsive sidebar. M14 remains complete; M10–M13 remain deferred; M16–M18 are preserved. No schema or migration change is part of M15. Meal Tracker remains excluded.

## Shell

- Branding, six active module links and the authenticated username live in the sidebar. Sleep remains routable but is hidden from active navigation.
- The sidebar collapses to an icon rail and stores only that UI preference in `localStorage`.
- On mobile, the sidebar opens as a focus-managed drawer with backdrop, Escape dismissal and close-on-navigation.
- The profile popover links to existing account/settings/notification sections and uses the existing CSRF-protected logout flow. The Settings destination is existing functionality; notification delivery remains deferred.
- Authenticated pages have no horizontal application header or footer.

## Dashboard contract and semantics

`GET /api/v1/dashboard/summary` is authenticated and returns `Cache-Control: no-store, private`. It accepts no request data, scopes all reads to the authenticated account, and performs no writes.

- Tasks: count scheduled/deadline-relevant tasks today, completed and pending today, all active overdue pending tasks, and return small bounded today/actionable lists. Archived records are excluded; history rows are not counted as tasks.
- Timetable: reuses the on-demand daily projection. It persists no occurrence, does not mark a missed activity, and distinguishes elapsed unrecorded activities.
- Water: groups entries by stored Sri Lankan calendar date for seven days, resolves the effective goal separately for each date, and reports unresolved legacy-attribution count without changing it.
- Training: counts the current Colombo Monday–Sunday week by status and type, ignores superseded corrections (`correctedBy: null`), and does not include planned sessions in recorded-session totals.
- Knowledge: returns active/favorite counts and at most five article metadata rows; Markdown bodies and attachment data are not selected.

Queries use existing account/date indexes, aggregate counts or explicit limits. The timetable daily projection reads at most 500 routines/occurrences, 20 relevant versions per routine and 20 matching exceptions per version, and flags an agenda truncated above 500 activities. No cache, schema, external chart package or dashboard mutation was added.

## Verification

The dashboard service tests cover Colombo day/week boundaries, task owner scoping and bounds, water-goal semantics, and activity-state projection. Frontend tests cover loading/error/retry, empty and populated states, private article-body exclusion, sidebar navigation, collapsed preference, profile menu, username, logout and mobile drawer behavior. These are database-free tests; they do not prove live PostgreSQL query performance or production browser behavior.

Final database-free regression: backend 112 passed, frontend 73 passed and operations 38 passed (223 total; zero failures/skips). Matching no-install Prisma Client generation, backend/frontend TypeScript, ESLint, Prisma validation, isolated backend/frontend builds, shell/Node syntax checks, systemd unit verification and `git diff --check` passed. Full and production dependency audits reported zero advisories. No schema or migration changes were made.

## M15.4 production release

On 2026-12-14, the M15 API and frontend were deployed under the existing Zen maintenance boundary. The API candidate reused the immutable M14 runtime image and overlaid the locally compiled backend output; this kept the existing production dependencies and avoided dependency installation. API image `eeeb737402941457f6aeb70d562d8b25430af1d982850d88d1d42d9c9b9d8e85` runs in container `6be5ba17b1f63c10229ca5c736a25d7ca4d00c15169e37b745ae56c92c2ef698`. It uses the existing production configuration, loopback binding, Knowledge volume, and read-only runtime password mount. The previous M14 API image is retained as `localhost/sathsec-zen-backend:rollback-20261214T093856424879123`.

The frontend was activated by copying 38 content-hashed assets and atomically replacing `index.html`; existing assets remain available. Index SHA-256 is `8c4395be8acd3a329fbc3a355765bc8470e2155cd419634ad29bdf064806e572`. The 39-file M15 frontend checksum manifest is `backups/frontend-releases/m15.4-20261214.sha256`. The M14 frontend rollback tree and manifest are `backups/frontend-releases/m14-pre-m154-20261214T093842Z` and `backups/frontend-releases/m14-pre-m154-20261214T093842Z.sha256`; its index SHA-256 is the prior `f9f48646e5023d3655968b0473fe1563a6231a81a4055a9532964ac87b014c8b`.

All ten public SPA routes returned HTTP 200 after activation. Main, Dashboard, CSS and shared UI assets returned expected content types and matched staged bytes. Direct and public liveness/readiness returned 200. Unauthenticated Dashboard, Tasks, Timetable, Water, Training, Knowledge and attachment routes returned 401 with `no-store`; an untrusted-Origin logout request returned 403. No authenticated production requests or writes were made. The eight migrations and Prisma schema are unchanged, and the restricted read-only migration status check found eight applied migrations with none pending or unresolved. PostgreSQL container/image, private network, database volume, Knowledge volume, API loopback binding and service supervision remained intact. The maintenance marker and restart inhibition were cleared after checks passed.

Database-free checks executed for this release passed: backend 112, frontend 73 and operations 38 (223 total). TypeScript, ESLint, Prisma validation, isolated builds, shell/Node checks, systemd verification and `git diff --check` passed; dependency audits reported zero vulnerabilities. The separate M15.3 Dashboard PostgreSQL suite (4 passed) and Knowledge PostgreSQL suite (11 passed) are historical isolated evidence, not production tests. The owner subsequently reported authenticated browser acceptance PASS; individual browser scenarios are not inferred. No independent live-browser visual test was run during M15.4.

## M15.3 verification

On 2026-12-14, the established rootless Podman/PostgreSQL 16 harness applied all eight existing migrations in a dedicated internal network and volume with fresh test-only credentials and no published database port. The eight-migration fresh chain and seven-to-eight upgrade passed; synthetic M9 Training data was preserved and no Knowledge rows were seeded. The test-only transactional failure rolled back, Prisma recorded and blocked the failed attempt until isolated rollback resolution, and replay reached eight successful migrations. A verified conflicting lock produced the configured five-second migration lock timeout (7.3 seconds wall time including Prisma startup); no partial schema or grant changes remained. The immutable M9 compatibility probe passed representative authenticated Task, Timetable, Water and Training reads against the isolated eight-migration database.

The Knowledge PostgreSQL API suite passed 11 tests. The new Dashboard PostgreSQL API suite passed 4 tests using synthetic owner data: authentication/no-store, Colombo date and week semantics, active/archived tasks and articles, effective task and Training history, chronological timetable projection, water-goal history and legacy-date count, empty-account projection, comparison with existing module services, private article-body exclusion, and unchanged record counts across dashboard reads. No occurrence or other tracking row was created by a dashboard request. These database-backed checks used only the marked disposable database. All eight migration files, the Prisma schema and the approved eighth-migration checksum remained unchanged.

The database-free suites passed again: backend 112, frontend 73 and operations 38 (223 total; zero failures or skips). TypeScript, ESLint, Prisma validation, isolated builds, shell/Node syntax, systemd verification and `git diff --check` passed; full and production audits each reported zero vulnerabilities. The frontend build included the lazy Dashboard and existing module bundles and was written outside `frontend/dist`.

No installed browser executable, browser automation package or connected browser tool was available. Sidebar/profile interactions have jsdom coverage and responsive CSS includes desktop/tablet/mobile breakpoints, but the requested 1920, 1366, 1024, 768 and 390 pixel live viewport checks were not run. Visual acceptance remains pending; CSS and jsdom results are not presented as live visual verification.

The disposable container, network, volume, credentials, and harness workspaces were removed by the harness's identity-checked cleanup. Production M14 container/image, PostgreSQL, private network, database and Knowledge storage volumes, API loopback binding, enabled services, and frontend index hash were unchanged on non-mutating inspection. No production database or attachment contents were accessed.

## Limitations

- Notifications currently link to existing Settings; notification delivery remains M17.
- The dashboard is a read-only summary, not advanced analytics.
- Routine projections are bounded as described above; unusually large histories may require explicit pagination and broader version review.
- Existing unresolved Water dates remain unattributed until handled through the Water workflow.
- No live-browser visual test was run for M15.4; authenticated visual and real-data acceptance remains with the owner.
- Database restore, host reboot recovery and PostgreSQL failure recovery remain unverified.
