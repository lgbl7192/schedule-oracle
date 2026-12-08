# Phase 0: Scaffold and rich mock workbook

Read `AGENTS.md` and `SPEC.md` (sections 5, 5.1, 5.2) first.

## Goal
A runnable Node app that serves a placeholder page and a deterministic, realistic mock workbook.

## Scope
- `package.json` with scripts: `start` (node server.js), `seed` (node scripts/seed.js), `reset` (node scripts/reset.js). Dependencies: express, exceljs, dotenv. Node 20+.
- `lib/config.js`: reads `.env` (PORT, DEMO_TODAY, PILOT_PROVIDER_NAME, VOICE_MODE, XAI_* vars). Holds tunables: `tierOrder` ("A_FIRST"), `weights` {fit 30, likelihood 25, preference 20, waiting 15, value 10}, `cadenceDays` 7, `shortNoticeBusinessDays` 2, `gridMinutes` 15, `timeSaved` {backfill 14, prefUpdate 6, slotSearch 3}.
- `lib/excel.js`: load `data/demo.xlsx` into memory (copy `data/seed.xlsx` if missing), typed sheet helpers (`rows(sheet)`, `insert`, `update`, `remove`), save after every write.
- `scripts/seed.js`: builds `data/seed.xlsx` with every sheet and column in SPEC.md section 5. Fixed random seed. Fill it per section 5.1 and create every story record in 5.2 exactly. The seed must respect the pilot's preference rules except where a story record needs otherwise.
- `scripts/reset.js`: copies `data/seed.xlsx` over `data/demo.xlsx`. Also `POST /api/reset` does the same and reloads memory.
- `server.js`: Express, serves `public/`, routes `GET /api/health`, `GET /api/meta`, `POST /api/reset`.
- `public/index.html`, `styles.css` (the design system variables from `.cursor/rules/20-ui-design.mdc`), `app.js`: a branded placeholder showing "Schedule Oracle", practice name, and data-as-of.
- `.gitignore`: node_modules, .env, data/demo.xlsx.

## Files
package.json, server.js, lib/config.js, lib/excel.js, scripts/seed.js, scripts/reset.js, public/index.html, public/styles.css, public/app.js, .gitignore, data/seed.xlsx.

## Acceptance checks (run them)
1. `npm install && npm run seed && npm start` starts with no errors.
2. `curl -s localhost:3000/api/health` returns `{"ok":true}`.
3. `curl -s localhost:3000/api/meta` shows demo_today 2026-11-18 and the seed time.
4. Write a quick node check that opens `data/seed.xlsx` and prints row counts: 80 patients, 4 providers, 6 operatories, 9 production types, appointments for Nov 16 to Dec 4, no appointments on Nov 26.
5. The check finds Megan Alvarez on Fri Nov 20 9:00 AM with the pilot provider, and Jordan, Linda, Marcus, Samuel, Thomas, Rachel and Dev with the fields in SPEC 5.2.
6. Run `npm run seed` twice. The two files have identical data.
7. `npm run reset` works. Open the page in the browser: branded placeholder, no console errors.

## Do not
- Do not add a database, framework, bundler or TypeScript.
- Do not use real people's data. Phones are 555-01xx.
- Do not build UI beyond the placeholder.
- Do not hardcode the pilot name outside config.
