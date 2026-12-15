# Frontend development (M3)

Run the private Vite development server from the repository root:

```sh
npm run frontend:dev
```

It binds to `127.0.0.1:5174` and proxies same-origin `/api` requests to `http://127.0.0.1:4310`. It does not restart or recreate the API or database. For remote laptop access, use the SSH tunnel documented in `AUTHENTICATION.md`; do not bind Vite to `0.0.0.0`.

`VITE_APP_TIMEZONE` is a public display setting, not a secret. It defaults to `Asia/Colombo` and can be changed in a local ignored `.env`. Tokens and other private values must never use a `VITE_` variable because Vite exposes those values to browser code.

## Code layout

- `src/layouts/AppShell.tsx` and `app-shell.css`: authenticated header, sidebar, mobile drawer and content outlet.
- `src/components/ui/`: shared controls/states and component CSS.
- `src/pages/auth/`: existing login flow and its CSS.
- `src/pages/app/`: Tasks, Timetable, Water, Sleep, Settings and not-found foundations.
- `src/features/dashboard/`: timezone-aware date, overview foundation and dashboard CSS.
- `src/router.tsx`: route tree and lazy feature/page imports; `ProtectedRoute` is above the shell.
- `src/styles/`: reset, design tokens and global styles.

M3 page foundations do not fetch module records, mutate server data, or expose non-functional save controls. Implement feature APIs and persisted UI only in the matching approved milestone. Sidebar collapse is a non-sensitive preference stored in localStorage. Authentication and CSRF remain in the existing context's memory/cookies.

## Checks

```sh
npm run typecheck -w frontend
npm run lint -w frontend
npm test -w frontend
ZEN_FRONTEND_BUILD_OUTDIR=/tmp/sathsec-zen-preview npm run build -w frontend
```

Tests use Vitest, jsdom and Testing Library; they do not connect to the API or database. CSS media queries and browser layout are not fully represented by jsdom. Use `BROWSER-VERIFICATION.md` for manual visual review at mobile, tablet, laptop and wide desktop widths.
# M5 timetable page

The timetable page is lazy-loaded at `/timetable`. Its API client and TanStack Query hooks are under `frontend/src/features/timetable/`; styles are in `timetable.css`. It reuses shared UI controls and the existing `/api/v1/categories` endpoint. Development requests remain same-origin through Vite's `/api` proxy; the app does not persist session or CSRF secrets in browser storage. Weekly schedule data is Monday-first; use the daily agenda for narrow screens. Timetable dates and recurring wall-clock times use the account timezone (Asia/Colombo fallback).

M5 frontend tests use mocked API hooks and synthetic fixtures. Use `docs/TIMETABLE.md` for the owner browser checklist. Frontend verification builds require `ZEN_FRONTEND_BUILD_OUTDIR` and the build wrapper resolves the target before invoking Vite. Choose a dedicated output directory outside the repository, such as `/tmp/sathsec-zen-preview`; Vite receives that explicit path with `--emptyOutDir`. The wrapper rejects the served `frontend/dist`, any symlink resolving to it, and any directory inside or above the workspace. Do not call Vite directly for verification builds. Production activation remains a separate reviewed procedure that stages content-hashed assets and atomically replaces `index.html`.
