# Phase 7: Insights

Read `AGENTS.md` and `SPEC.md` sections 3.6, 4.7, 5 (kpi_history).

## Goal
Leaders see fill rate, recovered production, coordinator time saved, and concrete ways to improve the schedule.

## Scope
- `lib/insights.js`: KPIs per SPEC 4.7; 30-day trends from `kpi_history` plus this session; suggestion detectors (local cases in sedation-capable morning blocks, fragmented gaps under 30 min, consult blocks over 90% full while surgery is under 80%), each with the data behind it and an estimated weekly impact; new scheduler comparison over 20 replayed bookings.
- `GET /api/insights?practice=`.
- Insights screen: KPI cards, sparklines (inline SVG, no chart library), suggestion cards with "Show me" that jumps to the schedule day, new scheduler comparison card, time-saved assumptions tooltip.
- KPI strip in the top bar uses the same numbers.

## Files
lib/insights.js, server.js, public/js/insights.js, public/styles.css.

## Acceptance checks (run them)
1. `curl -s "localhost:3000/api/insights?practice=<pilot>"` returns fill rate, open hours, slots recovered, production recovered, hours saved, 2 to 4 suggestions with evidence, and the comparison.
2. Run Scenario 1 (cancel, approve, fill). Insights numbers go up by 1 slot and $2,600, and hours saved goes up.
3. Each suggestion's "Show me" opens the right schedule day.
4. Switching to Omaha shows that practice's numbers.
5. No console errors. Reset restores the seeded numbers.

## Do not
- Do not add chart libraries or CDNs.
- Do not show numbers without a tooltip or note explaining how they are computed.
