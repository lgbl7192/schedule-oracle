import {
  apiFetch,
  escapeHtml,
  formatCurrency,
  formatDateHuman,
  renderKpiStrip,
} from './shell.js';

function buildSparklineSvg(values, strokeColor = '#0e7c86', fillColor = 'rgba(14, 124, 134, 0.12)') {
  if (!values || values.length === 0) return '';
  const width = 280;
  const height = 56;
  const pad = 4;
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1e-6, maxVal - minVal);

  const pts = values.map((v, i) => {
    const x = pad + (i / Math.max(1, values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - minVal) / span) * (height - pad * 2);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });

  const linePath = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1][0]},${height - pad} L${pts[0][0]},${height - pad} Z`;
  const last = pts[pts.length - 1];

  return `
    <svg width="100%" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${areaPath}" fill="${fillColor}" />
      <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="${strokeColor}" />
    </svg>
  `;
}

export async function renderInsightsScreen(container, state) {
  container.innerHTML = `<div class="empty-state">Loading practice insights...</div>`;

  const data = await apiFetch(`/api/insights?practice=${encodeURIComponent(state.practiceId)}`);
  const { kpis, trend_30d, suggestions, new_scheduler_comparison: replay, practice } = data;

  renderKpiStrip(kpis);

  const fillSeries = trend_30d.map((d) => d.fill_rate_pct);
  const prodSeries = trend_30d.map((d) => d.production_recovered);
  const mb = kpis.minutes_saved_breakdown;

  container.innerHTML = `
    <div class="insights-header">
      <div>
        <h1 class="schedule-heading">Practice Insights · ${escapeHtml(practice.name)}</h1>
        <div style="font-size:14px;color:var(--ink-muted);">Next 10 open business days utilization, proactive backfill recovery, and schedule optimization opportunities.</div>
      </div>
    </div>

    <!-- 5 Executive KPI Cards -->
    <section class="insights-kpi-grid">
      <div class="card insight-kpi-card" title="Booked surgery & consult minutes (${kpis.booked_minutes_10d}m) divided by template minutes (${kpis.template_minutes_10d}m) over the next 10 open business days">
        <div class="insight-kpi-label">10-Day Fill Rate</div>
        <div class="insight-kpi-val">${kpis.fill_rate}%</div>
        <div class="insight-kpi-note">${Math.round(kpis.booked_minutes_10d / 60)} / ${Math.round(
    kpis.template_minutes_10d / 60
  )} template hrs booked</div>
      </div>

      <div class="card insight-kpi-card" title="Unbooked surgery & consult template hours remaining in the current Mon–Fri week">
        <div class="insight-kpi-label">Open Hours (This Week)</div>
        <div class="insight-kpi-val">${kpis.open_hours_week} hrs</div>
        <div class="insight-kpi-note">Excludes closed holidays &amp; emergency blocks</div>
      </div>

      <div class="card insight-kpi-card" title="Month-to-date slots recovered via approved proactive backfill outreach">
        <div class="insight-kpi-label">Slots Recovered (MTD)</div>
        <div class="insight-kpi-val">${kpis.slots_recovered}</div>
        <div class="insight-kpi-note">${
          kpis.session_slots_recovered > 0
            ? `+${kpis.session_slots_recovered} filled in this session`
            : 'Month-to-date proactive fills'
        }</div>
      </div>

      <div class="card insight-kpi-card" title="Sum of production_type value_usd for surgical slots filled through backfill">
        <div class="insight-kpi-label">Production Recovered</div>
        <div class="insight-kpi-val" style="color:var(--good);">${formatCurrency(
          kpis.production_recovered
        )}</div>
        <div class="insight-kpi-note">${
          kpis.session_production_recovered > 0
            ? `+${formatCurrency(kpis.session_production_recovered)} added this session`
            : 'Illustrative surgical production value'
        }</div>
      </div>

      <div class="card insight-kpi-card" title="Assumptions: ${escapeHtml(mb.formula_note)}">
        <div class="insight-kpi-label">Coordinator Hours Saved &#9432;</div>
        <div class="insight-kpi-val">${kpis.coordinator_hours_saved} hrs</div>
        <div class="insight-kpi-note" title="${escapeHtml(mb.formula_note)}">
          ${mb.backfill_minutes_each}m/backfill · ${mb.pref_update_minutes_each}m/pref · ${
    mb.slot_search_minutes_each
  }m/search
        </div>
      </div>
    </section>

    <!-- 30-Day Sparklines + Optimization Suggestions -->
    <div class="insights-main-cols">
      <div class="insights-left-stack">
        <section class="card" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong style="font-size:15px;">Schedule Optimization Suggestions</strong>
            <span class="chip chip-teal">Live template detectors</span>
          </div>
          <div class="opt-cards-list">
            ${suggestions
              .map(
                (sg) => `
              <div class="opt-suggestion-card">
                <div class="opt-top">
                  <div class="opt-title">${escapeHtml(sg.title)}</div>
                  <span class="chip chip-good">${escapeHtml(sg.impact_label)}</span>
                </div>
                <div class="opt-summary">${escapeHtml(sg.plain_summary)}</div>
                <div class="opt-footer">
                  <span class="opt-evidence">Data: ${escapeHtml(sg.evidence)}</span>
                  <button type="button" class="btn btn-secondary btn-compact" data-show-schedule-date="${escapeHtml(
                    sg.jump_date
                  )}">
                    Show me (${escapeHtml(formatDateHuman(sg.jump_date))}) &rarr;
                  </button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </section>
      </div>

      <div class="insights-right-stack">
        <!-- 30-Day Trends -->
        <section class="card" style="padding:14px;">
          <strong style="font-size:15px;">30-Day Performance Trend</strong>
          <div style="margin-top:10px;">
            <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:4px;">
              <span style="color:var(--ink-muted);">Template Fill Rate (30d)</span>
              <strong>${fillSeries[0]}% &rarr; ${fillSeries[fillSeries.length - 1]}%</strong>
            </div>
            ${buildSparklineSvg(fillSeries, '#0e7c86', 'rgba(14, 124, 134, 0.14)')}
          </div>
          <div style="margin-top:12px;">
            <div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:4px;">
              <span style="color:var(--ink-muted);">Daily Recovered Production (30d)</span>
              <strong>${formatCurrency(prodSeries[prodSeries.length - 1])} latest</strong>
            </div>
            ${buildSparklineSvg(prodSeries, '#15803d', 'rgba(21, 128, 61, 0.14)')}
          </div>
        </section>

        <!-- New Scheduler Replay View -->
        <section class="card" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:15px;">New De Novo Scheduler Benchmark</strong>
            <span class="chip chip-indigo">${replay.replayed_bookings} replayed bookings</span>
          </div>
          <div style="font-size:14px;color:var(--ink-muted);margin-bottom:10px;">
            Replayed ${replay.replayed_bookings} real-world booking requests by a newly onboarded scheduler vs. Schedule Oracle picks:
          </div>
          <div class="replay-metrics-row">
            <div class="replay-stat">
              <div class="replay-num">${replay.template_conflicts_avoided}</div>
              <div class="replay-lbl">Template conflicts avoided</div>
            </div>
            <div class="replay-stat">
              <div class="replay-num">${replay.preference_violations_avoided}</div>
              <div class="replay-lbl">Preference violations avoided</div>
            </div>
            <div class="replay-stat">
              <div class="replay-num">${replay.minutes_saved_per_20_bookings}m</div>
              <div class="replay-lbl">Coordinator time saved</div>
            </div>
          </div>
          <div class="replay-samples">
            ${replay.sample_cases
              .slice(0, 3)
              .map(
                (c) => `
              <div class="replay-case-row">
                <div><strong>${escapeHtml(c.req)}:</strong> Manual <code>${escapeHtml(
                  c.manual_pick
                )}</code> &rarr; Oracle <code>${escapeHtml(c.oracle_pick)}</code></div>
                <div style="color:var(--good);font-size:14px;">&#10003; ${escapeHtml(
                  c.issue_avoided
                )}</div>
              </div>
            `
              )
              .join('')}
          </div>
        </section>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-show-schedule-date]').forEach((btn) => {
    btn.onclick = () => {
      const targetDate = btn.dataset.showScheduleDate;
      state.date = targetDate;
      state.scheduleView = 'day';
      const datePicker = document.getElementById('date-picker');
      if (datePicker) datePicker.value = targetDate;
      window.location.hash = '#/schedule';
    };
  });
}
