# Design system

## Direction

Calm, premium dark interface: **Plan. Focus. Live.** Dark mode is default. Use clear hierarchy, restrained accent color, generous spacing, subtle borders, minimal shadows and purposeful motion. No crowded admin dashboard, decorative glass effects or unsupported wellness score.

## Tokens

| Token | Value |
|---|---|
| `--color-bg` | `#0D1117` |
| `--color-sidebar` | `#11151C` |
| `--color-card` | `#161B22` |
| `--color-elevated` | `#1C2330` |
| `--color-border` | `#30363D` |
| `--color-accent` | `#A78BFA` |
| `--color-accent-secondary` | `#818CF8` |
| `--color-success` | `#34D399` |
| `--color-water` | `#38BDF8` |
| `--color-sleep` | `#818CF8` |
| `--color-warning` | `#FBBF24` |
| `--color-error` | `#F87171` |
| `--color-text` | `#E6EDF3` |
| `--color-text-muted` | `#94A3B8` |

Centralize tokens in `frontend/src/styles/variables.css`; use feature/component CSS files rather than large inline styles. Typography proposal: Inter with a system sans-serif fallback, subject to packaging/license choice during M1. Apply a consistent spacing scale, 8px rhythm, moderate card radii and clear typography sizes.

## Layout and behavior

Header contains only wordmark and notification bell/unread count. Sidebar owns its collapse control; expanded shows icon+label, collapsed icons have tooltips and accessible names. Sidebar preference persists locally. Mobile uses an accessible drawer with focus management and Escape close. Sidebar bottom has Sign Out. No app footer.

Pages use responsive cards and readable content widths. Dashboard should prioritize today's overview; charts remain legible on narrow screens. Use simple color-coded priority markers and checkbox controls. Loading skeletons match layout; empty states explain next action; mutations give clear success/error feedback.

## Accessibility and motion

Semantic landmarks and heading order, labels for every input, keyboard-operable menus/dialogs, visible focus, sufficient contrast, non-color status cues, large touch targets and accessible chart summaries. Respect `prefers-reduced-motion` and user setting. Transitions are subtle and never required to understand state.

## Responsive breakpoints

Proposed mobile/tablet/desktop breakpoints will be tokenized in CSS during M3; test at narrow mobile, tablet and desktop widths. Avoid fixed-width dashboard columns and horizontal overflow. Sidebar drawer behavior on mobile differs from desktop collapse but uses the same navigation structure.
