# Kickoff prompt (paste into the Cursor Project orchestrator, Plan mode on)

You are the orchestrator for building **Schedule Oracle**, a polished localhost demo of a scheduling
platform for an oral surgery group. The customer demo is Wednesday Nov 18 at 8:30 AM Central.

## Read first
1. `AGENTS.md` (stack, layout, hard rules).
2. `.cursor/rules/*.mdc` (core, mock data, UI bar, voice, scheduling logic).
3. `SPEC.md` (the full product spec, the source of truth).
4. `prompts/phase-0.md` to `prompts/phase-8.md` (one prompt per phase, with acceptance checks).

## Your job
1. **Plan mode first.** Write a short plan: phase order, which sub-agent does what, what can run in parallel, and the risks. Wait for my approval before writing code.
2. Run the phases in this order: 0, 1, 2, 3, 4, 6, 5, 7, 8. Phase 0 must finish before anything else. After Phase 1, phases 2 and 6 can run in parallel if their files don't overlap. Phase 3 needs 2. Phase 4 needs 3. Phase 5 needs 3 and 4. Phase 7 needs 4. Phase 8 is last.
3. Give each sub-agent the full text of its phase prompt plus AGENTS.md. Keep each one inside its phase scope.
4. After each phase, verify it yourself using the phase's acceptance checks: run `npm run seed && npm start`, curl the endpoints, open http://localhost:3000 in the browser, and check there are no console errors. Then run `npm run reset` and check again.
5. If a check fails, send the failure back to the same sub-agent with the exact output. Do not move on until the phase passes.
6. Commit after each phase: `phase-N: <summary>`. Tag `demo-core` after phases 0 to 4 and 6 pass.
7. At the end, run both demo scenarios in SPEC.md section 7 end to end in scripted voice mode with no API key, then in live mode if `XAI_API_KEY` is set. Report results.

## Priorities
- Must-haves: phases 0, 1, 2, 3, 4, 6. If time is short, phase 5 can ship scripted-only and phase 7 can ship the KPI strip only.
- The app must always run with no API key and no network.
- Quality bar: it must look like a finished product, clearly beyond a basic mockup. Consistent design system, smooth, readable at 1280x720.
- Mock data only. Never connect to real systems or dial real numbers.

## Report back after each phase
- What was built, files touched.
- Acceptance checks run and their results.
- Anything that needs my decision.
