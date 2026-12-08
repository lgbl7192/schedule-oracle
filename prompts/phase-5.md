# Phase 5: Voice front desk and coordinator copilot

Read `AGENTS.md`, `.cursor/rules/30-voice.mdc`, and `SPEC.md` sections 3.7, 6 (all), 7 (Scenario 1).
Docs: https://docs.x.ai/developers/model-capabilities/audio/speech-to-speech and https://docs.x.ai/developers/model-capabilities/audio/ephemeral-tokens

## Goal
The inbound cancel call and the outbound backfill calls happen by voice, with Grok Voice live and a scripted fallback that always works. The coordinator sees everything and can take over.

## Scope
- `lib/voice/`:
  - `POST /api/voice/token`: if `XAI_API_KEY` is set, mint an ephemeral token via `POST https://api.x.ai/v1/realtime/client_secrets` and return it with the model and voice. Else return `{mode:"scripted"}`. Never return or log the key.
  - `GET /api/voice/mode`: `live` or `scripted` per `VOICE_MODE` and key presence.
  - `scripts.js`: the inbound and outbound scripts from SPEC 6.3 with placeholders.
- Browser voice client (`public/js/voice.js`):
  - Live: connect to `wss://api.x.ai/v1/realtime?model=<model>` with subprotocol `xai-client-secret.<token>`. Send `session.update` with voice, instructions (persona in SPEC 6.2), server VAD, and the 5 tools in SPEC 6.2. Play output audio. On function calls, call the local API (lookup, cancel, find slots, book, log outcome) and return the result.
  - Patient side: mic toggle, or "Next patient line" which sends the scripted patient line as `conversation.item.create` text.
  - Scripted: same steps and same API calls, agent lines via `speechSynthesis`, typed transcript.
  - Fallback: any error, missing token, or no first audio in 5 seconds switches to scripted mid-call where possible, with a "fallback: scripted" badge.
- Call panel (slide-over, SPEC 3.7): transcript with speaker labels, "What the agent understood" fields, action timeline, buttons Next line, Pause, Restart, Take over. Take over stops audio, marks the call "Coordinator handling", opens the slot finder pre-filled.
- Hub: "Simulate inbound call" button runs Scenario 1 inbound. After the call, toast "Friday 9:00 AM opened. The scheduling agent is finding the best patients to fill it." and select the new slot.
- Outbound: after approval (Phase 4), when voice is live, each call runs through Grok Voice with the scripted patient replies sent as text. Outcomes are logged via `log_outreach_outcome`. Scripted mode keeps Phase 4 behavior.
- Voice badge in the top bar shows live, scripted, or fallback.

## Files
lib/voice/index.js, lib/voice/scripts.js, server.js, public/js/voice.js, public/js/callpanel.js, public/js/hub.js, public/styles.css.

## Acceptance checks (run them)
1. With `XAI_API_KEY` empty: `curl -s localhost:3000/api/voice/mode` returns scripted. Click "Simulate inbound call". The full scripted call plays. Megan's Friday appointment is cancelled, she is booked Tue Nov 24 8:00 AM, and the Friday slot is selected in the queue with ranked candidates.
2. Turn off Wi-Fi (or block api.x.ai) and repeat. It still works.
3. Set `VOICE_MODE=live` with a fake key. The app falls back to scripted within 5 seconds and shows the badge. No crash.
4. If a real key is available: the live call speaks, the tool calls cancel and rebook via the local API, and the transcript shows both sides. The key never appears in browser devtools or server logs.
5. Take over mid-call stops audio and opens the pre-filled slot finder.
6. After approval, outbound calls play by voice in order and the slot fills. Reset restores everything. No console errors.

## Do not
- Do not put the API key in browser code or responses.
- Do not let voice code write the workbook directly. Use the tools and local API only.
- Do not dial real phones or add telephony.
- Do not write copy that suggests replacing coordinators.
