# SatHSec-Zen

SatHSec-Zen is a private, single-owner productivity workspace for tasks, schedules, personal tracking and notes. The v1.0 interface uses the Zen Monochrome design system and is deployed at [zen.sath-holdings.com](https://zen.sath-holdings.com).

## Features

- Tasks with deadlines, outcomes, history and recovery.
- Recurring timetable activities and recorded occurrences.
- Water and sleep tracking with configurable goals.
- Calisthenics and yoga plans and session history.
- Private Markdown Knowledge Base with categories, search, revisions and image attachments.
- Read-only dashboard summaries, privacy/session management and optional in-app reminders.
- Responsive shell with collapsible navigation and compact Settings sections.

Reminders are disabled until explicitly enabled per module. They are evaluated while an authenticated application session is open; they are not background or push notifications. The application uses Asia/Colombo for tracking dates and recurring schedules.

## Technology and architecture

- Frontend: React 19, TypeScript, React Router, TanStack Query, Vite and Vitest.
- API: Node.js, Express 5, TypeScript, Zod and Prisma 7.
- Database: PostgreSQL 16.
- Runtime: rootless Podman, private database network, user systemd services and Caddy HTTPS reverse proxy.

The API is the authorization boundary. Records are owner-scoped from the authenticated session. PostgreSQL has no published host port; production API traffic is bound to `127.0.0.1:4310`. Knowledge attachments use private persistent storage. The database runtime and migration roles are separate. See [SECURITY.md](SECURITY.md), [deployment documentation](docs/DEPLOYMENT.md) and [the recovery runbook](docs/RECOVERY-RUNBOOK.md).

## Local development

Requirements: Node.js and npm versions compatible with the lockfile, plus the project's already provisioned rootless Podman development environment. The helper scripts start existing resources; they do not create a fresh database environment.

```sh
git clone https://github.com/hanzsath/sathsec-zen.git
cd sathsec-zen
npm ci
cp .env.example .env
npm run secrets:prepare
```

Edit `.env` for local-only settings and replace every `REPLACE_ME` value with a generated local secret. Keep `.env` and `infra/secrets/` private and untracked. Provision the development PostgreSQL container, network and volume using the instructions in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/operations/COMMANDS.md](docs/operations/COMMANDS.md). Do not point development tools at production.

```sh
npm run db:health
npm run dev
```

The frontend is served at `http://localhost:5174`; stop its foreground process with Ctrl-C. `npm run dev:stop` stops only the API and leaves PostgreSQL running. `npm run db:start` and `npm run api:start` operate on existing resources and fail closed when required resources are missing. Authentication bootstrap and recovery are explicit interactive commands: `npm run auth:bootstrap` and `npm run auth:recover`.

## Configuration

`.env.example` contains development placeholders, not deployable secrets. Main settings include application origins, local API port, PostgreSQL connection/secret-file paths, backup location, `Asia/Colombo`, and Knowledge storage/upload limits. Production secrets are provided through protected secret files and the deployment runtime, not Git or the frontend. See [configuration and deployment details](docs/DEPLOYMENT.md).

## Development commands

```sh
npm run dev:frontend       # Vite only, loopback port 5174
npm run typecheck
npm run lint
npm test                   # backend, frontend and operations suites
npm run db:validate
npm run db:generate
```

Frontend verification builds must use the guarded wrapper and an explicit external output directory:

```sh
ZEN_FRONTEND_BUILD_OUTDIR=/absolute/path/outside/the/repository npm run build -w frontend
```

Never build verification output into the served `frontend/dist` directory. Deployment builds and atomic frontend activation are separate controlled procedures; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Database-backed integration suites require their own explicit isolated-test approval and must never target production.

## Deployment and operations

Production deployment is managed by the project's guarded scripts and runbooks. API replacement is API-only, migrations are a separately approved operation, and frontend releases publish hashed assets before atomically activating `index.html`. Do not use broad Compose recreation, database reset, or system-wide prune commands. Backup and restore operations must keep database and Knowledge attachments coordinated. See [deployment](docs/DEPLOYMENT.md), [commands](docs/operations/COMMANDS.md), and [recovery](docs/RECOVERY-RUNBOOK.md).

## Testing and release

`npm test` runs the database-free backend, frontend and operations suites. Use `npm run typecheck`, `npm run lint`, `npm run db:validate`, and `npm run db:generate` for source checks. Isolated PostgreSQL suites are separate and use synthetic fixtures. The v1.0 release records owner-reported acceptance of the deployed M19.2 interface; no individual browser scenarios are implied.

See [CHANGELOG.md](CHANGELOG.md) for v1.0.0 and [docs/ROADMAP.md](docs/ROADMAP.md) for completed and deferred work.
