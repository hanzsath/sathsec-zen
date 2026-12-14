# Zen Monochrome

## Direction

SatHSec-Zen is a quiet, private workspace with a near-black base, warm off-white typography, matte charcoal surfaces and thin neutral borders. The visual reference is restrained monochrome; the application keeps its existing ChatGPT-inspired sidebar, routes, content and behavior. No reference branding, artwork, or remote assets are used. There is no global horizontal header or footer in authenticated pages.

## Central tokens

`frontend/src/styles/tokens.css` is the single source for the theme. Principal values:

| Purpose | Token | Value |
|---|---|---|
| Main background | `--color-bg` | `#0A0A0A` |
| Sidebar | `--color-sidebar` | `#101010` |
| Card | `--color-card` | `#141414` |
| Elevated surface | `--color-elevated` | `#1C1C1C` |
| Hover surface | `--color-hover` | `#242424` |
| Border / strong border | `--color-border` / `--color-border-strong` | `#2B2B2B` / `#383838` |
| Primary / secondary / muted text | `--color-text` / `--color-text-muted` / `--color-text-subtle` | `#E8E4DD` / `#A3A09A` / `#898780` |
| Primary button | `--color-primary-bg` / `--color-primary-text` | `#E8E4DD` / `#101010` |

Semantic colors are reserved for state: success `#6FAF85`, danger `#D96868`, warning `#C7A15B`, and information `#7399B8`. Module accents are neutral. User-selected timetable colors, uploaded images and Markdown content remain content and are not globally filtered.

The foreground palette has been checked against the main surfaces: primary text exceeds 13:1, secondary text exceeds 6:1, and muted text is at least 4.5:1 on elevated surfaces. Semantic text colors meet 4.5:1 on principal dark surfaces. Interactive focus uses a visible warm-white outline. Color is accompanied by status text or icons.

## Typography and components

The existing bundled Inter Variable font remains in use, with system fallbacks; no remote font or new dependency is used. Shared buttons, inputs, cards, badges, dialogs, popovers, tabs, loading/error states and focus indicators consume the central tokens. Cards and controls use compact 4–8px radii, thin borders and restrained shadows. Reduced-motion preferences remain respected.

Styles remain separated by responsibility: `styles/tokens.css`, `styles/global.css`, `components/ui/ui.css`, `layouts/app-shell.css`, authentication styles, and sibling CSS for Dashboard, Tasks, Timetable, Water, Training, Knowledge and Privacy & Security. Feature styles reference shared tokens instead of defining parallel palettes.

## Shell and pages

The header-free shell preserves the collapsible, independently scrollable sidebar, mobile drawer, six active module links and bottom profile menu. Active navigation is neutral charcoal with warm text. The Dashboard retains its existing real data and uses neutral cards and a monochrome water chart. Login, module pages, Markdown editor/preview, Settings, Privacy & Security and not-found states share the same surface and text tokens. Success, failed-login, warning and destructive states retain their semantic colors.

## Accessibility and verification

Controls retain labels, keyboard behavior and focus visibility. Disabled, loading, empty and error states remain distinct; semantic status is not communicated by color alone. Verify responsive layouts at phone, tablet and desktop widths and check actual text/control contrast when adding new colors. Automated unit tests and isolated builds verify source behavior; CSS inspection is not a substitute for live-browser visual acceptance. No database or production data is part of theme verification.

M16.2 source verification passed: backend 118, frontend 77 and operations 38 tests (233 total); TypeScript, ESLint, Prisma validation, isolated builds, shell/Node checks, systemd unit verification, and `git diff --check` passed. Full and production dependency audits reported zero vulnerabilities. M16.3 also passed the isolated auth/session PostgreSQL suite (17), plus existing Knowledge (11) and Dashboard (4) PostgreSQL suites. Theme token contrast was calculated at 4.74:1 or higher for checked text/semantic colors on the elevated surface. No schema or migration changed. No browser executable or installed browser automation package was available, so viewport-level and live visual acceptance remain pending; source inspection and jsdom do not establish visual acceptance.

Zen Monochrome was activated in production with the M16.4 frontend release on 2026-12-14. Origin index SHA-256: `ee7a6623417abd90dfddf9b88886cf024320b66dc8e921215fc7d8011bc8996a`; the 39-asset release manifest is `backups/frontend-releases/m16.4-20261214.sha256`. Public hashed JS and CSS bytes matched staging. Cloudflare changes the public HTML digest while the page references the candidate assets. Owner browser acceptance is pending.
