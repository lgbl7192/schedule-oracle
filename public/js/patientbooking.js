import { apiFetch, escapeHtml, formatDateHuman, refreshKpiStrip, showToast } from './shell.js';

const PATIENT_PLAN_ITEMS = [
  { code: 'EXT_IMP', label: 'Tooth Extraction with Immediate Implant (30 min)' },
  { code: 'IMP', label: 'Dental Implant Placement (60 min)' },
  { code: 'TM_IV', label: 'Wisdom Teeth Removal with IV Sedation (60 min)' },
  { code: 'CON', label: 'Oral Surgery Consultation (30 min)' },
];

export async function renderPatientBookingScreen(container, state) {
  let selectedCode = 'IMP';
  let selectedDays = ['Tue', 'Thu'];
  let slots = [];
  let bookedConfirmation = null;

  async function loadOptions() {
    const res = await apiFetch('/api/slots/suggest', {
      method: 'POST',
      body: {
        provider_id: state.providerId || 'PROV_PILOT',
        production_code: selectedCode,
        preferred_days: selectedDays,
        preferred_time: 'morning',
        urgency: 'routine',
      },
    });
    slots = res.slots || [];
    render();
  }

  function render() {
    if (bookedConfirmation) {
      container.innerHTML = `
        <div class="card" style="max-width:560px;margin:24px auto;padding:24px;text-align:center;">
          <span class="chip chip-good">Confirmed</span>
          <h1 style="font-size:20px;margin:10px 0 6px;">Your Appointment is Scheduled</h1>
          <div style="font-size:15px;color:var(--ink-muted);">
            ${escapeHtml(formatDateHuman(bookedConfirmation.date))} at ${escapeHtml(
        bookedConfirmation.start_12h
      )} with ${escapeHtml(bookedConfirmation.provider_name)}
          </div>
          <button type="button" class="btn btn-primary" id="pb-again-btn" style="margin-top:16px;">Book Another</button>
        </div>
      `;
      container.querySelector('#pb-again-btn').onclick = () => {
        bookedConfirmation = null;
        loadOptions();
      };
      return;
    }

    container.innerHTML = `
      <div class="card" style="max-width:640px;margin:12px auto;padding:20px;">
        <span class="chip chip-teal">Patient Self-Scheduling Portal</span>
        <h1 style="font-size:20px;margin:8px 0 4px;">Book Your Approved Treatment</h1>
        <div style="font-size:14px;color:var(--ink-muted);margin-bottom:14px;">
          Select the procedure from your treatment plan and choose one of three surgeon-approved openings.
        </div>

        <div class="form-field" style="margin-bottom:12px;">
          <label class="form-label" for="pb-proc">Your Treatment Plan Procedure</label>
          <select id="pb-proc" class="form-select">
            ${PATIENT_PLAN_ITEMS.map(
              (it) =>
                `<option value="${it.code}" ${
                  it.code === selectedCode ? 'selected' : ''
                }>${escapeHtml(it.label)}</option>`
            ).join('')}
          </select>
        </div>

        <div class="form-field" style="margin-bottom:14px;">
          <span class="form-label">Preferred Days</span>
          <div class="day-chip-group">
            ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
              .map(
                (d) =>
                  `<button type="button" class="day-toggle-chip ${
                    selectedDays.includes(d) ? 'active' : ''
                  }" data-pb-day="${d}">${d}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="slot-cards-stack">
          ${slots
            .map(
              (s, i) => `
            <div class="slot-result-card">
              <div class="slot-result-main">
                <div>
                  <div class="slot-result-time">${escapeHtml(formatDateHuman(s.date))} at ${escapeHtml(
                s.start_12h
              )}</div>
                  <div class="slot-result-meta">${escapeHtml(s.provider_name)} · ${
                s.minutes
              } minutes</div>
                </div>
                <button type="button" class="btn btn-primary" data-pb-book="${i}">Select Time</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;

    container.querySelector('#pb-proc').onchange = (e) => {
      selectedCode = e.target.value;
      loadOptions();
    };

    container.querySelectorAll('[data-pb-day]').forEach((btn) => {
      btn.onclick = () => {
        const d = btn.dataset.pbDay;
        selectedDays = selectedDays.includes(d)
          ? selectedDays.filter((x) => x !== d)
          : [...selectedDays, d];
        loadOptions();
      };
    });

    container.querySelectorAll('[data-pb-book]').forEach((btn) => {
      btn.onclick = async () => {
        const chosen = slots[Number(btn.dataset.pbBook)];
        if (!chosen) return;
        await apiFetch('/api/slots/book', {
          method: 'POST',
          body: {
            patient_id: 'PAT_024',
            provider_id: chosen.provider_id,
            operatory_id: chosen.operatory_id,
            date: chosen.date,
            start: chosen.start,
            minutes: chosen.minutes,
            production_code: chosen.production_code,
            source: 'patient_portal',
          },
        });
        bookedConfirmation = chosen;
        await refreshKpiStrip(state);
        showToast('Patient self-service booking confirmed!');
        render();
      };
    });
  }

  await loadOptions();
}
