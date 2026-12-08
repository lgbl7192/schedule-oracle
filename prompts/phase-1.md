# Phase 1: App shell and schedule grid

Read `AGENTS.md`, `.cursor/rules/20-ui-design.mdc`, and `SPEC.md` sections 3.1, 3.2 (layout only), 3.3 and 4.1.

## Goal
The product shell and a beautiful, editable schedule grid. This sets the visual bar for everything after.

## Scope
- App shell: top bar (wordmark, practice switcher, date navigator, data badge with a "Live API" toggle that switches the label, voice badge reading from `GET /api/voice/mode` which returns the mode from config), KPI strip (fill rate and open hours computed from the schedule; recovered slots and production can show seeded month-to-date values from `kpi_history` for now), left nav (Hub, Schedule, Slot Finder, Preferences, Insights). Hash routing in plain JS.
- Hub screen: the three-pane layout with empty states ("No open slots yet", "Select a slot").
- Schedule screen: day and week views, 7:00 AM to 4:30 PM in 15 minute rows, one column per provider per operatory labeled "Dr. X / Room N", template blocks shaded by type, open time hatched, appointment cards with patient, procedure, minutes, sedation icon. Closed day shows "Closed (Thanksgiving)".
- Quick edit drawer: click a card to change time, room, status, or cancel. Save writes the workbook.
- `lib/schedule.js`: grid data and open intervals per operatory.
- Routes: `GET /api/practices`, `GET /api/schedule?practice=&date=&view=`, `PATCH /api/appointments/:id`.
- Changed cards flash once.

## Files
public/index.html, public/app.js, public/styles.css, public/js/*.js (shell, schedule), lib/schedule.js, server.js.

## Acceptance checks (run them)
1. Server starts. `curl -s "localhost:3000/api/schedule?practice=<pilot>&date=2026-11-20&view=day"` returns 6 operatory columns, template blocks, and Megan's 9:00 AM appointment.
2. In the browser: the Schedule screen shows Fri Nov 20 with 6 labeled columns, shaded surgery, emergency and consult blocks, and Megan's card at 9:00 in Room 1.
3. Week view shows Mon to Fri. Nov 26 shows Closed.
4. Practice switcher shows Omaha with its own providers.
5. Edit Megan's room to Room 2, save, reload. It stays. Then `npm run reset` restores Room 1.
6. Layout fits 1280x720 with no horizontal scroll. Minimum font 14px. No console errors.

## Do not
- Do not build slot finding, backfill or voice yet.
- Do not use external fonts, CDNs or UI libraries.
- Do not show vendor or model names except the voice badge.
