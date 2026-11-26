# Design system

## Direction

SatHSec-Zen is a quiet personal workspace: **Plan. Focus. Live.** The default is dark, with clear text hierarchy, comfortable spacing, fine borders, restrained color and short transitions. Avoid the density and visual noise of an administration console. There is no application footer, fabricated wellness score or placeholder statistic.

## Tokens and contrast

Tokens live in `frontend/src/styles/tokens.css` and are consumed by the global reset, component, layout and page stylesheets. The palette uses the M0 approved background `#0D1117`, sidebar `#11151C`, card `#161B22`, elevated surface `#1C2128`, border `#30363D`, primary lavender `#A78BFA`, text `#E6EDF3`, secondary text `#94A3B8` and muted text `#64748B`.

Module accents are consistent: Tasks `#34D399`, Timetable `#FBBF24`, Water `#38BDF8`, Sleep `#818CF8`, Settings `#94A3B8`. Semantic success/warning/error/information colors use green/amber/red/blue. Statuses also include text or icon labels; color is never the only cue. Calculated ratios are 14.64:1 for primary text on cards, 6.75:1 for secondary text on cards, and 6.95:1 for lavender on the app background. The requested muted `#64748B` is only used for nonessential trim/borders; it is not used for readable small text on dark surfaces. Accent indicators are not used as small text on dark surfaces.

Spacing follows a 4px base scale with common 8px increments. Cards use a 16px radius; controls use a softer radius. Typography uses the bundled Inter Variable font with system fallbacks. Page titles use a modest responsive size, body text has 1.5 line height, and content width is capped for wide displays.

## CSS and component organization

- `styles/reset.css`, `tokens.css`, `global.css`, and `app.css` provide browser reset, design values, shared behavior, and error/loading foundations.
- `components/ui/ui.tsx` contains reusable semantic controls and states; its styles live in `components/ui/ui.css`.
- `layouts/AppShell.tsx` and `layouts/app-shell.css` own the authenticated header, sidebar, mobile drawer and content frame.
- Each page/feature has a sibling CSS file (`module-pages.css`, `dashboard.css`, and the existing `styles/auth/login.css`).

Use CSS custom properties for colors, spacing, type sizes, radii, transitions and layout dimensions. Keep component logic out of large inline style objects; reserve inline styles for values that are actual data, such as a progress percentage. Do not add a CSS framework or a second token set.

Shared components currently include Button, IconButton, Card, StatCard, PageHeader, SectionHeader, Badge, Input, Textarea, Select, Checkbox, Toggle, ProgressBar, CircularProgress, Modal, Dropdown/Popover, Tooltip, Tabs, EmptyState, LoadingSpinner, Skeleton, ErrorState, Alert, Toast and ConfirmDialog. Add variants only for a real screen need. Modal owns focus, Escape handling, focus return and background scroll locking. Tabs support arrow/Home/End movement. The mobile drawer handles Escape, focus return, focus containment and background scroll locking.

## Shell and navigation

The protected application shell has a minimal wordmark/notification header, a collapsible 240px desktop sidebar (72px collapsed), and a flexible content area. Desktop links show icons and labels; collapsed links retain accessible names and tooltips. Sidebar collapse preference is the only shell value persisted in `localStorage`; no authentication or CSRF state is stored there.

On narrow screens the same sidebar becomes a drawer opened by the header menu button. Navigation closes the drawer; Escape and the backdrop close it as well. Focus moves into the drawer and returns to its trigger. There is no second mobile navigation bar and no footer. The notification popover says the center is forthcoming; it makes no unread-count claim and creates no notifications.

## Routes and future integration

`frontend/src/router.tsx` protects `/dashboard`, `/tasks`, `/timetable`, `/water`, `/sleep` and `/settings` above the shell. `/` redirects to `/dashboard`; `/login` remains outside the shell; unknown URLs receive a styled not-found page. Feature routes are lazy-loaded. Authentication context, CSRF memory state, session initialization and server-backed logout remain the M2 implementation.

M3 pages are visual foundations only. They do not call feature APIs or imply that data is persisted. Dashboard values are explicit unavailable/empty messages; the timezone-aware current date uses `VITE_APP_TIMEZONE` with `Asia/Colombo` as the default. Later milestones can replace each empty state with its module query and mutation flow without changing the shell.

## Accessibility and responsive behavior

Use native landmarks, heading levels, buttons and form labels. Keep keyboard focus visible, maintain 44px touch targets where practical, provide status text alongside color, and respect `prefers-reduced-motion`. Dialogs trap and restore focus; menus/drawers close on Escape. Check contrast for actual foreground/background pairs before adding color combinations.

The primary breakpoints are 760px (drawer and stacked page sections), 1100px (reduced dashboard/timetable columns) and 390px (single-column narrow-phone cards). Review 360px, 390px, 768px, 1024px, 1366px and 1920px manually. Browser layout inspection is not automated in the current environment; see `docs/operations/BROWSER-VERIFICATION.md`.
