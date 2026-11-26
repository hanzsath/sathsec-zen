# Manual browser verification checklist

Use the private frontend at `http://localhost:5174` (for remote access, use the SSH tunnel in `AUTHENTICATION.md`). M3 protected pages require the owner's normal login. Do not enter a real password into shared screenshots or browser recordings.

## Owner-reported acceptance

On 2026-11-26, the owner reported manually verifying the application in a browser and confirmed that it works correctly. This is owner-reported acceptance; no individual viewport sizes, keyboard paths, assistive-technology checks, or browser console results are recorded here.

## M3 application shell

- [ ] At 1366px and 1920px, the 240px expanded sidebar, fixed minimal header and page content align cleanly; no footer is shown.
- [ ] At 1024px and 768px, content cards reflow without clipping; sidebar navigation stays usable.
- [ ] At 390px and 360px, the header fits, the navigation becomes a drawer, cards stack, text remains readable and no horizontal scrollbar appears.
- [ ] Open the drawer from the header; focus moves to navigation, Tab/Shift+Tab stays inside, Escape and the backdrop close it, and focus returns to the menu button.
- [ ] Select a drawer route and confirm it closes; verify the active route style and page heading for each route.
- [ ] Collapse/expand the desktop sidebar, reload, and verify the preference persists. Collapsed icons have visible hover tooltips and accessible names.
- [ ] Notification bell opens a calm forthcoming/empty state and shows no fabricated unread count.
- [ ] Sign out uses the server logout flow and returns to the login page.
- [ ] Visit `/` while signed in and confirm `/dashboard`; while signed out, a protected route shows login without flashing shell/page content. Visit an unknown URL for the not-found page.
- [ ] Confirm dashboard and module pages display explicit unavailable/empty copy without fake values, charts, or save controls.
- [ ] Check keyboard focus indicators, screen-reader landmarks/labels, dialog focus trap and Escape behavior, reduced-motion preference, and browser console for unexpected errors.

## Existing login page

- [ ] Desktop: login card is centered, dark palette and wordmark/tagline render, and both fields and Sign In are visible.
- [ ] Mobile: at a narrow phone viewport, card and controls fit without horizontal scrolling or clipped text.
- [ ] Password visibility control toggles masking and has a useful accessible name.
- [ ] Keyboard: Tab/Shift+Tab order is username → password → visibility → Sign In; Enter submits.
- [ ] Focus indicators are visible on fields, toggle and submit button.
- [ ] Resize desktop/tablet/mobile widths; no horizontal overflow and touch targets remain usable.
- [ ] During session initialization, only the loading state appears; protected content is not flashed.
- [ ] Sign-in progress disables duplicate submission and presents the loading label.
- [ ] Wrong username/password gives the generic message; throttling gives the temporary wait message; neither exposes account existence.
- [ ] Browser console has no unexpected errors; network requests use the same-origin `/api` proxy and reveal no session token to JavaScript storage.
- [ ] Verify no registration, social login, password-reset link or footer is present.
