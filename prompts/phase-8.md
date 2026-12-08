# Phase 8: Demo hardening

Read `AGENTS.md` and `DEMO_SCRIPT.md`.

## Goal
A demo that cannot get stuck. Every step can be reached in under 2 seconds.

## Scope
- `scripts/snapshot.js`: builds `data/snapshots/` workbooks by running the flows against a fresh seed: `after-cancel`, `after-approval`, `after-preference`, `after-feedback`.
- `POST /api/reset` accepts `{snapshot}`.
- Presenter menu (press `?`): Reset, the 4 jumps, voice mode toggle (live or scripted), speech on or off. Each jump reloads data and navigates to the right screen with the right slot selected.
- Polish pass: 1280x720 check on every screen, 14px minimum, consistent spacing and components, empty states, loading states, no console errors, no unhandled promise rejections.
- Startup log prints the URL, voice mode and data-as-of.
- Stretch, only if time remains: Patient Booking page (SPEC 3.8), consult notes pre-fill in in-room mode.

## Files
scripts/snapshot.js, server.js, public/js/presenter.js, public/styles.css, any file for polish fixes.

## Acceptance checks (run them)
1. `node scripts/snapshot.js` creates the 4 snapshot files.
2. Each jump lands on the right state in under 2 seconds.
3. Run DEMO_SCRIPT.md end to end twice in scripted mode with no API key and no network. Both runs are clean and under 20 minutes.
4. Every screen fits 1280x720. No console errors on any screen.
5. `npm run reset` restores the start state.

## Do not
- Do not change product logic except to fix bugs.
- Do not start stretch work until checks 1 to 5 pass.
