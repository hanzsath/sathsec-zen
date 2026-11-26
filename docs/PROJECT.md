# SatHSec-Zen

**Plan. Focus. Live.**

SatHSec-Zen is a private, single-owner life management application for tasks, recurring weekly routines, water consumption and sleep journaling. Version 1 is a self-hosted web application intended for use by one person. It is not a SaaS product and has no public registration, roles, or multi-tenancy.

## Milestone status

- **M0 — complete:** planning documents and read-only environment inspection.
- **M1 — complete:** isolated rootless Podman PostgreSQL/API infrastructure is running, both foundation migrations are applied, backups and verification passed, and the M1 Git checkpoint is `0823073`.
- **M2 — implemented/deployed and locally checkpointed:** commit `6bc2a705a6d43402853779152124aa94920192f4`; migration `20261126120000_auth_session_controls` is applied and API is healthy.
- **M2.1 — stabilization complete:** final authentication stabilization checkpoint `f85f459`; direct Podman lifecycle scripts, account/IP cooldown behavior and isolated auth integration suite were verified. Fifteen database-backed tests passed in a temporary environment that was then removed. The candidate API is deployed API-only; main PostgreSQL/network/volume identities are unchanged.
- **M3 — UI foundation complete:** protected responsive application shell, routing, shared UI primitives, design tokens and non-functional feature page foundations. The owner reports that the application works correctly in a manual browser review. No database or API changes; feature data and controls remain future work.

## Product boundaries

Included in v1: authenticated single-owner access; dashboard with historical date selection; task and category management; recurring timetable with preserved occurrence history; water and sleep tracking; internal notifications; settings; export; Podman deployment and backup guidance.

Excluded: journal, meditation, exercise, reading or learning trackers, Pomodoro, goals, finance, AI, Telegram, n8n automation, calendar sync and multi-user features. Future integrations must not be represented as implemented capabilities.

## Environment inspection (2026-11-26)

- Workspace `/var/www/sathsec/sathsec-zen` was empty and is not a Git repository.
- Node.js 24.18.0, npm 11.16.0, Podman 4.9.3, `psql`, Caddy, and Git are available. PostgreSQL server/client version and current Caddy configuration were not inspected.
- Existing containers include `bookshop-db` (127.0.0.1:5432), `garageos-db` (127.0.0.1:5433), `sathsec-os-db` (stopped; configured for 5434), `sathsec-core-m1-postgres` (stopped; configured for 55432), and n8n services. These belong to other work and are not to be modified or reused.
- Existing Podman networks and volumes include `sathsec_os_network`, `sathsec-core-m1-net`, `sathsec_os_postgres_data`, and `sathsec_core_m1_pgdata`. Do not attach to, alter, or remove them.
- Listening ports included 80, 443, 2019 (Caddy admin), 3100, 4000, 4100, 4200, 5173, 5432, 5433 and 5678. There was no listener on 5434 or 55432 at inspection time, but stopped containers retain those port mappings. Ports must be rechecked immediately before any future bind.

## M1 decisions

1. Backend and PostgreSQL run in containers on the private internal network `sathsec-zen-net`; PostgreSQL has no host port. Backend publishes only to `127.0.0.1:4310` for local Vite proxying. Vite binds `127.0.0.1:5174`. Both were free at preflight; existing services on 4000/5173 are untouched.
2. Prisma migration runs as a one-shot service on the private network using `sathsec_zen_migrator`; API uses `sathsec_zen_app`. A separate bootstrap superuser credential is used only by database initialization and admin backup.
3. Exact dependency versions are recorded in manifests and lockfile; see `ARCHITECTURE.md`. Prisma 7 uses the PostgreSQL driver adapter.
4. Local dates/wall-clock times use PostgreSQL `DATE`/`TIME`; absolute timestamps use `TIMESTAMPTZ(3)`; default timezone is `Asia/Colombo`.
5. The monorepo follows the approved structure. Authentication code is prepared in M2; task/timetable/water/sleep feature modules remain future work.

## M2 and M3 boundaries

The additive M2 migration and API deployment were approved and verified. The owner created the single owner account and reports that the M3 application works correctly in a manual browser review; individual viewport or accessibility checks were not itemized. M3 is frontend-only: no schema, migrations, API replacement, or personal data operations. No production Caddy change is included.
