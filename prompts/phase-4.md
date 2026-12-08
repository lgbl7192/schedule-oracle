# Phase 4: Approval gate and outreach

Read `AGENTS.md`, `.cursor/rules/40-scheduling-logic.mdc`, `.cursor/rules/30-voice.mdc`, and `SPEC.md` sections 3.2 (approval box), 4.4, 4.5, 6.3 (outbound script).

## Goal
Nothing goes out until a person approves. Then the scheduling agent calls patients in order and the slot fills.

## Scope
- `lib/outreach.js` and routes:
  - `POST /api/outreach/approve` body {slot_id, patient_ids[], approver}: saves an `approval` row, sets slot status "Awaiting calls", returns `approval_id`.
  - `POST /api/outreach/run` body {approval_id}: 403 "Approval required." if missing or unknown. Otherwise runs calls in order using `patient.demo_response` (scripted mode). Writes `call_log` rows. First accept books the slot (appointment source "backfill"), marks the slot Filled, updates `outreach_contact`. Remaining patients get the "just filled" outcome. If the accepter was Tier B, call `openChainSlot` so their old slot joins the queue.
  - `GET /api/outreach/:approvalId`: status and log.
- Approval box in the Hub: "The scheduling agent will call these patients, in order." Checkboxes on the top 3, approver "Coordinator lead", Approve button disabled until one is checked.
- Right panel outreach log: one card per call with the scripted lines from SPEC 6.3, spoken with browser speechSynthesis when a "Speak" toggle is on, outcome chips, and a 1 to 2 second pacing per line (presenter can click to skip ahead).
- Slot status chips move: Open, Awaiting approval, Calling, Filled. The filled card flashes on the schedule. KPI strip updates (slots recovered, production recovered).
- Cadence: patients contacted within `cadenceDays` stay excluded afterward.

## Files
lib/outreach.js, lib/backfill.js (chain hook only), server.js, public/js/hub.js, public/js/outreach.js, public/styles.css.

## Acceptance checks (run them)
1. Reset, cancel Megan's appointment, get the slot id.
2. `curl -X POST localhost:3000/api/outreach/run -d '{}' -H 'content-type: application/json'` returns 403 "Approval required."
3. Approve Jordan, Linda, Marcus via the API. Run it. The log shows Jordan declined, Linda accepted, Marcus "slot filled before call".
4. `GET /api/schedule` for Nov 20 shows Linda at 9:00 AM. The slot status is Filled. KPI totals went up by 1 slot and $2,600.
5. Reset, cancel again, and approve only Samuel (his `demo_response` is accept). Run it. Samuel moves to Friday and his old Wed Dec 2 9:00 AM slot appears in the queue with source "chain". Then reset.
6. In the browser: Approve is disabled until a box is checked; the calls play in order in the right panel; the slot fills and flashes. No console errors.

## Do not
- Do not let any code path contact a patient without an approval id.
- Do not use live voice here. Phase 5 adds it.
- Do not remove patients who declined. They stay eligible after cadence.
