const config = require('./config');
const excel = require('./excel');
const {
  toMinutes,
  toHHMM,
  format12h,
  weekdayShort,
  businessDaysBetween,
} = require('./schedule');
const { getActivePreferences, evaluatePreferenceRules } = require('./slots');

function daysBetweenCalendar(earlierIso, laterIso) {
  const t1 = Date.parse(`${earlierIso}T00:00:00Z`);
  const t2 = Date.parse(`${laterIso}T00:00:00Z`);
  return Math.max(0, Math.round((t2 - t1) / 86400000));
}

function formatShortDate(isoDate) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

async function cancelAppointmentAndCreateOpenSlot(appointmentId, reason = 'patient request') {
  const appt = excel.findOne('appointment', (a) => a.appointment_id === appointmentId);
  if (!appt) {
    const err = new Error(`Appointment not found: ${appointmentId}`);
    err.statusCode = 404;
    throw err;
  }

  if (appt.status === 'cancelled') {
    const existingSlot = excel.findOne('open_slot', (s) => s.origin_appointment_id === appointmentId);
    return { appointment: appt, open_slot: existingSlot };
  }

  const updated = await excel.update(
    'appointment',
    (a) => a.appointment_id === appointmentId,
    { status: 'cancelled' }
  );

  const prod = excel.findOne('production_type', (p) => p.code === appt.production_code);
  const blockType = prod?.block_type || 'surgery';
  const existingSlots = excel.rows('open_slot');
  const slotId = `SLOT_${String(existingSlots.length + 1).padStart(4, '0')}`;

  const openSlot = await excel.insert('open_slot', {
    slot_id: slotId,
    provider_id: appt.provider_id,
    operatory_id: appt.operatory_id,
    date: appt.date,
    start: appt.start,
    minutes: Number(appt.minutes || 60),
    block_type: blockType,
    source: 'cancelled',
    origin_appointment_id: appointmentId,
    status: 'Open',
  });

  const pat = excel.findOne('patient', (p) => p.patient_id === appt.patient_id);
  const patName = pat ? `${pat.first_name} ${pat.last_name}` : appt.patient_id;

  await excel.insert('audit_log', {
    at: new Date().toISOString(),
    actor: 'scheduling_agent',
    action: 'appointment_cancelled',
    detail: `Cancelled ${appointmentId} (${patName}, ${appt.date} ${appt.start}) — reason: ${reason}. Created ${slotId}.`,
  });

  return {
    appointment: updated[0],
    open_slot: enrichOpenSlot(openSlot),
  };
}

async function openChainSlot(appointmentId, parentSlotId = '') {
  const appt = excel.findOne('appointment', (a) => a.appointment_id === appointmentId);
  if (!appt) return null;

  await excel.update(
    'appointment',
    (a) => a.appointment_id === appointmentId,
    { status: 'cancelled' }
  );

  const prod = excel.findOne('production_type', (p) => p.code === appt.production_code);
  const existingSlots = excel.rows('open_slot');
  const slotId = `SLOT_${String(existingSlots.length + 1).padStart(4, '0')}`;

  const chainSlot = await excel.insert('open_slot', {
    slot_id: slotId,
    provider_id: appt.provider_id,
    operatory_id: appt.operatory_id,
    date: appt.date,
    start: appt.start,
    minutes: Number(appt.minutes || 60),
    block_type: prod?.block_type || 'surgery',
    source: 'chain',
    origin_appointment_id: parentSlotId ? `${appointmentId}|from:${parentSlotId}` : appointmentId,
    status: 'Open',
  });

  await excel.insert('audit_log', {
    at: new Date().toISOString(),
    actor: 'scheduling_agent',
    action: 'chain_slot_opened',
    detail: `Move-up freed ${appointmentId} (${appt.date} ${appt.start}, ${appt.minutes}m) -> queued ${slotId} (source: chain).`,
  });

  return enrichOpenSlot(chainSlot);
}

function enrichOpenSlot(slot) {
  if (!slot) return null;
  const prov = excel.findOne('provider', (p) => p.provider_id === slot.provider_id);
  const op = excel.findOne('operatory', (o) => o.operatory_id === slot.operatory_id);
  const prac = prov ? excel.findOne('practice', (pr) => pr.practice_id === prov.practice_id) : null;
  const endMin = toMinutes(slot.start) + Number(slot.minutes || 60);
  return {
    ...slot,
    practice_id: prov?.practice_id || 'PRAC_LINCOLN',
    practice_name: prac?.name || '',
    provider_name: prov?.display_name || slot.provider_id,
    room_name: op?.room_name || slot.operatory_id,
    weekday: weekdayShort(slot.date),
    date_human: formatShortDate(slot.date),
    start_12h: format12h(slot.start),
    end: toHHMM(endMin),
    end_12h: format12h(toHHMM(endMin)),
  };
}

function listOpenSlots(practiceId) {
  const slots = excel.rows('open_slot').map(enrichOpenSlot);
  const filtered = practiceId ? slots.filter((s) => s.practice_id === practiceId) : slots;
  // Newest first (reverse insertion order)
  return filtered.reverse();
}

function getBackfillForSlot(slotId, requestedTierOrder) {
  const rawSlot = excel.findOne('open_slot', (s) => s.slot_id === slotId);
  if (!rawSlot) {
    const err = new Error(`Open slot not found: ${slotId}`);
    err.statusCode = 404;
    throw err;
  }

  const slot = enrichOpenSlot(rawSlot);
  const tierOrder =
    requestedTierOrder === 'B_FIRST'
      ? 'B_FIRST'
      : requestedTierOrder === 'A_FIRST'
      ? 'A_FIRST'
      : config.tierOrder;

  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;
  const practice = excel.findOne('practice', (p) => p.practice_id === slot.practice_id);

  const patientsById = Object.fromEntries(excel.rows('patient').map((p) => [p.patient_id, p]));
  const prodsAll = excel.rows('production_type');
  const prodsByCode = Object.fromEntries(prodsAll.map((p) => [p.code, p]));
  const maxValueUsd = Math.max(1, ...prodsAll.map((p) => Number(p.value_usd || 0)));

  const scoresByPatient = Object.fromEntries(
    excel.rows('voicestack_score').map((v) => [v.patient_id, v])
  );
  const contactsByPatient = Object.fromEntries(
    excel.rows('outreach_contact').map((c) => [c.patient_id, c])
  );

  const allAppts = excel.rows('appointment');
  const futureBookedAppts = allAppts.filter(
    (a) => a.status !== 'cancelled' && a.date >= demoToday
  );

  const activeRules = getActivePreferences(slot.provider_id, slot.weekday);
  const dayAppointments = allAppts
    .filter((a) => a.date === slot.date && a.status !== 'cancelled')
    .map((a) => {
      const pr = prodsByCode[a.production_code] || {};
      const sMin = toMinutes(a.start);
      return {
        ...a,
        category: pr.category || '',
        block_type: pr.block_type || 'surgery',
        sedation: pr.sedation || 'none',
        start_min: sMin,
        end_min: sMin + Number(a.minutes || 30),
      };
    });

  // Short-notice business day distance for this slot
  const bizDaysNotice = businessDaysBetween(practice, demoToday, slot.date);
  const shortNoticeRule = activeRules.find((r) => r.rule_type === 'short_notice_exclude');
  const shortNoticeLimit = shortNoticeRule
    ? Number(shortNoticeRule.params?.business_days ?? config.shortNoticeBusinessDays)
    : config.shortNoticeBusinessDays;

  const rawPool = [];

  // 1. Tier A: treatment_procedure with status === 'accepted' for this provider and NO future appointment for that procedure
  const tps = excel
    .rows('treatment_procedure')
    .filter((tp) => tp.provider_id === slot.provider_id && tp.status === 'accepted');

  for (const tp of tps) {
    const hasFutureBooking = futureBookedAppts.some(
      (a) => a.patient_id === tp.patient_id && a.production_code === tp.production_code
    );
    if (hasFutureBooking) continue;

    rawPool.push({
      tier: 'A',
      tier_label: 'Tier A · Unscheduled',
      patient_id: tp.patient_id,
      production_code: tp.production_code,
      accepted_date: tp.accepted_date,
      ball_in_court: tp.ball_in_court,
      ball_note: tp.ball_note,
      origin_appointment: null,
    });
  }

  // 2. Tier B: future booked appointments with same provider strictly AFTER slot.date
  // Only sample story/representative move-up candidates or distinct patients so list is clean & focused
  const futureLaterAppts = futureBookedAppts.filter(
    (a) =>
      a.provider_id === slot.provider_id &&
      a.date > slot.date &&
      // Prioritize patients who requested sooner or accepted surgical cases (avoid flooding with 40 generic filler consults)
      (a.appointment_id === 'APT_SAMUEL' ||
        prodsByCode[a.production_code]?.block_type === slot.block_type)
  );

  const seenTierBPatients = new Set(rawPool.map((x) => x.patient_id));
  for (const appt of futureLaterAppts) {
    if (seenTierBPatients.has(appt.patient_id)) continue;
    const pat = patientsById[appt.patient_id];
    if (!pat) continue;
    // Include Samuel Ortiz and up to 4 additional realistic move-up surgical candidates
    const tierBCount = rawPool.filter((x) => x.tier === 'B').length;
    if (appt.appointment_id !== 'APT_SAMUEL' && tierBCount >= 4) continue;

    seenTierBPatients.add(appt.patient_id);
    rawPool.push({
      tier: 'B',
      tier_label: 'Tier B · Move-up',
      patient_id: appt.patient_id,
      production_code: appt.production_code,
      accepted_date: '',
      ball_in_court: 'practice',
      ball_note: '',
      origin_appointment: appt,
    });
  }

  const candidates = [];
  const excluded = [];

  const slotStartMin = toMinutes(slot.start);
  const slotMinutes = Number(slot.minutes || 60);
  const slotIsMorning = slotStartMin < 12 * 60;

  const DAY_NAMES = {
    Mon: 'Monday',
    Tue: 'Tuesday',
    Wed: 'Wednesday',
    Thu: 'Thursday',
    Fri: 'Friday',
    Sat: 'Saturday',
    Sun: 'Sunday',
  };
  const fullDayName = DAY_NAMES[slot.weekday] || slot.weekday;

  for (const item of rawPool) {
    const pat = patientsById[item.patient_id];
    const prod = prodsByCode[item.production_code];
    if (!pat || !prod) continue;

    const fullName = `${pat.first_name} ${pat.last_name}`;
    const procMinutes = Number(item.origin_appointment?.minutes || prod.default_minutes || 30);

    // Exclusion 1: ball_in_court === 'patient'
    if (String(item.ball_in_court).toLowerCase() === 'patient') {
      excluded.push({
        patient_id: pat.patient_id,
        patient_name: fullName,
        age: pat.age,
        tier: item.tier,
        production_code: prod.code,
        production_name: prod.name,
        minutes: procMinutes,
        reason_code: 'ball_in_court',
        reason: `Ball in patient's court — ${item.ball_note || pat.notes || 'Waiting on patient callback.'}`,
      });
      continue;
    }

    // Exclusion 2: Provider short-notice rule for complex procedures (evaluated BEFORE slot length so Thomas Greer surfaces exact clinical short-notice reason!)
    if (Boolean(prod.complex) && shortNoticeRule && bizDaysNotice <= shortNoticeLimit) {
      excluded.push({
        patient_id: pat.patient_id,
        patient_name: fullName,
        age: pat.age,
        tier: item.tier,
        production_code: prod.code,
        production_name: prod.name,
        minutes: procMinutes,
        reason_code: 'short_notice_complex',
        reason: `Short-notice provider rule — complex ${prod.name.toLowerCase()} requires >${shortNoticeLimit} business days notice (slot is ${bizDaysNotice} business days out).`,
      });
      continue;
    }

    // Exclusion 3: Contacted within cadence window (default 7 days)
    const contactRow = contactsByPatient[pat.patient_id];
    if (contactRow && contactRow.last_contacted) {
      const daysSinceContact = daysBetweenCalendar(contactRow.last_contacted, demoToday);
      if (daysSinceContact < config.cadenceDays) {
        excluded.push({
          patient_id: pat.patient_id,
          patient_name: fullName,
          age: pat.age,
          tier: item.tier,
          production_code: prod.code,
          production_name: prod.name,
          minutes: procMinutes,
          reason_code: 'cadence',
          reason: `Outreach cadence — contacted ${daysSinceContact} day${
            daysSinceContact === 1 ? '' : 's'
          } ago (${config.cadenceDays}-day minimum between calls).`,
        });
        continue;
      }
    }

    // Exclusion 4: Block type or duration mismatch, or active surgeon preference rule violation
    if (prod.block_type !== slot.block_type) {
      excluded.push({
        patient_id: pat.patient_id,
        patient_name: fullName,
        age: pat.age,
        tier: item.tier,
        production_code: prod.code,
        production_name: prod.name,
        minutes: procMinutes,
        reason_code: 'block_mismatch',
        reason: `Requires ${prod.block_type} block (${slot.block_type} slot open).`,
      });
      continue;
    }

    if (procMinutes > slotMinutes) {
      excluded.push({
        patient_id: pat.patient_id,
        patient_name: fullName,
        age: pat.age,
        tier: item.tier,
        production_code: prod.code,
        production_name: prod.name,
        minutes: procMinutes,
        reason_code: 'duration',
        reason: `Procedure needs ${procMinutes} min (open slot is ${slotMinutes} min).`,
      });
      continue;
    }

    const prefEval = evaluatePreferenceRules({
      providerId: slot.provider_id,
      practice,
      demoToday,
      date: slot.date,
      weekday: slot.weekday,
      startMin: slotStartMin,
      endMin: slotStartMin + procMinutes,
      operatoryId: slot.operatory_id,
      prod,
      dayAppointments,
      activeRules,
    });

    if (!prefEval.valid) {
      excluded.push({
        patient_id: pat.patient_id,
        patient_name: fullName,
        age: pat.age,
        tier: item.tier,
        production_code: prod.code,
        production_name: prod.name,
        minutes: procMinutes,
        reason_code: 'provider_preference',
        reason: `Surgeon preference: ${prefEval.reason}`,
      });
      continue;
    }

    // Valid candidate — compute 0..100 score per SPEC 4.3
    const w = config.weights;
    const fitScore = w.fit * Math.min(1, procMinutes / slotMinutes);

    const vs = scoresByPatient[pat.patient_id] || { score: 60, reason: 'Standard pickup likelihood' };
    const likelihoodRaw = Number(vs.score || 60);
    const likelihoodScore = (likelihoodRaw / 100) * w.likelihood;

    const patDays = String(pat.preferred_days || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const dayMatches = patDays.includes(slot.weekday);
    const patTime = String(pat.preferred_time || '').toLowerCase();
    const timeMatches =
      (patTime === 'morning' && slotIsMorning) || (patTime === 'afternoon' && !slotIsMorning);

    let prefScore = 0;
    if (dayMatches && timeMatches) prefScore = w.preference; // 20
    else if (dayMatches) prefScore = 12;
    else if (timeMatches) prefScore = 6;

    let waitingDays = 0;
    let waitingScore = 0;
    if (item.tier === 'A') {
      waitingDays = item.accepted_date ? daysBetweenCalendar(item.accepted_date, demoToday) : 20;
      waitingScore = (Math.min(waitingDays, 60) / 60) * w.waiting;
    } else {
      waitingDays = daysBetweenCalendar(slot.date, item.origin_appointment.date);
      waitingScore = (Math.min(waitingDays, 30) / 30) * w.waiting;
    }

    const valueScore = (Number(prod.value_usd || 0) / maxValueUsd) * w.value;
    const totalScore = Math.round(
      fitScore + likelihoodScore + prefScore + waitingScore + valueScore
    );

    // Build crisp 2-3 reason "why" line per SPEC 4.3
    const whyFragments = [];
    if (dayMatches && timeMatches) {
      whyFragments.push(
        `Wants ${fullDayName} ${slotIsMorning ? 'mornings' : 'afternoons'}.`
      );
    } else if (dayMatches) {
      whyFragments.push(`Wants ${fullDayName}s.`);
    } else if (timeMatches) {
      whyFragments.push(`Prefers ${slotIsMorning ? 'mornings' : 'afternoons'}.`);
    }

    if (item.tier === 'A') {
      whyFragments.push(`Accepted ${prod.name.toLowerCase()} ${waitingDays} days ago.`);
    } else {
      whyFragments.push(`Moves surgery up ${waitingDays} days earlier.`);
    }

    if (pat.notes && (pat.notes.toLowerCase().includes('promised') || pat.notes.toLowerCase().includes('sooner'))) {
      whyFragments.push(`${pat.notes.replace(/\.$/, '')}.`);
    } else if (procMinutes === slotMinutes) {
      whyFragments.push(`Exact ${slotMinutes}-min block fit.`);
    }

    let chainPreview = null;
    if (item.tier === 'B' && item.origin_appointment) {
      const orig = item.origin_appointment;
      const origOp = excel.findOne('operatory', (o) => o.operatory_id === orig.operatory_id);
      chainPreview = {
        appointment_id: orig.appointment_id,
        date: orig.date,
        date_human: formatShortDate(orig.date),
        start: orig.start,
        start_12h: format12h(orig.start),
        minutes: Number(orig.minutes || 60),
        room_name: origOp?.room_name || orig.operatory_id,
        text: `Moving up opens ${formatShortDate(orig.date)}, ${format12h(orig.start)} (${
          orig.minutes
        } min).`,
      };
    }

    candidates.push({
      patient_id: pat.patient_id,
      patient_name: fullName,
      first_name: pat.first_name,
      age: pat.age,
      phone: pat.phone,
      tier: item.tier,
      tier_label: item.tier_label,
      production_code: prod.code,
      production_name: prod.name,
      minutes: procMinutes,
      value_usd: Number(prod.value_usd || 0),
      likelihood: likelihoodRaw,
      likelihood_reason: vs.reason,
      demo_response: pat.demo_response,
      score: totalScore,
      score_breakdown: {
        fit: Number(fitScore.toFixed(1)),
        likelihood: Number(likelihoodScore.toFixed(1)),
        preference: Number(prefScore.toFixed(1)),
        waiting: Number(waitingScore.toFixed(1)),
        value: Number(valueScore.toFixed(1)),
      },
      why: whyFragments.slice(0, 3).join(' '),
      chain: chainPreview,
      origin_appointment_id: item.origin_appointment?.appointment_id || '',
    });
  }

  // Order by requested tier order, then descending score
  candidates.sort((a, b) => {
    if (a.tier !== b.tier) {
      if (tierOrder === 'A_FIRST') return a.tier === 'A' ? -1 : 1;
      return a.tier === 'B' ? -1 : 1;
    }
    return b.score - a.score;
  });

  // Sort story exclusions first so Thomas, Rachel, Dev are always immediately visible at top of Excluded
  const priorityExcluded = ['PAT_006', 'PAT_007', 'PAT_008'];
  excluded.sort((a, b) => {
    const ia = priorityExcluded.indexOf(a.patient_id);
    const ib = priorityExcluded.indexOf(b.patient_id);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.patient_name.localeCompare(b.patient_name);
  });

  // Include latest approval/outreach if one already ran on this slot
  const approvals = excel.rows('approval').filter((ap) => ap.slot_id === slot.slot_id);
  const latestApproval = approvals.length > 0 ? approvals[approvals.length - 1] : null;

  return {
    slot,
    tier_order: tierOrder,
    candidates: candidates.map((c, i) => ({ ...c, rank: i + 1 })),
    excluded,
    latest_approval_id: latestApproval?.approval_id || null,
  };
}

module.exports = {
  cancelAppointmentAndCreateOpenSlot,
  openChainSlot,
  enrichOpenSlot,
  listOpenSlots,
  getBackfillForSlot,
};
