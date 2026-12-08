# Phase 6: Preference assistant and feedback loop

Read `AGENTS.md`, `.cursor/rules/30-voice.mdc` (LLM section), `.cursor/rules/40-scheduling-logic.mdc`, and `SPEC.md` sections 3.5, 4.6, 5 (provider_preference, pref_excel_raw), 7 (Scenario 2).

## Goal
Surgeons state preferences in plain words. They land in one reference table, and the scheduler changes right away.

## Scope
- `lib/prefs.js`:
  - Query rules for a provider and weekday (rules for that weekday plus ALL), returned as plain sentences.
  - Parse text into an intent (query, add_rule, feedback) and a structured rule per SPEC 4.6.
  - Write rules (`source` = "assistant", timestamp) after confirm. Deactivate a rule.
  - Map each `pref_excel_raw` line to a structured rule for the import view.
- `lib/llm.js`: if `XAI_API_KEY` and `XAI_TEXT_MODEL` are set, call the xAI chat completions API and ask for strict JSON. On any error or when unset, use the pattern parser. Patterns must cover every phrase in SPEC 4.6 and Scenario 2.
- Routes: `GET /api/prefs?provider=&weekday=`, `POST /api/prefs/parse`, `POST /api/prefs`, `POST /api/prefs/import`.
- Preferences screen: Teams-style chat with bubbles, mic dictation (browser speech recognition, optional), example chips; confirm card with Save and Cancel; reference table with new rows flashing; before and after panel showing slot finder top 3 for a sample request, side by side; Import view showing messy line to structured rule.
- Count preference updates for the Insights time-saved KPI.

## Files
lib/prefs.js, lib/llm.js, server.js, public/js/prefs.js, public/styles.css.

## Acceptance checks (run them)
1. Reset. `curl -s "localhost:3000/api/prefs?provider=<pilot>&weekday=Tue"` includes "Consults start at 2:00 PM on Tuesdays" and the ALL rules.
2. `curl -s -X POST localhost:3000/api/prefs/parse -H 'content-type: application/json' -d '{"provider_id":"<pilot>","text":"Moving forward I need 15 minutes between my extractions"}'` returns a `gap_between` rule for extraction with 15 minutes. This works with no API key.
3. Save it. The slot finder for "Simple extraction, Thursday" now suggests 8:45 AM instead of 8:30 AM. The why line cites the new rule.
4. Parse "The tool put a bone graft on a Friday. I don't want that." Returns `no_procedure_on_day` for bone graft types on Friday. Save it. A Friday bone graft request returns no Friday slots.
5. In the browser: the chat shows the confirm card, Save adds a flashing row to the reference table, the before and after panel shows the change, and Import shows the mapping for all 12 raw lines.
6. Reset removes the new rules. No console errors.

## Do not
- Do not save any rule without a confirm.
- Do not require an API key. The pattern parser must cover the demo phrases.
- Do not edit slot logic beyond reading new rule types if Phase 2 missed any.
