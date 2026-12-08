# AGENTS.md: Schedule Oracle demo

Schedule Oracle is a demo scheduling platform for an oral surgery group (Paradigm Oral Health).
It shows the art of the possible: a hub where the scheduling agent helps coordinators fill
cancellations fast, with a human approval gate, voice, and a preference assistant.
Read `SPEC.md` before any work. It is the source of truth.

## Stack
- Node 20+, Express, exceljs, dotenv, ws (only if needed for voice).
- Plain HTML, CSS and JS in `public/`. No framework, no bundler, no TypeScript.
- The database is one Excel workbook: `data/demo.xlsx`. The clean seed is `data/seed.xlsx`.
- Runs on localhost only (default port 3000). No deploy, no Docker, no auth, no other database.

## Layout
```
AGENTS.md  SPEC.md  .env.example  package.json
server.js              Express app, routes only
lib/config.js          env, demo date, all tunable rules and weights
lib/excel.js           load and save workbook (in memory, save after each write)
lib/schedule.js        schedule grid data, open intervals
lib/slots.js           slot finder, top 3, "why"
lib/backfill.js        tiers, exclusions, scores, chain fill
lib/outreach.js        approval gate, call queue, cadence
lib/prefs.js           preference query, parse, write, feedback-to-rule
lib/insights.js        KPIs and optimization suggestions
lib/llm.js             optional xAI text calls with pattern fallback
lib/voice/             token route, tool handlers, scripted scripts
scripts/seed.js        builds data/seed.xlsx (fixed random seed)
scripts/reset.js       copies seed over demo
scripts/snapshot.js    builds data/snapshots/*.xlsx for the jump menu
data/                  seed.xlsx (committed), demo.xlsx (gitignored), snapshots/
public/                index.html, app.js, styles.css, components in public/js/
```

## Hard rules
- **Mock data only.** Realistic but fictional patients. Phones are 555-01xx. Never connect to CareStack, VoiceStack, Azure SQL, Teams or any real system. Never dial or text a real number.
- **Keep every phase runnable.** After each phase: `npm run seed && npm start` works, the page loads with no console errors, and `npm run reset` restores the start state.
- **Approval gate.** The server rejects any outreach without a saved approval id. Never remove the gate.
- **Fallbacks.** Every voice or LLM call has a fallback. The whole demo must run with no API key and no network.
- **Rules in config.** Tiers, weights, durations, cadence and time-saved assumptions live in `lib/config.js` or the workbook, never buried in code.
- **Explain everything.** Every suggestion and every exclusion shows a short "why".

## Domain and language
- Oral surgery procedures only: consults, extractions, third molars, implants, bone grafts, sinus lifts, IV sedation. Never root canals or general dentistry.
- Say "scheduling coordinators", never "call center".
- The automation is "the scheduling agent". Do not show vendor or model names in the UI except a small "Voice: Grok Voice (live)" or "Voice: scripted" badge.
- Voice framing: the agent makes coordinators faster. Coordinators stay in charge and can take over any call. Never write copy about replacing staff.

## UI bar
- Demo-grade and polished. One design system in `public/styles.css` (CSS variables for color, spacing, radius, type).
- Readable on a 1280x720 screen share. Minimum font 14px.
- Consistent components: cards, chips, buttons, tables, panels, toasts.

## How to work
- Do one phase at a time. Stay inside its scope.
- After coding, run the server, hit the endpoints with curl, and check the page in the browser. Report what you verified.
- Commit at the end of each phase: `phase-N: <summary>`.
