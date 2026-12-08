# Phase 2: Slot finder and in-room mode

Read `AGENTS.md`, `.cursor/rules/40-scheduling-logic.mdc`, and `SPEC.md` sections 3.4, 4.1, 4.2, 4.6 (rule types).

## Goal
A coordinator gets the 3 best slots in seconds, each with a plain "why", and can book one.

## Scope
- `lib/slots.js`: valid slot search per SPEC 4.1 over the next 10 business days; score per 4.2; return top 3 (different days when possible) with `why` and `rulesApplied`. Apply every active `provider_preference` rule type in SPEC 4.6 (block_window, latest_start, gap_between, no_procedure_on_day, short_notice_exclude, max_overlap).
- Routes: `POST /api/slots/suggest` body {provider_id, production_code, minutes?, preferred_days[], preferred_time, urgency}; `POST /api/slots/book` body {patient_id, provider_id, operatory_id, date, start, minutes, production_code} writes an appointment (source "slot finder") and returns it.
- Slot Finder screen: inputs, 3 result cards with why and rule chips, mini schedule highlighting the picked slot, Book button with a confirm step. Emergency urgency includes emergency blocks and labels them.
- In-room mode toggle: compact overlay layout. Pick from a short treatment plan list. "Extraction with immediate implant, 30 min, local" is a preset.
- Count slot searches in memory for the Insights time-saved KPI later.

## Files
lib/slots.js, server.js, public/js/slotfinder.js, public/styles.css (components only).

## Acceptance checks (run them)
1. `curl -s -X POST localhost:3000/api/slots/suggest -H 'content-type: application/json' -d '{"provider_id":"<pilot>","production_code":"IMP","preferred_days":["Tue","Thu"],"preferred_time":"morning","urgency":"routine"}'` returns 3 slots, all in surgery blocks before 12:00, with `why` text. Tue Nov 24 8:00 AM is among them.
2. A consult request returns only consult-block times. On Tuesdays for the pilot, none before 2:00 PM.
3. An IV sedation request never starts after 10:30 AM.
4. `urgency: "emergency"` can return an emergency block slot, labeled as such.
5. "Simple extraction, Thursday" for the pilot suggests Thu Nov 19 8:30 AM (right after the 8:00 extraction). Save this output; Phase 6 compares against it.
6. Book a slot in the UI. It appears on the Schedule screen and survives reload. `npm run reset` removes it.
7. In-room mode with the preset returns 3 times in the compact layout. No console errors.

## Do not
- Do not write slot logic in the browser. The server decides.
- Do not hardcode rules. Read them from `provider_preference` and `lib/config.js`.
- Do not touch backfill or voice.
