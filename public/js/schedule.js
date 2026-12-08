import {
  apiFetch,
  closeDrawer,
  escapeHtml,
  formatDateHuman,
  formatTime12,
  openDrawer,
  refreshKpiStrip,
  renderKpiStrip,
  showToast,
} from './shell.js';

const GRID_START_MIN = 7 * 60; // 07:00
const GRID_END_MIN = 16 * 60 + 30; // 16:30
const PX_PER_15_MIN = 24;

function minToPx(mins) {
  return ((mins - GRID_START_MIN) / 15) * PX_PER_15_MIN;
}

function durationToPx(mins) {
  return Math.max(22, (mins / 15) * PX_PER_15_MIN - 2);
}

function buildTimeTicksHtml() {
  const ticks = [];
  for (let m = GRID_START_MIN; m < GRID_END_MIN; m += 15) {
    const isHour = m % 60 === 0;
    const isHalf = m % 30 === 0;
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    const label = isHalf ? formatTime12(`${hh}:${mm}`).replace(':00 ', ' ') : '';
    ticks.push(`<div class="time-tick ${isHour ? 'hour-start' : ''}">${escapeHtml(label)}</div>`);
  }
  return ticks.join('');
}

function buildTimeSelectOptions(selected) {
  const opts = [];
  for (let m = GRID_START_MIN; m <= GRID_END_MIN - 15; m += 15) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    const val = `${hh}:${mm}`;
    opts.push(
      `<option value="${val}" ${val === selected ? 'selected' : ''}>${escapeHtml(formatTime12(val))}</option>`
    );
  }
  return opts.join('');
}

export async function renderScheduleScreen(container, state) {
  const view = state.scheduleView || 'day';
  container.innerHTML = `<div class="empty-state">Loading schedule...</div>`;

  const payload = await apiFetch(
    `/api/schedule?practice=${encodeURIComponent(state.practiceId)}&date=${encodeURIComponent(
      state.date
    )}&view=${encodeURIComponent(view)}`
  );

  if (payload.summary_kpis) {
    renderKpiStrip(payload.summary_kpis);
  }

  const headingLabel =
    view === 'week'
      ? `Week of ${formatDateHuman(payload.week_dates[0])} – ${formatDateHuman(payload.week_dates[4])}`
      : `${formatDateHuman(payload.date)} · ${payload.practice.name}`;

  container.innerHTML = `
    <div class="schedule-toolbar">
      <div class="schedule-title-group">
        <h1 class="schedule-heading">${escapeHtml(headingLabel)}</h1>
        <div class="segmented" role="tablist" aria-label="Schedule view toggle">
          <button type="button" class="segmented-btn ${view === 'day' ? 'active' : ''}" data-view="day">Day</button>
          <button type="button" class="segmented-btn ${view === 'week' ? 'active' : ''}" data-view="week">Week</button>
        </div>
      </div>
      <div class="schedule-legend">
        <span class="legend-item"><span class="legend-swatch swatch-surgery"></span>Surgery</span>
        <span class="legend-item"><span class="legend-swatch swatch-consult"></span>Consult</span>
        <span class="legend-item"><span class="legend-swatch swatch-emergency"></span>Emergency</span>
        <span class="legend-item"><span class="legend-swatch swatch-open"></span>Open time</span>
      </div>
    </div>
    <div id="schedule-viewport"></div>
  `;

  container.querySelectorAll('[data-view]').forEach((btn) => {
    btn.onclick = () => {
      state.scheduleView = btn.dataset.view;
      renderScheduleScreen(container, state);
    };
  });

  const viewport = container.querySelector('#schedule-viewport');
  if (view === 'week') {
    renderWeekView(viewport, payload, container, state);
  } else {
    renderDayView(viewport, payload, container, state);
  }
}

function renderDayView(viewport, payload, container, state) {
  const headerCols = payload.columns
    .map((col) => {
      const [provPart, roomPart] = col.label.split(' / ');
      return `
        <div class="op-col-header" title="${escapeHtml(col.label)}">
          <div class="op-col-prov">${escapeHtml(col.label)}</div>
          <div class="op-col-room">${col.appointments.length} booked · ${col.open_intervals.reduce(
        (s, o) => s + o.minutes,
        0
      )}m open</div>
        </div>
      `;
    })
    .join('');

  if (payload.closed) {
    viewport.innerHTML = `
      <div class="schedule-card">
        <div class="day-grid-header">
          <div class="time-col-header">Time</div>
          ${headerCols}
        </div>
        <div class="closed-day-panel">
          <span class="closed-day-badge">${escapeHtml(payload.closed_reason || 'Closed')}</span>
          <div class="empty-state-title">${escapeHtml(payload.practice.name)} is closed on ${escapeHtml(
      formatDateHuman(payload.date)
    )}.</div>
          <div>All operatories are closed for the holiday. Use the date navigator above to view Friday Nov 27 or earlier days.</div>
        </div>
      </div>
    `;
    return;
  }

  const tracksHtml = payload.columns
    .map((col) => {
      const tplHtml = col.templates
        .map((tpl) => {
          const top = minToPx(tpl.start_min);
          const height = ((tpl.end_min - tpl.start_min) / 15) * PX_PER_15_MIN;
          return `<div class="tpl-block tpl-${escapeHtml(tpl.block_type)}" style="top:${top}px;height:${height}px;"></div>`;
        })
        .join('');

      const openHtml = col.open_intervals
        .map((oi) => {
          const top = minToPx(oi.start_min) + 1;
          const height = Math.max(18, ((oi.end_min - oi.start_min) / 15) * PX_PER_15_MIN - 2);
          const label = oi.minutes >= 30 ? `Open ${oi.minutes}m` : '';
          return `<div class="open-hatch" style="top:${top}px;height:${height}px;">${escapeHtml(label)}</div>`;
        })
        .join('');

      const apptsHtml = col.appointments
        .map((appt) => {
          const top = minToPx(appt.start_min) + 1;
          const height = durationToPx(appt.minutes);
          const flashClass = state.lastFlashedAppointmentId === appt.appointment_id ? 'flash-once' : '';
          const sedBadge =
            appt.sedation === 'iv'
              ? `<span class="appt-sedation" title="IV Sedation">IV</span>`
              : appt.sedation === 'local'
              ? `<span class="appt-sedation" style="background:#f1f5f9;color:#475569;" title="Local Anesthesia">Loc</span>`
              : '';
          return `
            <div class="appt-card block-${escapeHtml(appt.block_type)} source-${escapeHtml(
            appt.source || ''
          )} ${flashClass}"
                 style="top:${top}px;height:${height}px;"
                 data-appt-id="${escapeHtml(appt.appointment_id)}"
                 title="${escapeHtml(
                   `${appt.patient_name} — ${appt.production_name} (${appt.minutes} min, ${formatTime12(appt.start)})`
                 )}">
              <div class="appt-top-line">
                <span class="appt-patient">${escapeHtml(appt.patient_name)}</span>
                ${sedBadge}
              </div>
              ${
                height >= 36
                  ? `<div class="appt-sub">${escapeHtml(appt.production_name)} · ${appt.minutes}m</div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');

      return `<div class="op-track" data-col-id="${escapeHtml(col.column_id)}">${tplHtml}${openHtml}${apptsHtml}</div>`;
    })
    .join('');

  viewport.innerHTML = `
    <div class="schedule-card">
      <div class="day-grid-header">
        <div class="time-col-header">Time</div>
        ${headerCols}
      </div>
      <div class="day-grid-scroll">
        <div class="day-grid-body">
          <div class="time-gutter">${buildTimeTicksHtml()}</div>
          ${tracksHtml}
        </div>
      </div>
    </div>
  `;

  // Clear flash marker after render so it only flashes once
  if (state.lastFlashedAppointmentId) {
    setTimeout(() => {
      state.lastFlashedAppointmentId = null;
    }, 1700);
  }

  const allApptsById = {};
  for (const col of payload.columns) {
    for (const appt of col.appointments) {
      allApptsById[appt.appointment_id] = appt;
    }
  }

  viewport.querySelectorAll('[data-appt-id]').forEach((card) => {
    card.onclick = () => {
      const appt = allApptsById[card.dataset.apptId];
      if (appt) {
        openAppointmentEditDrawer(appt, payload.practice.practice_id, container, state);
      }
    };
  });
}

function renderWeekView(viewport, payload, container, state) {
  const colsHtml = payload.days
    .map((day) => {
      if (day.closed) {
        return `
          <div class="week-day-col">
            <div class="week-day-header" data-jump-date="${escapeHtml(day.date)}">
              <span class="week-day-title">${escapeHtml(formatDateHuman(day.date))}</span>
              <span class="chip chip-warn">Closed</span>
            </div>
            <div class="week-day-body" style="justify-content:center;align-items:center;text-align:center;">
              <span class="closed-day-badge">${escapeHtml(day.closed_reason || 'Closed')}</span>
              <div style="color:var(--ink-muted);font-size:14px;">Holiday closure — zero rooms scheduled.</div>
            </div>
          </div>
        `;
      }

      const appts = day.columns
        .flatMap((c) => c.appointments.map((a) => ({ ...a, room_name: c.room_name, provider_name: c.provider_name })))
        .sort((a, b) => a.start_min - b.start_min);

      const openMins = day.columns.reduce(
        (sum, c) => sum + c.open_intervals.filter((o) => o.block_type !== 'emergency').reduce((s, o) => s + o.minutes, 0),
        0
      );

      const listHtml = appts
        .slice(0, 14)
        .map(
          (a) => `
          <div class="week-appt-item" data-jump-date="${escapeHtml(day.date)}" title="Click to open day grid">
            <div style="display:flex;justify-content:space-between;font-weight:700;">
              <span>${escapeHtml(formatTime12(a.start))}</span>
              <span style="color:var(--ink-muted);font-weight:500;">${escapeHtml(a.room_name)}</span>
            </div>
            <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(
              a.patient_name
            )} · ${escapeHtml(a.production_name)}</div>
          </div>
        `
        )
        .join('');

      const moreNote =
        appts.length > 14
          ? `<div style="font-size:14px;color:var(--ink-muted);text-align:center;">+${
              appts.length - 14
            } more appointments</div>`
          : '';

      return `
        <div class="week-day-col">
          <div class="week-day-header" data-jump-date="${escapeHtml(day.date)}">
            <span class="week-day-title">${escapeHtml(formatDateHuman(day.date))}</span>
            <span class="chip chip-teal">${appts.length} appts</span>
          </div>
          <div class="week-day-body">
            <div class="week-prov-card">
              <div style="font-size:14px;font-weight:600;">Open template time: ${(openMins / 60).toFixed(1)} hrs</div>
            </div>
            ${listHtml}
            ${moreNote}
          </div>
        </div>
      `;
    })
    .join('');

  viewport.innerHTML = `<div class="week-grid">${colsHtml}</div>`;

  viewport.querySelectorAll('[data-jump-date]').forEach((el) => {
    el.onclick = () => {
      state.date = el.dataset.jumpDate;
      const picker = document.getElementById('date-picker');
      if (picker) picker.value = state.date;
      state.scheduleView = 'day';
      renderScheduleScreen(container, state);
    };
  });
}

function openAppointmentEditDrawer(appt, practiceId, container, state) {
  const practiceOps = state.operatories.filter((o) => o.practice_id === practiceId);
  const roomOpts = practiceOps
    .map(
      (o) =>
        `<option value="${escapeHtml(o.operatory_id)}" ${
          o.operatory_id === appt.operatory_id ? 'selected' : ''
        }>${escapeHtml(o.room_name)}</option>`
    )
    .join('');

  openDrawer(`
    <div class="drawer-header">
      <h2 class="drawer-title">Quick Edit Appointment</h2>
      <button type="button" class="btn-icon" id="drawer-close-btn" aria-label="Close">&times;</button>
    </div>
    <div class="drawer-body">
      <div class="card" style="padding:12px;background:var(--bg);">
        <div style="font-size:16px;font-weight:700;">${escapeHtml(appt.patient_name)}</div>
        <div style="font-size:14px;color:var(--ink-muted);margin-top:2px;">
          ${escapeHtml(appt.production_name)} (${appt.minutes} min) · ${escapeHtml(
    appt.sedation === 'iv' ? 'IV Sedation' : appt.sedation === 'local' ? 'Local Anesthesia' : 'Consult'
  )}
        </div>
        <div style="font-size:14px;color:var(--ink-muted);margin-top:2px;">
          Phone: ${escapeHtml(appt.patient_phone || '555-0100')}
        </div>
      </div>

      <div class="form-field">
        <label class="form-label" for="edit-appt-time">Start Time</label>
        <select id="edit-appt-time" class="form-select">${buildTimeSelectOptions(appt.start)}</select>
      </div>

      <div class="form-field">
        <label class="form-label" for="edit-appt-room">Operatory</label>
        <select id="edit-appt-room" class="form-select">${roomOpts}</select>
      </div>

      <div class="form-field">
        <label class="form-label" for="edit-appt-status">Status</label>
        <select id="edit-appt-status" class="form-select">
          <option value="booked" ${appt.status === 'booked' ? 'selected' : ''}>Booked</option>
          <option value="confirmed" ${appt.status === 'confirmed' ? 'selected' : ''}>Confirmed</option>
          <option value="checked_in" ${appt.status === 'checked_in' ? 'selected' : ''}>Checked In</option>
        </select>
      </div>

      <div id="edit-appt-error" style="color:var(--bad);font-size:14px;" hidden></div>
    </div>
    <div class="drawer-footer">
      <button type="button" class="btn btn-danger" id="cancel-appt-btn">Cancel Appointment</button>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-secondary" id="drawer-cancel-btn">Close</button>
        <button type="button" class="btn btn-primary" id="save-appt-btn">Save Changes</button>
      </div>
    </div>
  `);

  document.getElementById('drawer-close-btn').onclick = closeDrawer;
  document.getElementById('drawer-cancel-btn').onclick = closeDrawer;

  document.getElementById('save-appt-btn').onclick = async () => {
    const errEl = document.getElementById('edit-appt-error');
    errEl.hidden = true;
    try {
      const start = document.getElementById('edit-appt-time').value;
      const operatory_id = document.getElementById('edit-appt-room').value;
      const status = document.getElementById('edit-appt-status').value;

      await apiFetch(`/api/appointments/${encodeURIComponent(appt.appointment_id)}`, {
        method: 'PATCH',
        body: { start, operatory_id, status },
      });

      state.lastFlashedAppointmentId = appt.appointment_id;
      closeDrawer();
      showToast(`Saved changes for ${appt.patient_name}.`);
      await renderScheduleScreen(container, state);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  };

  document.getElementById('cancel-appt-btn').onclick = async () => {
    const errEl = document.getElementById('edit-appt-error');
    errEl.hidden = true;
    try {
      // Uses POST /api/appointments/:id/cancel when available (Phase 3+), else PATCH status=cancelled
      let cancelRes = null;
      try {
        cancelRes = await apiFetch(`/api/appointments/${encodeURIComponent(appt.appointment_id)}/cancel`, {
          method: 'POST',
          body: { reason: 'Coordinator cancelled from schedule' },
        });
      } catch (e) {
        if (e.status === 404) {
          await apiFetch(`/api/appointments/${encodeURIComponent(appt.appointment_id)}`, {
            method: 'PATCH',
            body: { status: 'cancelled' },
          });
        } else {
          throw e;
        }
      }

      closeDrawer();
      if (cancelRes && cancelRes.open_slot) {
        state.selectedSlotId = cancelRes.open_slot.slot_id;
        showToast(
          `Cancelled ${appt.patient_name}. Open slot added to the Hub cancellation queue.`
        );
        if (typeof state.refreshOpenSlotBadge === 'function') {
          await state.refreshOpenSlotBadge();
        }
      } else {
        showToast(`Cancelled appointment for ${appt.patient_name}.`);
      }
      await refreshKpiStrip(state);
      await renderScheduleScreen(container, state);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  };
}
