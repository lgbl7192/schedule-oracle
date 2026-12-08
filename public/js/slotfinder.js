import {
  apiFetch,
  closeModal,
  escapeHtml,
  formatDateHuman,
  formatTime12,
  openModal,
  refreshKpiStrip,
  showToast,
} from './shell.js';

const WEEKDAY_CHIPS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

const IN_ROOM_PRESETS = [
  {
    id: 'preset_ext_imp',
    label: 'Extraction with immediate implant, 30 min, local',
    production_code: 'EXT_IMP',
    minutes: 30,
    preferred_days: ['Tue', 'Thu'],
    preferred_time: 'morning',
    urgency: 'soon',
  },
  {
    id: 'preset_tm_iv',
    label: 'Third molars (all 4) with IV sedation, 60 min',
    production_code: 'TM_IV',
    minutes: 60,
    preferred_days: ['Tue', 'Fri'],
    preferred_time: 'morning',
    urgency: 'routine',
  },
  {
    id: 'preset_imp',
    label: 'Single endosseous implant placement, 60 min, local',
    production_code: 'IMP',
    minutes: 60,
    preferred_days: ['Mon', 'Wed', 'Fri'],
    preferred_time: 'morning',
    urgency: 'routine',
  },
  {
    id: 'preset_bg',
    label: 'Extraction with ridge bone graft, 75 min, complex',
    production_code: 'BG',
    minutes: 75,
    preferred_days: ['Wed', 'Thu'],
    preferred_time: 'morning',
    urgency: 'routine',
  },
];

export async function renderSlotFinderScreen(container, state) {
  const prefill = state.slotFinderPrefill || null;
  state.slotFinderPrefill = null;

  const practiceProviders = state.providers.filter((p) => p.practice_id === state.practiceId);
  const defaultProviderId =
    prefill?.provider_id ||
    (practiceProviders.some((p) => p.provider_id === state.providerId)
      ? state.providerId
      : practiceProviders[0]?.provider_id);

  const formState = {
    inRoomMode: Boolean(state.inRoomMode),
    provider_id: defaultProviderId,
    production_code: prefill?.production_code || 'IMP',
    minutes: prefill?.minutes || 60,
    preferred_days: prefill?.preferred_days || ['Tue', 'Thu'],
    preferred_time: prefill?.preferred_time || 'morning',
    urgency: prefill?.urgency || 'routine',
    patient_id: prefill?.patient_id || 'PAT_024',
    patient_name: prefill?.patient_name || '',
    selectedSlotIndex: 0,
    results: null,
    patients: [],
    consultSummaries: [],
  };

  // Sync default minutes if production_code came from prefill without explicit minutes
  const matchedProd = state.productionTypes.find((pt) => pt.code === formState.production_code);
  if (matchedProd && !prefill?.minutes) {
    formState.minutes = matchedProd.default_minutes;
  }

  try {
    const patData = await apiFetch('/api/patients');
    formState.patients = patData.patients || [];
    formState.consultSummaries = patData.consult_summaries || [];
  } catch (_) {
    // Non-fatal
  }

  async function runSearch() {
    const res = await apiFetch('/api/slots/suggest', {
      method: 'POST',
      body: {
        provider_id: formState.provider_id,
        production_code: formState.production_code,
        minutes: Number(formState.minutes),
        preferred_days: formState.preferred_days,
        preferred_time: formState.preferred_time,
        urgency: formState.urgency,
      },
    });
    formState.results = res;
    formState.selectedSlotIndex = 0;
    await renderLayout();
  }

  async function renderMiniSchedule(slot) {
    const host = container.querySelector('#slot-mini-schedule');
    if (!host) return;
    if (!slot) {
      host.innerHTML = `<div class="empty-state">Select a suggested slot card to preview it on that day's operatory schedule.</div>`;
      return;
    }

    const dayData = await apiFetch(
      `/api/schedule?practice=${encodeURIComponent(slot.practice_id)}&date=${encodeURIComponent(
        slot.date
      )}&view=day`
    );

    const targetCol = dayData.columns.find(
      (c) => c.provider_id === slot.provider_id && c.operatory_id === slot.operatory_id
    );

    const items = [];
    if (targetCol) {
      for (const a of targetCol.appointments) {
        items.push({
          type: 'booked',
          start: a.start,
          minutes: a.minutes,
          label: `${a.patient_name} · ${a.production_name}`,
        });
      }
    }
    items.push({
      type: 'candidate',
      start: slot.start,
      minutes: slot.minutes,
      label: `PROPOSED: ${slot.production_name} (${slot.minutes}m)`,
    });
    items.sort((a, b) => a.start.localeCompare(b.start));

    host.innerHTML = `
      <div class="mini-sched-header">
        <div>
          <div style="font-size:15px;font-weight:700;">${escapeHtml(formatDateHuman(slot.date))}</div>
          <div style="font-size:14px;color:var(--ink-muted);">${escapeHtml(slot.provider_name)} · ${escapeHtml(
      slot.room_name
    )}</div>
        </div>
        <span class="chip chip-teal">${escapeHtml(slot.start_12h)} – ${escapeHtml(slot.end_12h)}</span>
      </div>
      <div class="mini-sched-list">
        ${items
          .map(
            (it) => `
          <div class="mini-sched-row ${it.type === 'candidate' ? 'mini-sched-proposed' : ''}">
            <span class="mini-sched-time">${escapeHtml(formatTime12(it.start))}</span>
            <span class="mini-sched-desc">${escapeHtml(it.label)}</span>
            <span class="mini-sched-dur">${it.minutes}m</span>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  function openBookConfirmModal(slot) {
    const patientOptions = formState.patients
      .slice(0, 35)
      .map(
        (p) =>
          `<option value="${escapeHtml(p.patient_id)}" ${
            p.patient_id === formState.patient_id ? 'selected' : ''
          }>${escapeHtml(`${p.first_name} ${p.last_name} (Age ${p.age} · ${p.phone})`)}</option>`
      )
      .join('');

    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h2 style="margin:0;font-size:18px;">Confirm Surgical Booking</h2>
        <button type="button" class="btn-icon" id="book-modal-close">&times;</button>
      </div>
      <div class="card" style="padding:14px;background:var(--bg);margin-bottom:14px;">
        <div style="font-size:16px;font-weight:700;">${escapeHtml(formatDateHuman(slot.date))} at ${escapeHtml(
      slot.start_12h
    )}</div>
        <div style="font-size:14px;color:var(--ink-muted);margin-top:4px;">
          ${escapeHtml(slot.provider_name)} · ${escapeHtml(slot.room_name)} · ${escapeHtml(
      slot.production_name
    )} (${slot.minutes} min)
        </div>
        <div style="font-size:14px;color:var(--accent);margin-top:6px;font-weight:600;">
          Why picked: ${escapeHtml(slot.why)}
        </div>
      </div>
      <div class="form-field" style="margin-bottom:16px;">
        <label class="form-label" for="book-patient-select">Patient</label>
        <select id="book-patient-select" class="form-select">${patientOptions}</select>
      </div>
      <div id="book-modal-err" style="color:var(--bad);font-size:14px;margin-bottom:10px;" hidden></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn btn-secondary" id="book-modal-cancel">Cancel</button>
        <button type="button" class="btn btn-primary" id="book-modal-confirm">Confirm &amp; Book Appointment</button>
      </div>
    `);

    document.getElementById('book-modal-close').onclick = closeModal;
    document.getElementById('book-modal-cancel').onclick = closeModal;
    document.getElementById('book-modal-confirm').onclick = async () => {
      const errEl = document.getElementById('book-modal-err');
      errEl.hidden = true;
      try {
        const chosenPat = document.getElementById('book-patient-select').value;
        const res = await apiFetch('/api/slots/book', {
          method: 'POST',
          body: {
            patient_id: chosenPat,
            provider_id: slot.provider_id,
            operatory_id: slot.operatory_id,
            date: slot.date,
            start: slot.start,
            minutes: slot.minutes,
            production_code: slot.production_code,
          },
        });
        closeModal();
        state.lastFlashedAppointmentId = res.appointment.appointment_id;
        state.date = slot.date;
        const datePicker = document.getElementById('date-picker');
        if (datePicker) datePicker.value = slot.date;
        await refreshKpiStrip(state);
        showToast(
          `Booked ${res.appointment.patient_name} on ${formatDateHuman(slot.date)} at ${slot.start_12h}.`
        );
        await runSearch();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    };
  }

  async function renderLayout() {
    state.inRoomMode = formState.inRoomMode;
    const slotsList = formState.results?.slots || [];
    const activeSlot = slotsList[formState.selectedSlotIndex] || null;

    if (formState.inRoomMode) {
      container.innerHTML = `
        <div class="inroom-wrapper">
          <div class="inroom-card card">
            <div class="inroom-header">
              <div>
                <span class="chip chip-teal">In-Room Consult Overlay</span>
                <h1 style="margin:6px 0 2px;font-size:18px;">Chairside Treatment Booking</h1>
                <div style="font-size:14px;color:var(--ink-muted);">Sized to sit beside CareStack right after presenting the treatment plan.</div>
              </div>
              <button type="button" class="btn btn-secondary btn-compact" id="exit-inroom-btn">Standard View</button>
            </div>

            <div class="inroom-controls">
              <div class="form-field">
                <label class="form-label" for="inroom-preset">Treatment Plan Item</label>
                <select id="inroom-preset" class="form-select">
                  ${IN_ROOM_PRESETS.map(
                    (pr) =>
                      `<option value="${pr.id}" ${
                        pr.production_code === formState.production_code ? 'selected' : ''
                      }>${escapeHtml(pr.label)}</option>`
                  ).join('')}
                </select>
              </div>
              <div style="display:flex;gap:8px;align-items:flex-end;">
                <div class="form-field" style="flex:1;">
                  <label class="form-label" for="inroom-prov">Surgeon</label>
                  <select id="inroom-prov" class="form-select">
                    ${practiceProviders
                      .map(
                        (p) =>
                          `<option value="${escapeHtml(p.provider_id)}" ${
                            p.provider_id === formState.provider_id ? 'selected' : ''
                          }>${escapeHtml(p.display_name)}</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <button type="button" class="btn btn-secondary" id="consult-notes-btn" title="Pre-fill from consult scribe summary">From Consult Notes</button>
              </div>
              <div id="consult-scribe-banner" class="consult-banner" hidden></div>
            </div>

            <div class="slot-cards-stack">
              ${
                slotsList.length === 0
                  ? `<div class="empty-state">No matching slots in the next 10 business days.</div>`
                  : slotsList
                      .map(
                        (s, idx) => `
                  <div class="slot-result-card ${idx === formState.selectedSlotIndex ? 'selected' : ''}" data-slot-idx="${idx}">
                    <div class="slot-result-main">
                      <div>
                        <div class="slot-result-time">#${idx + 1} · ${escapeHtml(
                          formatDateHuman(s.date)
                        )} at ${escapeHtml(s.start_12h)}</div>
                        <div class="slot-result-meta">${escapeHtml(s.provider_name)} · ${escapeHtml(
                          s.room_name
                        )} · ${s.minutes} min</div>
                        <div class="slot-result-why">${escapeHtml(s.why)}</div>
                      </div>
                      <button type="button" class="btn btn-primary" data-book-idx="${idx}">Book</button>
                    </div>
                  </div>
                `
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      `;

      container.querySelector('#exit-inroom-btn').onclick = () => {
        formState.inRoomMode = false;
        renderLayout();
      };

      container.querySelector('#inroom-preset').onchange = async (e) => {
        const preset = IN_ROOM_PRESETS.find((p) => p.id === e.target.value);
        if (preset) {
          formState.production_code = preset.production_code;
          formState.minutes = preset.minutes;
          formState.preferred_days = [...preset.preferred_days];
          formState.preferred_time = preset.preferred_time;
          formState.urgency = preset.urgency;
          await runSearch();
        }
      };

      container.querySelector('#inroom-prov').onchange = async (e) => {
        formState.provider_id = e.target.value;
        await runSearch();
      };

      container.querySelector('#consult-notes-btn').onclick = async () => {
        const sample = formState.consultSummaries[0];
        if (!sample) return;
        formState.production_code = sample.suggested_code;
        const pt = state.productionTypes.find((x) => x.code === sample.suggested_code);
        if (pt) formState.minutes = pt.default_minutes;
        formState.patient_id = sample.patient_id;
        await runSearch();
        const banner = container.querySelector('#consult-scribe-banner');
        if (banner) {
          banner.hidden = false;
          banner.textContent = `Consult summary loaded: "${sample.summary}"`;
        }
      };

      container.querySelectorAll('[data-book-idx]').forEach((btn) => {
        btn.onclick = (ev) => {
          ev.stopPropagation();
          const slot = slotsList[Number(btn.dataset.bookIdx)];
          if (slot) openBookConfirmModal(slot);
        };
      });

      return;
    }

    // Standard Full Slot Finder View
    container.innerHTML = `
      <div class="slotfinder-header">
        <div>
          <h1 class="schedule-heading">Slot Finder</h1>
          <div style="font-size:14px;color:var(--ink-muted);">Top 3 valid slots across the next 10 open business days, honoring every active surgeon preference rule.</div>
        </div>
        <button type="button" class="btn btn-secondary" id="enter-inroom-btn">In-Room Consult Mode</button>
      </div>

      ${
        formState.patient_name
          ? `<div class="card" style="padding:10px 14px;margin-bottom:10px;background:var(--accent-soft);border-color:var(--accent-border);font-size:14px;font-weight:600;">
               Coordinator Take-Over Active · Finding reschedule options for ${escapeHtml(formState.patient_name)}
             </div>`
          : ''
      }

      <div class="slotfinder-grid">
        <!-- Search Form -->
        <section class="card slotfinder-form-card">
          <div class="form-field">
            <label class="form-label" for="sf-provider">Provider</label>
            <select id="sf-provider" class="form-select">
              ${practiceProviders
                .map(
                  (p) =>
                    `<option value="${escapeHtml(p.provider_id)}" ${
                      p.provider_id === formState.provider_id ? 'selected' : ''
                    }>${escapeHtml(p.display_name)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="sf-prod">Production Type</label>
            <select id="sf-prod" class="form-select">
              ${state.productionTypes
                .map(
                  (pt) =>
                    `<option value="${escapeHtml(pt.code)}" ${
                      pt.code === formState.production_code ? 'selected' : ''
                    }>${escapeHtml(`${pt.name} (${pt.default_minutes}m)`)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="sf-minutes">Duration (minutes, 15m grid)</label>
            <input id="sf-minutes" type="number" step="15" min="15" max="180" class="form-input" value="${
              formState.minutes
            }" />
          </div>

          <div class="form-field">
            <span class="form-label">Preferred Days</span>
            <div class="day-chip-group">
              ${WEEKDAY_CHIPS.map(
                (d) => `
                <button type="button" class="day-toggle-chip ${
                  formState.preferred_days.includes(d) ? 'active' : ''
                }" data-day="${d}">${d}</button>
              `
              ).join('')}
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="sf-time">Preferred Time of Day</label>
            <select id="sf-time" class="form-select">
              <option value="morning" ${formState.preferred_time === 'morning' ? 'selected' : ''}>Morning (7:00 AM – 12:00 PM)</option>
              <option value="afternoon" ${formState.preferred_time === 'afternoon' ? 'selected' : ''}>Afternoon (12:00 PM – 4:30 PM)</option>
              <option value="any" ${formState.preferred_time === 'any' ? 'selected' : ''}>Any time</option>
            </select>
          </div>

          <div class="form-field">
            <label class="form-label" for="sf-urgency">Urgency</label>
            <select id="sf-urgency" class="form-select">
              <option value="routine" ${formState.urgency === 'routine' ? 'selected' : ''}>Routine (3+ days out preferred)</option>
              <option value="soon" ${formState.urgency === 'soon' ? 'selected' : ''}>Soon (earliest opening)</option>
              <option value="emergency" ${formState.urgency === 'emergency' ? 'selected' : ''}>Emergency (includes Emergency blocks)</option>
            </select>
          </div>

          <button type="button" class="btn btn-primary" id="sf-search-btn" style="width:100%;margin-top:4px;">Find Top 3 Slots</button>
        </section>

        <!-- Top 3 Results -->
        <section class="slotfinder-results-col">
          <div class="slot-cards-stack">
            ${
              slotsList.length === 0
                ? `<div class="card empty-state">
                     <div class="empty-state-title">No matching openings found</div>
                     <div>Try broadening preferred days or adjusting urgency. Active surgeon preference rules prevented unsafe matches.</div>
                   </div>`
                : slotsList
                    .map(
                      (s, idx) => `
                <div class="card slot-result-card ${idx === formState.selectedSlotIndex ? 'selected' : ''}" data-slot-idx="${idx}">
                  <div class="slot-result-main">
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span class="slot-result-time">#${idx + 1} · ${escapeHtml(
                        formatDateHuman(s.date)
                      )} · ${escapeHtml(s.start_12h)} – ${escapeHtml(s.end_12h)}</span>
                        ${
                          s.is_emergency_block
                            ? `<span class="chip chip-warn">Emergency block</span>`
                            : `<span class="chip chip-teal">${escapeHtml(s.block_type)} block</span>`
                        }
                      </div>
                      <div class="slot-result-meta">${escapeHtml(s.provider_name)} · ${escapeHtml(
                        s.room_name
                      )} · ${escapeHtml(s.production_name)} (${s.minutes} min)</div>
                      <div class="slot-result-why">${escapeHtml(s.why)}</div>
                      <div class="rule-chips-row">
                        ${(s.rulesApplied || [])
                          .map((r) => `<span class="chip">${escapeHtml(r)}</span>`)
                          .join('')}
                      </div>
                    </div>
                    <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0;">
                      <span class="chip chip-indigo">Score ${s.score}</span>
                      <button type="button" class="btn btn-primary" data-book-idx="${idx}">Book</button>
                    </div>
                  </div>
                </div>
              `
                    )
                    .join('')
            }
          </div>
        </section>

        <!-- Mini Schedule Highlight -->
        <section class="card slotfinder-mini-col" id="slot-mini-schedule"></section>
      </div>
    `;

    container.querySelector('#enter-inroom-btn').onclick = async () => {
      formState.inRoomMode = true;
      // Default to Blake's consult-room case preset per DEMO_SCRIPT.md step 5
      const preset = IN_ROOM_PRESETS[0];
      formState.production_code = preset.production_code;
      formState.minutes = preset.minutes;
      formState.preferred_days = [...preset.preferred_days];
      formState.preferred_time = preset.preferred_time;
      formState.urgency = preset.urgency;
      await runSearch();
    };

    container.querySelector('#sf-provider').onchange = (e) => {
      formState.provider_id = e.target.value;
    };

    container.querySelector('#sf-prod').onchange = (e) => {
      formState.production_code = e.target.value;
      const pt = state.productionTypes.find((x) => x.code === formState.production_code);
      if (pt) {
        formState.minutes = pt.default_minutes;
        container.querySelector('#sf-minutes').value = pt.default_minutes;
      }
    };

    container.querySelector('#sf-minutes').onchange = (e) => {
      formState.minutes = Number(e.target.value) || 30;
    };

    container.querySelectorAll('[data-day]').forEach((chip) => {
      chip.onclick = () => {
        const day = chip.dataset.day;
        if (formState.preferred_days.includes(day)) {
          formState.preferred_days = formState.preferred_days.filter((d) => d !== day);
        } else {
          formState.preferred_days = [...formState.preferred_days, day];
        }
        chip.classList.toggle('active', formState.preferred_days.includes(day));
      };
    });

    container.querySelector('#sf-time').onchange = (e) => {
      formState.preferred_time = e.target.value;
    };

    container.querySelector('#sf-urgency').onchange = (e) => {
      formState.urgency = e.target.value;
    };

    container.querySelector('#sf-search-btn').onclick = () => runSearch();

    container.querySelectorAll('[data-slot-idx]').forEach((card) => {
      card.onclick = () => {
        formState.selectedSlotIndex = Number(card.dataset.slotIdx);
        container.querySelectorAll('[data-slot-idx]').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        renderMiniSchedule(slotsList[formState.selectedSlotIndex]);
      };
    });

    container.querySelectorAll('[data-book-idx]').forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const slot = slotsList[Number(btn.dataset.bookIdx)];
        if (slot) openBookConfirmModal(slot);
      };
    });

    await renderMiniSchedule(activeSlot);
  }

  await runSearch();
}
