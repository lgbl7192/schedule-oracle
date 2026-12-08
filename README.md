# Schedule Oracle Cursor kit

Everything Cursor needs to build the Schedule Oracle demo for Paradigm Oral Health.
Demo: Wednesday Nov 18, 8:30 AM Central. You build in Cursor. Cursor writes the code.

## What is in this kit

| File | Where it goes | What it is |
|---|---|---|
| `AGENTS.md` | Repo root | Rules every agent follows |
| `.cursor/rules/*.mdc` | Repo root, `.cursor/rules/` | Scoped Cursor rules (core, mock data, UI, voice, scheduling logic) |
| `SPEC.md` | Repo root | The full product spec |
| `prompts/00-kickoff.md` | Paste into the Project orchestrator | Master prompt to plan and run all phases |
| `prompts/phase-0.md` to `phase-8.md` | Paste one at a time, or let the orchestrator use them | Self-contained phase prompts |
| `DEMO_SCRIPT.md` | Keep open on Wednesday | Click-by-click demo run |
| `.env.example` | Repo root | Env vars. Copy to `.env` |

## Steps

1. **Create the repo.** Make an empty folder `schedule-oracle`, open it in Cursor, and run `git init`.
2. **Add the files.** Copy everything in this kit into the repo root, keeping the folders (`.cursor/rules/`, `prompts/`). Copy `.env.example` to `.env`. Add your xAI key as `XAI_API_KEY` if you want live voice. The app runs without it.
3. **Create the Cursor Project** on that repo. Turn on Plan mode.
4. **Paste `prompts/00-kickoff.md`** into the orchestrator. It reads SPEC.md and AGENTS.md, writes a plan, and waits for your OK. Approve the plan. It then runs the phases in order through sub-agents and checks each one.
5. **Or go phase by phase.** Paste `prompts/phase-0.md`, check it, then the next. Recommended order: 0, 1, 2, 3, 4, 6, 5, 7, 8.

Must-haves: phases 0 to 4 and 6. Phase 5 (live voice) and 7 (insights) raise the wow. Phase 8 makes the demo safe.

## Run the app
```
npm install
npm run seed      # builds data/seed.xlsx
npm start         # http://localhost:3000
npm run reset     # back to the demo start state
```
Press `?` in the app for the presenter jump menu.

## What you need to provide
- `XAI_API_KEY` for live Grok Voice and the preference parser. Optional. Without it, voice runs in scripted mode and parsing uses patterns.
- Optional: `PILOT_PROVIDER_NAME` if the spelling should differ from "Dr. Ballenger". Check the invite.
- Close `data/demo.xlsx` in Excel while the app runs.
