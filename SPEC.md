# Schedule Oracle: product spec

Schedule Oracle is a scheduling platform for Paradigm Oral Health, a national group of oral surgery
practices. This build is an art-of-the-possible demo on rich mock data. It runs on localhost.

The core idea: when a patient cancels, the scheduling agent helps coordinators reschedule that patient
and fill the open slot fast, with a human approval gate before any outreach. Surgeon preferences live
in one reference table that the scheduler uses in real time.

Audience on Wednesday: the CTO, the data lead, the web lead, and the pilot surgeon.
They already saw a basic hub mock (queue on the left, ranked list in the center). This must feel like
the finished product version of that idea.

## 1. Principles
- Coordinators stay in charge. The agent does the searching, calling and clicking. Coordinators approve and can take over.
- Every suggestion explains itself in plain words.
- Surgeon preferences are respected everywhere, and are easy to change.
- Works with no API key and no network. Live voice is a bonus layer.

## 2. Users
| User | Needs |
|---|---|
| Scheduling coordinator | Find the best slot fast while on the phone. Fill cancellations without digging through lists. |
| Coordinator lead | Approve outreach before the agent calls anyone. |
| Treatment coordinator (in the consult room) | Book surgery right after a consult with 3 good options. |
| Surgeon | State and update preferences in plain words. Trust the tool won't surprise them. |
| Practice and platform leaders | See fill rate, recovered production and where the schedule can improve. |

## 3. Screens

### 3.1 App shell
- **Top bar:** "Schedule Oracle" wordmark; practice switcher; date navigator (defaults to `DEMO_TODAY`); data badge ("Nightly drop: Nov 17, 11:40 PM" or "Live API" when toggled); voice badge ("Voice: Grok Voice (live)" or "Voice: scripted"); KPI strip (fill rate, open hours this week, slots recovered, production recovered).
- **Left nav:** Hub, Schedule, Slot Finder, Preferences, Insights. Stretch: Patient Booking.
- **Presenter menu:** press `?`. Buttons: Reset, Jump to "after cancel", "after approval", "after preference saved", "after feedback rule". Voice mode toggle. Hidden from normal view.

### 3.2 Hub (default screen, three panes)
- **Left: Cancellation queue.** Cards for open slots: day, time, length, provider, room, block type, source (cancelled, chain, template gap), status (Open, Awaiting approval, Calling, Filled). Newest first. A "Simulate inbound call" button sits at the top.
- **Center: Ranked candidates** for the selected slot.
  - Header: slot summary and the tier order toggle ("Unscheduled first" or "Move-ups first").
  - Each candidate row: rank, name, age, tier chip, score (0 to 100 with a small bar), procedure and length, likelihood chip, and a "why" line, for example "Wants Fridays. Accepted implant 41 days ago. We promised a callback."
  - Tier B rows show a chain preview: "Moving up opens Wed Dec 2, 9:00 AM (60 min)."
  - Collapsed "Excluded" list with the reason for each.
  - Approval box: "The scheduling agent will call these patients, in order." Checkboxes on the top 3 (adjustable), approver label "Coordinator lead", Approve button.
- **Right: context panel.** Shows the call panel during calls, the outreach log after approval, or a mini schedule for the slot's day.

### 3.3 Schedule
- Day and week views. Time runs down the left from 7:00 AM to 4:30 PM in 15 minute rows.
- One column per provider per operatory (2 providers x 3 rooms = 6 columns), labeled "Dr. X / Room N".
- Template blocks shaded by type. Open time is hatched. Appointment cards show patient, procedure, length and sedation icon.
- Quick edit: click a card to change time, room or status, or cancel it. Changes save to the workbook.
- Closed day: Thu Nov 26 (Thanksgiving) shows as closed.
- Recently changed cards flash once.

### 3.4 Slot Finder (and in-room mode)
- Inputs: provider (default pilot), production type (sets duration, editable), preferred days, preferred time of day, urgency (routine, soon, emergency).
- Output: top 3 slots as cards with a "why" line and the rules applied. Click a card to see it highlighted on a mini schedule. "Book" writes the appointment after the coordinator confirms.
- Emergency urgency also searches emergency blocks and shows "Emergency block" on the card.
- **In-room mode** toggle: a compact overlay sized to sit next to the practice management system. Pick from the plan ("Extraction with immediate implant, 30 min, local") and get 3 times. Stretch: a "From consult notes" button pre-fills from a mock consult summary.

### 3.5 Preferences
- **Assistant (chat, Teams-style):** message bubbles, a mic button for dictation (browser speech recognition, optional), and quick chips with example phrases.
  - Query: "What are my preferences on Tuesday?" Returns the rules that apply.
  - Update: "Moving forward I need 15 minutes between my extractions." Shows a confirm card with the parsed rule. Save writes it.
  - Feedback: "The tool put a bone graft on a Friday. I don't want that." Becomes a rule ("No bone grafts on Fridays") after confirm.
- **Reference table:** all `provider_preference` rows for the selected provider, with source and date. New rows flash.
- **Before and after:** after a save, show the slot finder's top 3 for a sample request before and after the rule, side by side.
- **Import:** a button that loads the `pref_excel_raw` sheet (the old messy format) and shows how each line maps to a structured rule.

### 3.6 Insights
- KPI cards: fill rate (next 10 business days), open hours, slots recovered this month, production recovered, coordinator hours saved.
- 30-day trend sparkline for fill rate and recovered production (from `kpi_history`).
- **Optimization suggestions:** 2 to 4 cards in plain words, each with the data behind it and an estimated impact. Example: "Move 4 local-anesthesia extractions from Monday and Wednesday mornings to Tuesday 11:00 AM to 12:00 PM. This frees a 2 hour IV sedation block. About +$3,600 per week."
- **New scheduler view:** compare 20 replayed bookings by a mock new scheduler vs Schedule Oracle picks: template conflicts avoided, preference violations avoided, minutes saved.
- Practice switcher shows the same view for the second practice.

### 3.7 Call panel (slide-over)
- Live transcript with speaker labels (Scheduling agent, Patient).
- "What the agent understood": caller, appointment, intent, preferred days, urgency.
- Actions the agent took, as a timeline (looked up appointment, cancelled, found 3 slots, booked).
- Buttons: Next line, Pause, Restart, Take over. Take over stops the agent, marks the call "Coordinator handling", and opens the slot finder pre-filled.

### 3.8 Patient Booking (stretch)
- Simple patient-facing page: pick procedure from your plan, pick days, see 3 times, book. Uses the same slot engine.

## 4. Logic

### 4.1 Valid slots
A slot is valid if all are true:
1. Inside a `schedule_template` block whose type matches the production type's `block_type` (consult in consult blocks, surgery types in surgery blocks, emergency blocks only for urgency = emergency).
2. No overlap with a booked appointment in that operatory.
3. Passes every active `provider_preference` rule for that provider and day.
4. On the 15 minute grid. Not on a closed day. Not in the past relative to `DEMO_TODAY` and current demo time 8:00 AM.

### 4.2 Slot finder ranking
Search the next 10 business days. Score each valid slot:
- Preferred day match +40, preferred time of day match +25.
- Urgency: soon or emergency adds up to +30 for earlier dates. Routine adds +10 for dates 3 or more days out.
- Fit tightness: up to +5 when the slot exactly fills a gap (less fragmentation).
Return the top 3 with different days when possible. Each gets a `why` listing the rules applied.

### 4.3 Backfill candidates
For an open slot (provider, date, start, length, block type):
- **Tier A, unscheduled:** `treatment_procedure` rows with status `accepted` and no future appointment for that procedure.
- **Tier B, move-up:** future `appointment` rows with the same provider, later than the slot, whose procedure fits.
- Default order: Tier A then Tier B. Toggle in UI and `config.tierOrder`.

Exclusions (shown in the Excluded list):
- `ball_in_court = patient` (show the note).
- Procedure duration longer than the slot, or wrong block type.
- Short-notice rule: complex production types (`complex = true`, such as bone graft and sinus lift) are not offered for slots within 2 business days. This is a provider rule, not a patient flag.
- Contacted within the cadence window (default 7 days, `config.cadenceDays`).

Score 0 to 100 (weights in `config.weights`):
- Fit 30: 30 x (procedure minutes / slot minutes).
- Likelihood 25: `voicestack_score.score` / 100 x 25.
- Preferred day and time 20: 20 if day and time match, 12 day only, 6 time only.
- Waiting 15: Tier A = min(days since accepted, 60) / 60 x 15. Tier B = min(days moved earlier, 30) / 30 x 15.
- Value 10: production value / max production value x 10.

`why` line: the 2 to 3 strongest reasons, for example "Wants Fridays. Accepted implant 41 days ago. Practice promised a callback."

### 4.4 Chain backfill
When a Tier B patient accepts, their old appointment is freed. Add it to the queue as a new open slot with source "chain" and a link to the original. Show the chain preview before approval.

### 4.5 Approval gate and outreach
1. `POST /api/outreach/approve` saves an `approval` row (approver, slot, ordered patient list, time) and returns `approval_id`.
2. `POST /api/outreach/run` requires a valid `approval_id`. Without it, respond 403 with "Approval required."
3. Calls run in order. Each call writes a `call_log` row with outcome: accepted, declined, no answer.
4. First accept books the slot (new `appointment` row), marks the slot Filled, and updates KPIs.
5. Remaining approved patients get "That opening was just filled. We'll keep you on the list." They stay eligible.
6. Scripted outcomes come from `patient.demo_response`. Live voice outcomes come from the agent's tool call.

### 4.6 Preference rules
Rule types in `provider_preference.rule_type`:
- `block_window`: category (surgery, consult), weekday or ALL, start, end.
- `latest_start`: production types, latest start time.
- `gap_between`: production category (for example extraction), minutes.
- `no_procedure_on_day`: production types, weekday.
- `short_notice_exclude`: complex flag, business days.
- `max_overlap`: max rooms in use at once for surgery.

Parsing: `lib/llm.js` asks the xAI text model to return JSON for the rule when `XAI_API_KEY` and `XAI_TEXT_MODEL` are set. Otherwise a pattern parser handles at least:
- "I need N minutes between my <category>"
- "No <procedure> on <weekday>(s)" and the feedback form "... on a <weekday>. I don't want that."
- "Surgeries only before HH:MM"
- "What are my preferences on <weekday>?"
Every update shows a confirm card. Nothing saves without confirm.

### 4.7 Insights
- Fill rate = booked minutes / template minutes, next 10 business days, open days only.
- Production recovered = sum of production value for slots filled through backfill (seeded month-to-date plus this session).
- Coordinator hours saved = backfills x 14 min + preference updates x 6 min + slot searches x 3 min. Assumptions in `config.timeSaved`, shown in a tooltip.
- Suggestions come from simple detectors: local cases in sedation-capable morning blocks; fragmented gaps under 30 min; consult blocks over 90% full while surgery is under 80%.

## 5. Data model (workbook)

`data/demo.xlsx`, one sheet per table. Names mirror Paradigm's own tables (appointment, production type, operatory, treatment procedure).

| Sheet | Columns |
|---|---|
| `app_meta` | key, value (seed time, demo_today, data_as_of) |
| `practice` | practice_id, name, city, open_time, close_time, closed_dates |
| `provider` | provider_id, practice_id, display_name, specialty_note |
| `operatory` | operatory_id, practice_id, room_name |
| `production_type` | code, name, category, block_type, default_minutes, sedation, complex, value_usd |
| `schedule_template` | template_id, practice_id, provider_id, weekday, start, end, block_type, operatory_id |
| `patient` | patient_id, first_name, last_name, age, phone, preferred_days, preferred_time, interests, notes, demo_response |
| `appointment` | appointment_id, patient_id, provider_id, operatory_id, date, start, minutes, production_code, status, source, created_at |
| `appointment_provider` | appointment_id, provider_id, role |
| `treatment_procedure` | tp_id, patient_id, provider_id, production_code, status, accepted_date, ball_in_court, ball_note |
| `voicestack_score` | patient_id, score, reason |
| `outreach_contact` | patient_id, last_contacted |
| `provider_preference` | pref_id, provider_id, rule_type, params_json, weekday, active, source, created_at, note |
| `pref_excel_raw` | row, location, provider, raw_text (the old messy cheat-sheet format) |
| `open_slot` | slot_id, provider_id, operatory_id, date, start, minutes, block_type, source, origin_appointment_id, status |
| `approval` | approval_id, slot_id, approver, patient_ids, created_at |
| `call_log` | call_id, approval_id, slot_id, patient_id, direction, mode, outcome, transcript, created_at |
| `audit_log` | at, actor, action, detail |
| `kpi_history` | date, fill_rate, slots_recovered, production_recovered |
| `consult_summary` | patient_id, summary, suggested_code, sedation (stretch) |

### 5.1 Seed contents (`scripts/seed.js`, fixed seed)
- Dates: `DEMO_TODAY` = Wed Nov 18, 2026. Schedule covers Mon Nov 16 to Fri Dec 4. Thu Nov 26 closed.
- Practices: "Lincoln Oral Surgery & Implant Center" (pilot) and "Omaha West Oral Surgery".
- Providers: pilot `PILOT_PROVIDER_NAME` (default "Dr. Ballenger") and "Dr. Elena Marsh" at Lincoln. "Dr. Marcus Webb" and "Dr. Priya Raman" at Omaha.
- 3 operatories per practice: Room 1, Room 2, Room 3.
- Template, Mon to Fri: surgery 7:00 to 12:00, emergency 12:00 to 12:30 (one room per provider), consult 1:00 to 4:30 PM. Tuesday consults for the pilot start at 2:00 PM.
- Production types (default minutes, value): Consult 30 ($150); Simple extraction 30 ($350); Extraction with immediate implant, local, 30 ($3,200); Third molars with IV sedation 60 ($1,800); Implant placement 60 ($2,600); Extraction with bone graft 75, complex ($1,200); Sinus lift with graft 90, complex ($2,400); Post-op check 15 ($0); Emergency visit 30 ($400). Values are illustrative.
- 80 patients with realistic fictional names, ages 18 to 80, preferred days and times, interests (implants, wisdom teeth, extraction), short call notes, 555-01xx phones.
- Appointments about 85% of template minutes, with natural gaps.
- Pilot preference rules: surgery 7:00 to 12:00; consults 1:00 to 4:30 PM; Tuesday consults from 2:00 PM; IV sedation starts no later than 10:30 AM; complex procedures not moved within 2 business days; max 2 surgery rooms at once.
- `pref_excel_raw`: 12 messy lines for the same rules ("Dr B - no sed after 1030!!", "Tues consults 2p (rounds)") so the import shows the mapping.
- `kpi_history`: 30 days, fill rate rising gently from 78% to 84%, about 2 recovered slots per business day.

### 5.2 Story records (must exist exactly)
- **Megan Alvarez**, 46, prefers Tue and Thu mornings. Booked Fri Nov 20, 9:00 AM, 60 min, Implant placement, pilot provider, Room 1. She cancels in Scenario 1. The pilot has open surgery time Tue Nov 24 at 8:00 AM and 10:30 AM and Thu Dec 3 at 8:00 AM so the slot finder offers those.
- **Jordan Price**, 34, Tier A, accepted Implant placement 41 days ago, prefers Friday mornings, score 82, `demo_response` decline ("Can't get off work Friday. Keep me on the list.").
- **Linda Haversham**, 58, Tier A, accepted Implant placement 63 days ago, prefers Fridays, interests implants, note "Practice promised a callback when something opens", score 74, `demo_response` accept.
- **Marcus Bell**, 27, Tier A, accepted Third molars with IV sedation, score 61. Third in the approval list, not reached.
- **Samuel Ortiz**, 51, Tier B, booked Wed Dec 2, 9:00 AM, Implant placement, pilot provider, note "Asked to come in sooner", score 70, `demo_response` accept. Shows the chain preview.
- **Thomas Greer**, 63, accepted Extraction with bone graft. Excluded: complex, short notice.
- **Rachel Kim**, 39, accepted Implant placement, `ball_in_court = patient`, note "Checking custody weekends with her ex. Will call us back."
- **Dev Patel**, 44, accepted Implant placement, contacted 3 days ago. Excluded by cadence.
- For the 15 minute gap demo: pilot has a Simple extraction Thu Nov 19, 8:00 to 8:30 AM in Room 2, and open time right after it, so the sample request "Simple extraction, Thursday" suggests 8:30 before the rule and 8:45 after.

## 6. Voice

### 6.1 Modes
- `VOICE_MODE=auto` (default): live if `XAI_API_KEY` is set, else scripted. `live` and `scripted` force a mode.
- The app starts and runs every scenario with no key.

### 6.2 Live (Grok Voice)
- Server route `POST /api/voice/token` mints an ephemeral token with `POST https://api.x.ai/v1/realtime/client_secrets` using `XAI_API_KEY`. The key never reaches the browser.
- Browser connects to `wss://api.x.ai/v1/realtime?model=${XAI_VOICE_MODEL}` with subprotocol `xai-client-secret.<token>`. Protocol is OpenAI Realtime compatible: `session.update` (voice `XAI_VOICE`, instructions, tools, server VAD), `conversation.item.create`, `response.create`, audio output deltas, function calls. Check https://docs.x.ai/developers/model-capabilities/audio/speech-to-speech for exact event names and audio format.
- Agent persona: "the scheduling assistant for Lincoln Oral Surgery & Implant Center." Warm, brief, never gives medical advice, always offers to connect a coordinator.
- Tools (browser executes them against the local API and returns results):
  - `lookup_appointment(patient_name)`
  - `cancel_appointment(appointment_id, reason)` (creates the open slot)
  - `find_slots(patient_id, production_code, preferred_days, preferred_time, urgency)`
  - `book_slot(patient_id, slot)`
  - `log_outreach_outcome(call_id, outcome)`
- Patient side: the presenter can talk into the mic, or click "Next patient line" to send the scripted patient line as text. No mic needed.
- Fallback: any error, missing token, or no first audio within 5 seconds switches to scripted mode and shows "fallback: scripted".

### 6.3 Scripted
Same flow and same tool calls, with browser `speechSynthesis` for the agent and a typed transcript. Lines fill placeholders from tool results.

Inbound cancel (Scenario 1):
- Agent: "Thank you for calling Lincoln Oral Surgery. This is the scheduling assistant. How can I help?"
- Patient: "Hi, this is Megan Alvarez. I can't make my appointment Friday anymore. I need to cancel."
- Agent: "No problem, Megan. I see your implant placement with {provider} this Friday at 9:00 AM. I've cancelled it. Would you like to reschedule? You usually prefer Tuesday or Thursday mornings."
- Patient: "Yes, Tuesday morning would be great."
- Agent: "I have {slot1}, {slot2}, or {slot3}."
- Patient: "Tuesday at 8 works."
- Agent: "You're booked for {slot1} with {provider}. You'll get a reminder. Anything else?"
- Patient: "No, thank you."
- Then a toast: "Friday 9:00 AM opened. The scheduling agent is finding the best patients to fill it." The hub selects the new slot.

Outbound backfill (after approval):
- To Jordan: offer "this Friday at 9:00 AM with {provider} for your implant placement." Reply: "Ah, I can't get off work Friday. Can you keep me on the list?" Agent: "Of course. You're still on the list."
- To Linda: "Hi Linda, we promised to call you back when something opened up. We have this Friday at 9:00 AM with {provider} for your implant placement. Would you like it?" Reply: "Yes! Friday works." Agent confirms. Slot fills.
- Marcus: not called. Logged as "slot filled before call".

## 7. Demo scenarios (acceptance for the whole product)

**Scenario 1, key: patient cancels, agent reschedules, proactive backfill.**
Simulate inbound call. Megan cancels Friday 9:00 AM and rebooks Tuesday Nov 24, 8:00 AM. The Friday slot appears in the queue. Ranked candidates: Jordan, Linda, Marcus (Tier A), Samuel (Tier B, with chain preview). Excluded: Thomas (complex, short notice), Rachel (ball in her court), Dev (contacted 3 days ago). Coordinator lead approves the top 3. Jordan declines, Linda accepts, the slot fills, KPIs rise.

**Scenario 2, secondary: provider sets a preference.**
In Preferences, the surgeon says "Moving forward I need 15 minutes between my extractions." Confirm and save. A new reference-table row appears. The before and after view shows Thursday 8:30 becoming 8:45. "What are my preferences on Tuesday?" returns the Tuesday rules. Feedback "The tool put a bone graft on a Friday. I don't want that." becomes "No bone grafts on Fridays."

**Also shown:** in-room mode returns 3 times for "Extraction with immediate implant, 30 min, local"; Insights shows KPIs and suggestions; practice switcher shows Omaha.

## 8. API (suggested)
```
GET  /api/health
POST /api/reset                      body {snapshot?}
GET  /api/meta
GET  /api/practices
GET  /api/schedule?practice=&date=&view=day|week
PATCH /api/appointments/:id
POST /api/appointments/:id/cancel
POST /api/slots/suggest
POST /api/slots/book
GET  /api/open-slots
GET  /api/backfill/:slotId?tierOrder=
POST /api/outreach/approve
POST /api/outreach/run
GET  /api/outreach/:approvalId
GET  /api/prefs?provider=&weekday=
POST /api/prefs/parse
POST /api/prefs
POST /api/prefs/import
GET  /api/insights?practice=
POST /api/voice/token
GET  /api/voice/mode
```

## 9. Out of scope
Real integrations, logins, multi-user, mobile layout, deploy. CE events, websites and RCM work are separate projects.

## Appendix: where each feature comes from
Paradigm = said in discovery calls (Oct 30 to Nov 13). Ours = our addition to show the art of the possible. This appendix is for the team only. Do not show it in the UI.

| Feature | Source |
|---|---|
| Hub with cancellation queue left, ranked candidates center | Paradigm |
| Provider x room columns, template blocks, quick edit | Paradigm |
| Top 3 slot finder with type, duration, preferred days, urgency, emergency slots | Paradigm |
| In-room booking with 3 times after a consult | Paradigm |
| Tiers (move-up, accepted unscheduled), ball in court, complex short-notice rule | Paradigm |
| VoiceStack-style 0 to 100 likelihood, outreach cadence | Paradigm |
| Approval gate before calls | Paradigm |
| Voice agent cancel and reschedule, handoff to backfill agent, outbound backfill | Paradigm |
| Preference assistant (query, update, reference table), 15 minute gap example | Paradigm |
| Surgeon feedback becomes a rule | Paradigm need, our design |
| Optimization suggestions ("move local surgeries here") | Paradigm |
| Patient self-service booking | Paradigm (stretch) |
| "Why" on every pick and exclusion | Ours |
| Chain backfill | Ours |
| Tier order toggle | Ours |
| Before and after view for rule changes | Ours |
| Preference Excel import mapping | Ours |
| Production recovered, coordinator hours saved, new scheduler view | Ours |
| Practice switcher, live API badge | Ours |
| Take over button, coordinator copilot panel | Copilot: Paradigm (second iteration idea). Take over: ours |
| Consult notes pre-fill | Ours, based on Paradigm's consult scribe pilot (stretch) |
| Fictional story data, names, rules and values | Ours |
