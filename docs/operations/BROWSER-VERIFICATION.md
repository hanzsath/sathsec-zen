# Manual browser verification checklist

Use the private frontend at `http://localhost:5174/login` (for remote access, use the SSH tunnel in `AUTHENTICATION.md`). Do not enter a real password into shared screenshots or browser recordings.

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
