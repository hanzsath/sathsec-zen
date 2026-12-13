# Architecture

## Approved baseline

Owner-approved product and data semantics are listed in [ARCHITECTURE-DECISIONS.md](ARCHITECTURE-DECISIONS.md). The target remains a single-owner modular monolith with PostgreSQL and domain-owned models. Share date/time utilities and recurrence/lifecycle conventions, but preserve strong module-specific relationships. Keep definitions, planned occurrences, actual execution, outcomes, and recovery links distinct where relevant. Calendar and dashboard views aggregate canonical records. This is an approved direction, not a claim that the shared tracking foundation or future module schema exists.

Use UTC for actual instants and fixed `Asia/Colombo` local dates/wall-clock values for calendar attribution and recurrence, per AD-010. Preserve historical local dates. Do not expose timezone switching. Some existing code still reads configured account timezone settings and requires later alignment; this target policy is not a claim that those implementations have already changed. Database changes and all database-backed tests remain separately gated. See AD-001, AD-008, and AD-010.

Do not introduce a universal polymorphic activity table, general activity audit log, additional database, microservice, queue, or scheduler without a concrete requirement and separate review. Meal Tracker and the other items listed under AD-009 are excluded.

## Proposed topology

```text
Browser
  └─ HTTPS via future Caddy site configuration
       └─ frontend static assets + same-origin /api/v1 proxy
            └─ Express API (Node.js, TypeScript)
                 ├─ Prisma ORM
                 ├─ PostgreSQL 16 (private Podman network only)
                 └─ scheduled notification worker (same backend image/process role)
```

Prefer same-origin API requests so session cookies and CSRF/origin rules stay simple. Caddy is a future deployment layer; M0 makes no production Caddy changes. A frontend development server can proxy `/api` to the API during local development.

## Monorepo layout

```text
frontend/
  src/{components,pages,features,layouts,hooks,services,styles}
backend/
  src/{modules,middleware,config}
  prisma/{schema.prisma,migrations}
prisma.config.ts         # Prisma 7 CLI config at repository root
infra/                 # Podman compose/quadlet and future Caddy example
scripts/               # local start/stop, secret preparation, backup, restore verification
docs/                   # project, requirements, architecture, database, API,
                        # security, design-system, roadmap, deployment
```

Feature modules own route handlers, schemas and service logic; shared middleware handles authentication, CSRF/origin, validation, errors and request IDs. React pages use Router, TanStack Query for server state, small reusable UI components and feature-local styles. Keep all styling in CSS files, tokens centralized.

## Frontend UI foundation (M3)

The frontend mounts the existing `AuthProvider` around a route tree. A protected parent route waits for session initialization and encloses the reusable `AppShell`; feature routes are nested below it and lazy-loaded. Login remains outside the shell, the root redirects to `/dashboard`, and unknown paths show a generic not-found page. `AppShell` owns the minimal header, responsive collapsible sidebar, notification empty presentation and main content outlet.

Shared UI primitives and their stylesheet live under `frontend/src/components/ui/`. Layout CSS is in `frontend/src/layouts/`; page and feature CSS is colocated with its component. The token/reset/global CSS layer is under `frontend/src/styles/`. The M3 dashboard and unimplemented module pages remain explicit empty/unavailable foundations. The M4 Tasks page uses feature-local API services and TanStack Query hooks, validates through the versioned REST API, and uses the shared UI components plus `features/tasks/tasks.css`. M4 summary utilities are available for later dashboard aggregation in M8; the dashboard itself remains unchanged.

## Authentication (M2)

The account table's unique singleton key enforces one owner in PostgreSQL. An interactive CLI uses the app DB role to create or recover that owner. The API hashes passwords with Argon2id; opaque session tokens are issued only in an HttpOnly cookie and stored as SHA-256 hashes. `LoginAttempt` provides atomic account/IP throttles. Authentication middleware runs before all personal API routes by default; public health and auth routes are mounted earlier. Migration `20261126120000_auth_session_controls` is applied and its session absolute-expiry/CSRF fields and `login_attempts` table were verified. The owner has manually created the single account.

The browser holds only the CSRF token in memory. Same-origin API requests carry cookies automatically and add the token in a header for unsafe methods. A strict origin allowlist applies to every unsafe auth operation. Express proxy trust stays disabled until a deployment defines a narrowly trusted proxy address. Current API IP controls see the Vite/host-side socket peer, not each remote browser. Account/IP cooldowns both reject before Argon2 when active; CLI recovery can clear restrictions. Future Caddy must be isolated on a private network, use a fixed address, overwrite untrusted forwarded headers, and be the only explicitly trusted proxy hop.

## Data flow and operations

The browser calls a versioned REST API. Express validates request bodies, query parameters and path IDs with Zod, authenticates the session, then invokes module services. Prisma 7 uses `@prisma/adapter-pg` and node-postgres. A centralized error boundary emits stable JSON errors without stack traces or secrets in production. Mutations return canonical records and the frontend invalidates affected query keys.

The authenticated Tasks module uses strict request schemas and owner-scoped services. M8 uses fixed Asia/Colombo calendar dates for new scheduled dates and deadline instants. Terminal outcomes are appended transactionally to `TaskOutcomeHistory`; missed recovery creates a new task linked by `recoveryOfTaskId`. Stale task edits use `expectedUpdatedAt`; history corrections append a linked replacement outcome. Historical terminal records without history remain labeled legacy and are not backfilled on reads.

The Timetable module uses `Routine`, effective-dated `RoutineVersion`, exceptions, and `RoutineOccurrence`. M8 aligns source calculations to fixed Asia/Colombo while leaving historical stored timestamps/dates unchanged. Daily planned activities are expanded on demand; outcome writes resolve the applicable version and exception, then serialize on the owner row to prevent cross-version duplicate slots. Recorded rows snapshot title and plan and take precedence over later definition edits. Actual start/end are UTC instants and may cross midnight. Frontend feature services/hooks and styling remain within `features/timetable/`.

M8 source work has database-free and scoped isolated PostgreSQL verification. The sixth migration and all six fresh-chain migrations were tested only in disposable PostgreSQL 16 databases; production rollout remains unverified. M8.5 exercised Task and Timetable integration suites (14 and 28 cases), task history runtime privileges, key constraints, occurrence snapshots, and selected concurrent duplicate/stale requests. It did not verify every requested race or M5 API compatibility. Timetable outcome corrections require explicit confirmation and optimistic concurrency but overwrite the occurrence's current outcome because the schema has no separate correction history. Archived definitions remain visible as historical information and read-only in the manager.

Water M6 uses fixed `Asia/Colombo` and stored `WaterEntry.localDate` for daily aggregation. Its fifth migration is applied in production; legacy NULL dates remain unresolved and are excluded from verified daily totals. Goal updates use an integer revision token. See `WATER.md`. M7's shared pure date helpers are in `backend/src/shared/tracking-time.ts` and M8 Task/Timetable date calculations now use the fixed zone. Account timezone settings remain in the schema for other existing settings behavior, but do not control these modules.

Reminder processing should use a backend worker loop with database-backed deduplication keys and transactional inserts. A bounded lookahead computes due reminders; it must tolerate restarts and concurrent worker execution. The dashboard currently aggregates by requested local date and configured timezone; future behavior follows the fixed `Asia/Colombo` policy in AD-010.

## Recurrence model

Routine definitions are versioned by effective date. Each version contains recurrence weekdays, local start/end, descriptive metadata and reminder settings. Occurrence rows are generated only for a bounded horizon or on demand and uniquely keyed by routine version plus local occurrence date. Exceptions identify a specific occurrence and represent skip, reschedule or status override. Editing future schedules creates a new effective version; old versions/occurrences remain queryable. Details are in `DATABASE.md`.

## Configuration and dependency policy

Validate environment configuration at startup and fail closed. Keep `.env` and secret files out of Git; provide placeholders only in `.env.example`. Pin compatible package versions and commit lockfiles. Avoid additional queues, caches, UI frameworks or date libraries until a concrete requirement warrants them.

### Selected versions (M1)

Node 24 (container image `node:24-alpine`; host preflight 24.18.0), React/React DOM 19.3.1, Vite 8.3.8, TypeScript 6.0.3, ESLint 10.15.0 with typescript-eslint 8.74.0, React Router DOM 7.18.7, TanStack Query 5.108.4, Lucide React 1.81.0, Recharts 3.11.1, Inter Variable 5.3.0, Express 5.3.0, Prisma/Client/PG adapter 7.10.1, Zod 4.6.7, Helmet 8.3.0, Pino 10.4.0, pino-http 11.0.0, node-postgres 8.23.1, Argon2 0.45.2, cookie 2.0.2, express-rate-limit 8.7.5, and PostgreSQL 16 Alpine. Exact JS package versions are in package manifests and lockfiles.

Prisma CLI pins vulnerable `effect@3.20.0`; root `package.json` uses npm's documented override mechanism to resolve `effect@3.22.5` (same 3.x line, above the advisory's patched minimum 3.22.1). Full and production audits report zero vulnerabilities. The production API image installs only backend production dependencies from `backend/package-lock.json`, which excludes Prisma CLI and Effect entirely. Prisma CLI remains in the isolated one-shot migration image.

### Database connectivity

PostgreSQL is `sathsec-zen-db:5432` only on private internal network `sathsec-zen-net`. The API container connects with the app secret and publishes only on `127.0.0.1:4310`; host Vite on `127.0.0.1:5174` proxies `/api` there. Prisma migrate deploy runs in a one-shot container on the same network with a separate migrator secret. No host DB connection or database port is used.

## Deployment boundary

The application database is isolated from all existing Podman projects. Proposed names are `sathsec-zen-db`, `sathsec-zen-pgdata`, and `sathsec-zen-net`. PostgreSQL is not published. The app service is exposed only to the reviewed reverse proxy path. No deployment, firewall, Caddy, or public exposure changes are authorized by M0.
