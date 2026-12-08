const config = require('./config');
const excel = require('./excel');

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
}

function toHHMM(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function format12h(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${period}`;
}

function addDays(isoDate, delta) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function weekdayShort(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()];
}

function getMonday(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(isoDate, diff);
}

function getWeekDates(isoDate) {
  const mon = getMonday(isoDate);
  return [0, 1, 2, 3, 4].map((offset) => addDays(mon, offset));
}

function isClosedDate(practiceRow, isoDate) {
  const wd = weekdayShort(isoDate);
  if (wd === 'Sat' || wd === 'Sun') return { closed: true, reason: 'Weekend' };
  const closedList = String(practiceRow?.closed_dates || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (closedList.includes(isoDate)) {
    return {
      closed: true,
      reason: isoDate === '2026-11-26' ? 'Closed (Thanksgiving)' : 'Closed (Holiday)',
    };
  }
  return { closed: false, reason: '' };
}

function getNextBusinessDays(practiceRow, fromDate, count = 10, includeFromDate = true) {
  const result = [];
  let cursor = includeFromDate ? fromDate : addDays(fromDate, 1);
  let safety = 0;
  while (result.length < count && safety < 60) {
    if (!isClosedDate(practiceRow, cursor).closed) {
      result.push(cursor);
    }
    cursor = addDays(cursor, 1);
    safety += 1;
  }
  return result;
}

function businessDaysBetween(practiceRow, startDate, targetDate) {
  if (targetDate <= startDate) return 0;
  let count = 0;
  let cursor = addDays(startDate, 1);
  let safety = 0;
  while (cursor <= targetDate && safety < 90) {
    if (!isClosedDate(practiceRow, cursor).closed) {
      count += 1;
    }
    cursor = addDays(cursor, 1);
    safety += 1;
  }
  return count;
}

function subtractIntervals(baseStart, baseEnd, busyIntervals) {
  let free = [[baseStart, baseEnd]];
  for (const [bStart, bEnd] of busyIntervals) {
    const next = [];
    for (const [fStart, fEnd] of free) {
      if (bEnd <= fStart || bStart >= fEnd) {
        next.push([fStart, fEnd]);
      } else {
        if (bStart > fStart) next.push([fStart, bStart]);
        if (bEnd < fEnd) next.push([bEnd, fEnd]);
      }
    }
    free = next;
  }
  return free.filter(([s, e]) => e - s >= config.gridMinutes);
}

function buildDayGrid(practiceId, isoDate) {
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === practiceId) || practices[0];
  const providers = excel.rows('provider').filter((p) => p.practice_id === practice.practice_id);
  const operatories = excel.rows('operatory').filter((o) => o.practice_id === practice.practice_id);
  const prodTypes = Object.fromEntries(excel.rows('production_type').map((pt) => [pt.code, pt]));
  const patients = Object.fromEntries(excel.rows('patient').map((pt) => [pt.patient_id, pt]));
  const allTemplates = excel.rows('schedule_template').filter((t) => t.practice_id === practice.practice_id);
  const dayAppts = excel
    .rows('appointment')
    .filter((a) => a.date === isoDate && a.status !== 'cancelled');

  const closedInfo = isClosedDate(practice, isoDate);
  const wd = weekdayShort(isoDate);

  // 2 providers x 3 operatories = 6 columns labeled "Dr. X / Room N"
  const columns = [];
  for (const prov of providers) {
    for (const op of operatories) {
      const colId = `${prov.provider_id}__${op.operatory_id}`;
      const templates = closedInfo.closed
        ? []
        : allTemplates
            .filter(
              (t) =>
                t.provider_id === prov.provider_id &&
                t.operatory_id === op.operatory_id &&
                t.weekday === wd
            )
            .map((t) => ({
              ...t,
              start_min: toMinutes(t.start),
              end_min: toMinutes(t.end),
            }));

      // Appointments specifically assigned to (prov, op) on this date
      const colAppts = closedInfo.closed
        ? []
        : dayAppts
            .filter((a) => a.provider_id === prov.provider_id && a.operatory_id === op.operatory_id)
            .map((a) => {
              const pat = patients[a.patient_id] || {};
              const prod = prodTypes[a.production_code] || {};
              return {
                ...a,
                patient_name: `${pat.first_name || 'Patient'} ${pat.last_name || ''}`.trim(),
                patient_phone: pat.phone || '',
                production_name: prod.name || a.production_code,
                category: prod.category || '',
                block_type: prod.block_type || 'surgery',
                sedation: prod.sedation || 'none',
                complex: Boolean(prod.complex),
                value_usd: Number(prod.value_usd || 0),
                start_min: toMinutes(a.start),
                end_min: toMinutes(a.start) + Number(a.minutes || 30),
              };
            })
            .sort((a, b) => a.start_min - b.start_min);

      // Each column represents (provider_id, operatory_id): Dr. X's Room N
      const roomBusy = colAppts.map((a) => [a.start_min, a.end_min]);

      const openIntervals = [];
      for (const tpl of templates) {
        const freeSlices = subtractIntervals(tpl.start_min, tpl.end_min, roomBusy);
        for (const [s, e] of freeSlices) {
          openIntervals.push({
            start: toHHMM(s),
            end: toHHMM(e),
            start_min: s,
            end_min: e,
            minutes: e - s,
            block_type: tpl.block_type,
          });
        }
      }

      columns.push({
        column_id: colId,
        label: `${prov.display_name} / ${op.room_name}`,
        short_label: `${prov.display_name} · ${op.room_name.replace('Room ', 'Rm ')}`,
        provider_id: prov.provider_id,
        provider_name: prov.display_name,
        operatory_id: op.operatory_id,
        room_name: op.room_name,
        templates,
        appointments: colAppts,
        open_intervals: openIntervals,
      });
    }
  }

  return {
    practice,
    date: isoDate,
    weekday: wd,
    closed: closedInfo.closed,
    closed_reason: closedInfo.reason,
    open_time: practice.open_time || '07:00',
    close_time: practice.close_time || '16:30',
    grid_minutes: config.gridMinutes,
    columns,
  };
}

function getSchedulePayload({ practiceId, date, view = 'day' }) {
  const meta = excel.getMetaMap();
  const targetDate = date || meta.demo_today || config.demoToday;
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === practiceId) || practices[0];

  if (view === 'week') {
    const weekDates = getWeekDates(targetDate);
    const days = weekDates.map((dt) => buildDayGrid(practice.practice_id, dt));
    return {
      view: 'week',
      practice,
      anchor_date: targetDate,
      week_dates: weekDates,
      days,
      summary_kpis: computeScheduleKpis(practice.practice_id),
    };
  }

  const dayGrid = buildDayGrid(practice.practice_id, targetDate);
  return {
    view: 'day',
    ...dayGrid,
    summary_kpis: computeScheduleKpis(practice.practice_id),
  };
}

function computeScheduleKpis(practiceId) {
  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === practiceId) || practices[0];
  const next10 = getNextBusinessDays(practice, demoToday, 10, true);

  let templateMinutes = 0;
  let bookedMinutes = 0;
  for (const dt of next10) {
    const day = buildDayGrid(practice.practice_id, dt);
    for (const col of day.columns) {
      for (const tpl of col.templates) {
        if (tpl.block_type === 'emergency') continue;
        templateMinutes += tpl.end_min - tpl.start_min;
      }
      for (const appt of col.appointments) {
        if (appt.block_type === 'emergency') continue;
        bookedMinutes += Number(appt.minutes || 0);
      }
    }
  }

  // Open hours this week (Mon..Fri of demoToday's week, open days)
  const thisWeekDates = getWeekDates(demoToday);
  let weekOpenMinutes = 0;
  for (const dt of thisWeekDates) {
    const day = buildDayGrid(practice.practice_id, dt);
    if (day.closed) continue;
    for (const col of day.columns) {
      for (const oi of col.open_intervals) {
        if (oi.block_type === 'emergency') continue;
        weekOpenMinutes += oi.minutes;
      }
    }
  }

  const fillRate = templateMinutes > 0 ? Math.min(1, bookedMinutes / templateMinutes) : 0;

  // Month-to-date from kpi_history (Nov 2026 rows) + session backfills for this practice
  const kpiRows = excel.rows('kpi_history').filter((r) => String(r.date).startsWith('2026-11'));
  // Scale slightly for second practice so Omaha shows realistic distinct numbers
  const practiceScale = practice.practice_id === 'PRAC_OMAHA' ? 0.82 : 1.0;
  const baseSlots = Math.round(
    kpiRows.reduce((sum, r) => sum + Number(r.slots_recovered || 0), 0) * practiceScale
  );
  const baseProd = Math.round(
    kpiRows.reduce((sum, r) => sum + Number(r.production_recovered || 0), 0) * practiceScale
  );

  const prodByCode = Object.fromEntries(excel.rows('production_type').map((p) => [p.code, p]));
  const providerIds = new Set(
    excel
      .rows('provider')
      .filter((p) => p.practice_id === practice.practice_id)
      .map((p) => p.provider_id)
  );
  const sessionBackfills = excel
    .rows('appointment')
    .filter(
      (a) =>
        a.source === 'backfill' &&
        a.status !== 'cancelled' &&
        providerIds.has(a.provider_id)
    );
  const sessionSlots = sessionBackfills.length;
  const sessionProd = sessionBackfills.reduce(
    (sum, a) => sum + Number(prodByCode[a.production_code]?.value_usd || 0),
    0
  );

  return {
    fill_rate: Number((fillRate * 100).toFixed(1)),
    booked_minutes_10d: bookedMinutes,
    template_minutes_10d: templateMinutes,
    open_hours_week: Number((weekOpenMinutes / 60).toFixed(1)),
    slots_recovered: baseSlots + sessionSlots,
    production_recovered: baseProd + sessionProd,
    session_slots_recovered: sessionSlots,
    session_production_recovered: sessionProd,
  };
}

async function updateAppointment(appointmentId, patch) {
  const existing = excel.findOne('appointment', (a) => a.appointment_id === appointmentId);
  if (!existing) {
    const err = new Error(`Appointment not found: ${appointmentId}`);
    err.statusCode = 404;
    throw err;
  }

  const nextDate = patch.date || existing.date;
  const nextStart = patch.start || existing.start;
  const nextOp = patch.operatory_id || existing.operatory_id;
  const nextProv = patch.provider_id || existing.provider_id;
  const nextMins = patch.minutes !== undefined ? Number(patch.minutes) : Number(existing.minutes);
  const nextStatus = patch.status || existing.status;

  if (nextStatus !== 'cancelled') {
    const sMin = toMinutes(nextStart);
    const eMin = sMin + nextMins;
    const conflict = excel.findOne(
      'appointment',
      (a) =>
        a.appointment_id !== appointmentId &&
        a.status !== 'cancelled' &&
        a.date === nextDate &&
        a.provider_id === nextProv &&
        a.operatory_id === nextOp &&
        sMin < toMinutes(a.start) + Number(a.minutes) &&
        eMin > toMinutes(a.start)
    );
    if (conflict) {
      const err = new Error(`Room conflict with existing appointment at ${conflict.start} in ${nextOp}.`);
      err.statusCode = 409;
      throw err;
    }
  }

  const updated = await excel.update(
    'appointment',
    (a) => a.appointment_id === appointmentId,
    {
      date: nextDate,
      start: nextStart,
      operatory_id: nextOp,
      provider_id: nextProv,
      minutes: nextMins,
      status: nextStatus,
    }
  );

  await excel.insert('audit_log', {
    at: new Date().toISOString(),
    actor: 'coordinator',
    action: 'appointment_updated',
    detail: `Updated ${appointmentId}: date=${nextDate} start=${nextStart} room=${nextOp} status=${nextStatus}`,
  });

  return updated[0];
}

module.exports = {
  toMinutes,
  toHHMM,
  format12h,
  addDays,
  weekdayShort,
  getMonday,
  getWeekDates,
  isClosedDate,
  getNextBusinessDays,
  businessDaysBetween,
  subtractIntervals,
  buildDayGrid,
  getSchedulePayload,
  computeScheduleKpis,
  updateAppointment,
};
