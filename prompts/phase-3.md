# Phase 3: Cancellation queue, ranked backfill, chain fill

Read `AGENTS.md`, `.cursor/rules/40-scheduling-logic.mdc`, and `SPEC.md` sections 3.2, 4.3, 4.4, 5.2.

## Goal
Cancel an appointment and instantly see the best patients to fill it, with reasons, exclusions and the chain effect.

## Scope
- `POST /api/appointments/:id/cancel` body {reason}: sets status cancelled, creates an `open_slot` (source "cancelled"), writes `audit_log`.
- `GET /api/open-slots`: the queue, newest first, with status.
- `lib/backfill.js`: Tier A and Tier B candidates, exclusions, and scores exactly per SPEC 4.3. Each candidate has tier, score, score breakdown, `why` (2 to 3 strongest reasons), and for Tier B a `chain` preview of the slot it would open. Exclusions return the reason.
- `GET /api/backfill/:slotId?tierOrder=A_FIRST|B_FIRST`.
- Hub UI: left queue cards (day, time, length, provider, room, source chip, status chip); center ranked list with tier chips, score bars, likelihood chip, why line, chain preview; collapsed Excluded list; tier order toggle; hover shows the score breakdown.
- Add Cancel on schedule cards (from Phase 1 drawer) using the new route.
- Chain support function `openChainSlot(appointmentId)` ready for Phase 4 to call when a Tier B patient accepts.

## Files
lib/backfill.js, server.js, public/js/hub.js, public/js/schedule.js (cancel hook), public/styles.css.

## Acceptance checks (run them)
1. Reset. `curl -X POST localhost:3000/api/appointments/<megan_id>/cancel -d '{"reason":"patient request"}' -H 'content-type: application/json'` creates an open slot for Fri Nov 20 9:00 AM, 60 min.
2. `curl -s localhost:3000/api/backfill/<slot_id>` ranks Tier A: Jordan Price, Linda Haversham, Marcus Bell in that order, then Tier B: Samuel Ortiz with a chain preview of Wed Dec 2 9:00 AM.
3. Excluded list contains Thomas Greer (complex procedure, short notice), Rachel Kim (ball in her court, with her note), Dev Patel (contacted 3 days ago).
4. With `tierOrder=B_FIRST`, Samuel moves to the top.
5. In the browser: the slot appears at the top of the queue; clicking it shows the ranked list, excluded list and toggle; every row has a why line. Score breakdown shows on hover.
6. Reset restores Megan's appointment and an empty queue. No console errors.

## Do not
- Do not contact anyone or book anything in this phase. That is Phase 4.
- Do not flag complex patients one by one. The short-notice rule comes from provider preferences and production type.
- Do not hide exclusions. Always show the reason.
