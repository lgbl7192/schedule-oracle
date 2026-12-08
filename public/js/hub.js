import {
  apiFetch,
  escapeHtml,
  formatDateHuman,
  formatTime12,
} from './shell.js';

function statusChipClass(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'filled') return 'chip-good';
  if (s.includes('call') || s.includes('awaiting')) return 'chip-warn';
  return 'chip-teal';
}

function sourceLabel(source) {
  if (source === 'chain') return 'Chain move-up';
  if (source === 'template_gap') return 'Template gap';
  return 'Cancelled';
}

export async function updateNavOpenSlotCount(state) {
  try {
    const res = await apiFetch(`/api/open-slots?practice=${encodeURIComponent(state.practiceId)}`);
    const openCount = (res.slots || []).filter((s) => s.status !== 'Filled').length;
    const badge = document.getElementById('nav-open-count');
    if (badge) {
      badge.textContent = String(openCount);
      badge.hidden = openCount === 0;
    }
    return res.slots || [];
  } catch (_) {
    return [];
  }
}

export async function renderHubScreen(container, state) {
  state.refreshOpenSlotBadge = () => updateNavOpenSlotCount(state);

  const slots = await updateNavOpenSlotCount(state);
  let allPracticeSlots = slots;
  // Re-fetch all slots for practice (including Filled)
  try {
    const full = await apiFetch(`/api/open-slots?practice=${encodeURIComponent(state.practiceId)}`);
    allPracticeSlots = full.slots || [];
  } catch (_) {}

  if (
    allPracticeSlots.length > 0 &&
    (!state.selectedSlotId || !allPracticeSlots.some((s) => s.slot_id === state.selectedSlotId))
  ) {
    state.selectedSlotId = allPracticeSlots[0].slot_id;
  } else if (allPracticeSlots.length === 0) {
    state.selectedSlotId = null;
  }

  let backfillData = null;
  if (state.selectedSlotId) {
    try {
      backfillData = await apiFetch(
        `/api/backfill/${encodeURIComponent(state.selectedSlotId)}?tierOrder=${encodeURIComponent(
          state.tierOrder
        )}`
      );
    } catch (err) {
      console.error('Backfill load error:', err);
    }
  }

  const queueCardsHtml =
    allPracticeSlots.length === 0
      ? `
        <div class="empty-state">
          <div class="empty-state-title">No open slots in queue</div>
          <div>Simulate an inbound patient cancellation above or cancel an appointment on the Schedule screen to trigger proactive backfill.</div>
        </div>
      `
      : allPracticeSlots
          .map((s) => {
            const active = s.slot_id === state.selectedSlotId;
            const flash = state.lastFlashedSlotId === s.slot_id ? 'flash-once' : '';
            return `
              <div class="queue-slot-card ${active ? 'active' : ''} ${flash}" data-slot-id="${escapeHtml(
              s.slot_id
            )}">
                <div class="queue-slot-top">
                  <span class="queue-slot-date">${escapeHtml(s.date_human)} · ${escapeHtml(
              s.start_12h
            )}</span>
                  <span class="chip ${statusChipClass(s.status)}">${escapeHtml(s.status)}</span>
                </div>
                <div class="queue-slot-meta">
                  ${escapeHtml(s.provider_name)} · ${escapeHtml(s.room_name)} · ${s.minutes} min
                </div>
                <div class="queue-slot-chips">
                  <span class="chip">${escapeHtml(s.block_type)}</span>
                  <span class="chip ${s.source === 'chain' ? 'chip-indigo' : ''}">${escapeHtml(
              sourceLabel(s.source)
            )}</span>
                </div>
              </div>
            `;
          })
          .join('');

  if (state.lastFlashedSlotId) {
    setTimeout(() => {
      state.lastFlashedSlotId = null;
    }, 1700);
  }

  const centerHtml = !backfillData
    ? `
      <div class="pane-header">
        <h2 class="pane-title">Ranked Candidates</h2>
        <span class="chip chip-teal">Unscheduled first</span>
      </div>
      <div class="pane-body">
        <div class="empty-state">
          <div class="empty-state-title">Select an open slot</div>
          <div>Ranked Tier A (accepted, unscheduled) and Tier B (move-up) candidates will appear here with plain-English explanations and Coordinator Lead approval.</div>
        </div>
      </div>
    `
    : buildCenterPaneHtml(backfillData, state);

  container.innerHTML = `
    <div class="hub-grid">
      <!-- Left: Cancellation Queue -->
      <section class="hub-pane">
        <div class="pane-header">
          <h2 class="pane-title">Cancellation Queue</h2>
          <span class="chip">${allPracticeSlots.filter((s) => s.status !== 'Filled').length} open</span>
        </div>
        <div style="padding:10px 12px 0;flex-shrink:0;">
          <button type="button" class="btn btn-primary" id="simulate-inbound-btn" style="width:100%;">
            &#9742; Simulate inbound call
          </button>
        </div>
        <div class="pane-body queue-list">
          ${queueCardsHtml}
        </div>
      </section>

      <!-- Center: Ranked Candidates & Approval -->
      <section class="hub-pane" id="hub-center-pane">
        ${centerHtml}
      </section>

      <!-- Right: Context / Outreach Log / Mini Schedule -->
      <section class="hub-pane" id="hub-right-pane">
        <div class="pane-header">
          <h2 class="pane-title" id="hub-right-title">Day Schedule Context</h2>
        </div>
        <div class="pane-body" id="hub-right-body">
          <div class="empty-state">Loading context...</div>
        </div>
      </section>
    </div>
  `;

  // Wire inbound call simulation hook (Phase 5 registers state.onSimulateInboundCall; fallback cancels Megan if Phase 5 not loaded yet)
  const simBtn = container.querySelector('#simulate-inbound-btn');
  if (simBtn) {
    simBtn.onclick = async () => {
      if (typeof state.onSimulateInboundCall === 'function') {
        await state.onSimulateInboundCall();
      }
    };
  }

  // Wire slot card selection
  container.querySelectorAll('[data-slot-id]').forEach((card) => {
    card.onclick = () => {
      state.selectedSlotId = card.dataset.slotId;
      state.activeApprovalId = null;
      renderHubScreen(container, state);
    };
  });

  // Wire tier order toggle
  container.querySelectorAll('[data-tier-order]').forEach((btn) => {
    btn.onclick = () => {
      state.tierOrder = btn.dataset.tierOrder;
      renderHubScreen(container, state);
    };
  });

  // Wire excluded collapsible toggle
  const exclToggle = container.querySelector('#excluded-toggle-btn');
  const exclBody = container.querySelector('#excluded-list-body');
  if (exclToggle && exclBody) {
    exclToggle.onclick = () => {
      const nextHidden = !exclBody.hidden;
      exclBody.hidden = nextHidden;
      exclToggle.querySelector('.excl-chevron').textContent = nextHidden ? '▸' : '▾';
    };
  }

  // Allow Phase 4 outreach module to wire approval box & right panel
  if (typeof state.mountOutreachControls === 'function' && backfillData) {
    await state.mountOutreachControls(container, backfillData, state, () =>
      renderHubScreen(container, state)
    );
  } else {
    await renderRightMiniSchedule(
      container.querySelector('#hub-right-body'),
      backfillData?.slot || null,
      state
    );
  }
}

function buildCenterPaneHtml(backfillData, state) {
  const { slot, candidates, excluded, tier_order } = backfillData;

  const rowsHtml =
    candidates.length === 0
      ? `<div class="empty-state">No eligible candidates match this slot's rules.</div>`
      : candidates
          .map((c, idx) => {
            const sb = c.score_breakdown;
            const breakdownTooltip = `Score ${c.score}/100 — Fit: ${sb.fit}/30 · Likelihood: ${sb.likelihood}/25 · Day/Time: ${sb.preference}/20 · Waiting: ${sb.waiting}/15 · Value: ${sb.value}/10`;
            const defaultChecked = idx < 3 && slot.status === 'Open' ? 'checked' : '';
            const checkboxDisabled = slot.status === 'Filled' ? 'disabled' : '';

            return `
              <div class="cand-row" title="${escapeHtml(breakdownTooltip)}">
                <div class="cand-check-col">
                  <input type="checkbox" class="cand-checkbox" data-patient-id="${escapeHtml(
                    c.patient_id
                  )}" ${defaultChecked} ${checkboxDisabled} aria-label="Approve ${escapeHtml(
              c.patient_name
            )}" />
                  <span class="cand-rank">#${c.rank}</span>
                </div>

                <div class="cand-main-col">
                  <div class="cand-top-line">
                    <span class="cand-name">${escapeHtml(c.patient_name)} <span class="cand-age">· ${
              c.age
            }</span></span>
                    <span class="chip ${c.tier === 'A' ? 'chip-teal' : 'chip-indigo'}">${escapeHtml(
              c.tier_label
            )}</span>
                    <span class="chip">${escapeHtml(c.production_name)} (${c.minutes}m)</span>
                    <span class="chip chip-good" title="${escapeHtml(
                      c.likelihood_reason
                    )}">Answer ${c.likelihood}%</span>
                  </div>

                  <div class="cand-why">${escapeHtml(c.why)}</div>

                  <div class="cand-breakdown-inline">
                    Fit ${sb.fit} · Answer ${sb.likelihood} · Pref ${sb.preference} · Wait ${
              sb.waiting
            } · Value ${sb.value}
                  </div>

                  ${
                    c.chain
                      ? `<div class="chain-preview-pill">&#8635; Chain preview: ${escapeHtml(
                          c.chain.text
                        )}</div>`
                      : ''
                  }
                </div>

                <div class="cand-score-col">
                  <div class="cand-score-num">${c.score}</div>
                  <div class="score-bar-track">
                    <div class="score-bar-fill" style="width:${Math.min(100, c.score)}%;"></div>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  const excludedHtml = `
    <div class="excluded-section">
      <button type="button" class="excluded-toggle" id="excluded-toggle-btn">
        <span class="excl-chevron">▸</span>
        <span>Excluded patients (${excluded.length}) — skipped automatically with clinical &amp; cadence reasons</span>
      </button>
      <div id="excluded-list-body" class="excluded-list" hidden>
        ${excluded
          .map(
            (ex) => `
          <div class="excluded-row">
            <div style="font-weight:700;">${escapeHtml(ex.patient_name)} <span style="color:var(--ink-muted);font-weight:500;">· Age ${
              ex.age
            } · ${escapeHtml(ex.production_name)} (${ex.minutes}m)</span></div>
            <div style="color:var(--bad);margin-top:2px;">${escapeHtml(ex.reason)}</div>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;

  return `
    <div class="pane-header" style="flex-wrap:wrap;gap:8px;">
      <div>
        <h2 class="pane-title">${escapeHtml(slot.date_human)} · ${escapeHtml(slot.start_12h)} (${
    slot.minutes
  } min ${escapeHtml(slot.block_type)})</h2>
        <div style="font-size:14px;color:var(--ink-muted);">${escapeHtml(
          slot.provider_name
        )} · ${escapeHtml(slot.room_name)} · Status: <strong>${escapeHtml(slot.status)}</strong></div>
      </div>
      <div class="segmented" role="group" aria-label="Tier ordering">
        <button type="button" class="segmented-btn ${
          tier_order === 'A_FIRST' ? 'active' : ''
        }" data-tier-order="A_FIRST">Unscheduled first</button>
        <button type="button" class="segmented-btn ${
          tier_order === 'B_FIRST' ? 'active' : ''
        }" data-tier-order="B_FIRST">Move-ups first</button>
      </div>
    </div>

    <div class="pane-body cand-scroll-area">
      <div class="cand-list">${rowsHtml}</div>
      ${excludedHtml}
    </div>

    <div class="approval-gate-box" id="approval-gate-host">
      <div>
        <div class="approval-title">The scheduling agent will call these patients, in order.</div>
        <div class="approval-sub">Approver: <strong>Coordinator lead</strong> · Human approval gate required before outreach</div>
      </div>
      <button type="button" class="btn btn-primary" id="approve-outreach-btn" ${
        slot.status === 'Filled' ? 'disabled' : ''
      }>
        ${slot.status === 'Filled' ? 'Slot Filled' : 'Approve &amp; Start Outreach'}
      </button>
    </div>
  `;
}

export async function renderRightMiniSchedule(bodyEl, slot, state) {
  if (!bodyEl) return;
  const targetDate = slot?.date || state.date;
  const targetPractice = slot?.practice_id || state.practiceId;

  const dayData = await apiFetch(
    `/api/schedule?practice=${encodeURIComponent(targetPractice)}&date=${encodeURIComponent(
      targetDate
    )}&view=day`
  );

  const relevantCols = slot
    ? dayData.columns.filter(
        (c) => c.provider_id === slot.provider_id && c.operatory_id === slot.operatory_id
      )
    : dayData.columns.slice(0, 2);

  const items = [];
  for (const col of relevantCols) {
    for (const a of col.appointments) {
      items.push({
        start: a.start,
        minutes: a.minutes,
        label: `${a.patient_name} · ${a.production_name}`,
        kind: a.source === 'backfill' ? 'filled' : 'booked',
      });
    }
  }
  if (slot && slot.status !== 'Filled') {
    items.push({
      start: slot.start,
      minutes: slot.minutes,
      label: `OPEN SLOT (${slot.minutes}m ${slot.block_type})`,
      kind: 'open',
    });
  }
  items.sort((a, b) => a.start.localeCompare(b.start));

  bodyEl.innerHTML = `
    <div style="margin-bottom:10px;">
      <div style="font-size:15px;font-weight:700;">${escapeHtml(formatDateHuman(targetDate))}</div>
      <div style="font-size:14px;color:var(--ink-muted);">${escapeHtml(
        slot ? `${slot.provider_name} · ${slot.room_name}` : dayData.practice.name
      )}</div>
    </div>
    <div class="mini-sched-list">
      ${
        items.length === 0
          ? `<div class="empty-state">No bookings on this room/date.</div>`
          : items
              .map(
                (it) => `
            <div class="mini-sched-row ${
              it.kind === 'open'
                ? 'mini-sched-proposed'
                : it.kind === 'filled'
                ? 'mini-sched-filled'
                : ''
            }">
              <span class="mini-sched-time">${escapeHtml(formatTime12(it.start))}</span>
              <span class="mini-sched-desc">${escapeHtml(it.label)}</span>
              <span class="mini-sched-dur">${it.minutes}m</span>
            </div>
          `
              )
              .join('')
      }
    </div>
  `;
}
