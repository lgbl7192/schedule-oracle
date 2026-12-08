const config = require('./config');
const excel = require('./excel');
const { format12h, weekdayShort, computeScheduleKpis } = require('./schedule');
const { enrichOpenSlot, openChainSlot } = require('./backfill');

const DAY_NAMES = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

function buildOutboundTranscriptLines({ pat, prod, slot, outcome }) {
  const firstName = pat.first_name || 'there';
  const dayWord = DAY_NAMES[weekdayShort(slot.date)] || slot.date_human;
  const time12 = format12h(slot.start);
  const procLower = String(prod?.name || 'procedure').toLowerCase();
  const providerName = slot.provider_name;

  if (outcome === 'slot filled before call') {
    return [
      {
        speaker: 'System',
        text: `Not called — that opening was just filled. ${firstName} remains eligible on the waitlist.`,
      },
    ];
  }

  const promisedCallback =
    String(pat.notes || '')
      .toLowerCase()
      .includes('promised') || pat.patient_id === 'PAT_003';

  const opener = promisedCallback
    ? `Hi ${firstName}, we promised to call you back when something opened up. We have this ${dayWord} at ${time12} with ${providerName} for your ${procLower}. Would you like it?`
    : `Hi ${firstName}, this is the scheduling assistant at ${
        slot.practice_name || 'Lincoln Oral Surgery'
      }. We had an opening this ${dayWord} at ${time12} with ${providerName} for your ${procLower}. Would you like to take it?`;

  if (outcome === 'accepted') {
    return [
      { speaker: 'Scheduling agent', text: opener },
      { speaker: 'Patient', text: `Yes! ${dayWord} works.` },
      {
        speaker: 'Scheduling agent',
        text: `Wonderful — you're confirmed for ${dayWord} at ${time12} with ${providerName}. We'll send your surgical instructions right over.`,
      },
    ];
  }

  if (outcome === 'declined') {
    return [
      { speaker: 'Scheduling agent', text: opener },
      {
        speaker: 'Patient',
        text: `Ah, I can't get off work ${dayWord}. Can you keep me on the list?`,
      },
      {
        speaker: 'Scheduling agent',
        text: `Of course. You're still on the list, and we'll reach out when another morning opens up.`,
      },
    ];
  }

  // no_answer
  return [
    { speaker: 'Scheduling agent', text: opener },
    {
      speaker: 'Patient',
      text: `(Voicemail — left callback message holding ${dayWord} ${time12} while moving to next approved patient.)`,
    },
  ];
}

async function upsertOutreachContact(patientId, dateStr) {
  const existing = excel.findOne('outreach_contact', (r) => r.patient_id === patientId);
  if (existing) {
    await excel.update(
      'outreach_contact',
      (r) => r.patient_id === patientId,
      { last_contacted: dateStr }
    );
  } else {
    await excel.insert('outreach_contact', {
      patient_id: patientId,
      last_contacted: dateStr,
    });
  }
}

async function approveOutreach({ slot_id, patient_ids = [], approver = 'Coordinator lead' }) {
  if (!slot_id) {
    const err = new Error('slot_id is required.');
    err.statusCode = 400;
    throw err;
  }
  const slot = excel.findOne('open_slot', (s) => s.slot_id === slot_id);
  if (!slot) {
    const err = new Error(`Open slot not found: ${slot_id}`);
    err.statusCode = 404;
    throw err;
  }
  const cleanIds = Array.isArray(patient_ids)
    ? patient_ids.map((x) => String(x).trim()).filter(Boolean)
    : [];
  if (cleanIds.length === 0) {
    const err = new Error('At least one patient must be selected for approval.');
    err.statusCode = 400;
    throw err;
  }

  const approvals = excel.rows('approval');
  const approvalId = `APR_${String(approvals.length + 1).padStart(4, '0')}`;
  const now = new Date().toISOString();

  const row = await excel.insert('approval', {
    approval_id: approvalId,
    slot_id,
    approver: approver || 'Coordinator lead',
    patient_ids: cleanIds.join(','),
    created_at: now,
  });

  await excel.update(
    'open_slot',
    (s) => s.slot_id === slot_id,
    { status: 'Awaiting calls' }
  );

  await excel.insert('audit_log', {
    at: now,
    actor: approver || 'Coordinator lead',
    action: 'outreach_approved',
    detail: `Approved outreach (${approvalId}) for ${slot_id} -> [${cleanIds.join(', ')}]`,
  });

  return {
    approval_id: approvalId,
    approval: row,
    slot: enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === slot_id)),
  };
}

async function runOutreach({ approval_id, mode = 'scripted' }) {
  if (!approval_id) {
    const err = new Error('Approval required.');
    err.statusCode = 403;
    throw err;
  }
  const approval = excel.findOne('approval', (a) => a.approval_id === approval_id);
  if (!approval) {
    const err = new Error('Approval required.');
    err.statusCode = 403;
    throw err;
  }

  const rawSlot = excel.findOne('open_slot', (s) => s.slot_id === approval.slot_id);
  if (!rawSlot) {
    const err = new Error(`Open slot not found: ${approval.slot_id}`);
    err.statusCode = 404;
    throw err;
  }

  // Mark slot Calling
  await excel.update(
    'open_slot',
    (s) => s.slot_id === rawSlot.slot_id,
    { status: 'Calling' }
  );

  const slot = enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === rawSlot.slot_id));
  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;

  const patientIds = String(approval.patient_ids || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const patientsById = Object.fromEntries(excel.rows('patient').map((p) => [p.patient_id, p]));
  const prodsByCode = Object.fromEntries(excel.rows('production_type').map((p) => [p.code, p]));
  const tps = excel.rows('treatment_procedure');
  const futureAppts = excel
    .rows('appointment')
    .filter((a) => a.status !== 'cancelled' && a.date > slot.date && a.provider_id === slot.provider_id);

  let slotFilled = false;
  let bookedAppointment = null;
  let chainSlotOpened = null;
  const callLogs = [];
  let callSeq = excel.rows('call_log').length + 1;

  for (const patId of patientIds) {
    const pat = patientsById[patId];
    if (!pat) continue;

    // Identify procedure (Tier A accepted TP or Tier B future appointment)
    const tp = tps.find(
      (t) =>
        t.patient_id === patId &&
        t.provider_id === slot.provider_id &&
        t.status === 'accepted'
    );
    const tierBAppt = !tp ? futureAppts.find((a) => a.patient_id === patId) : null;
    const prodCode = tp?.production_code || tierBAppt?.production_code || 'IMP';
    const prod = prodsByCode[prodCode] || prodsByCode.IMP;
    const procMinutes = Number(tierBAppt?.minutes || prod?.default_minutes || slot.minutes);

    const callId = `CALL_${String(callSeq++).padStart(4, '0')}`;
    const now = new Date().toISOString();

    if (slotFilled) {
      const lines = buildOutboundTranscriptLines({
        pat,
        prod,
        slot,
        outcome: 'slot filled before call',
      });
      const logRow = await excel.insert('call_log', {
        call_id: callId,
        approval_id,
        slot_id: slot.slot_id,
        patient_id: patId,
        direction: 'outbound',
        mode,
        outcome: 'slot filled before call',
        transcript: JSON.stringify(lines),
        created_at: now,
      });
      callLogs.push({
        ...logRow,
        patient_name: `${pat.first_name} ${pat.last_name}`,
        production_name: prod.name,
        lines,
      });
      continue;
    }

    const demoResp = String(pat.demo_response || 'accept').toLowerCase();
    let outcome = 'declined';
    if (demoResp === 'accept' || demoResp === 'accepted') outcome = 'accepted';
    else if (demoResp === 'no_answer' || demoResp === 'no answer') outcome = 'no answer';
    else outcome = 'declined';

    const lines = buildOutboundTranscriptLines({ pat, prod, slot, outcome });

    const logRow = await excel.insert('call_log', {
      call_id: callId,
      approval_id,
      slot_id: slot.slot_id,
      patient_id: patId,
      direction: 'outbound',
      mode,
      outcome,
      transcript: JSON.stringify(lines),
      created_at: now,
    });

    // Record outreach contact timestamp for actually dialed patients (cadence tracking)
    await upsertOutreachContact(patId, demoToday);

    if (outcome === 'accepted') {
      slotFilled = true;
      const apptId = `APT_BF_${String(excel.rows('appointment').length + 1).padStart(4, '0')}`;
      bookedAppointment = await excel.insert('appointment', {
        appointment_id: apptId,
        patient_id: patId,
        provider_id: slot.provider_id,
        operatory_id: slot.operatory_id,
        date: slot.date,
        start: slot.start,
        minutes: procMinutes,
        production_code: prod.code,
        status: 'booked',
        source: 'backfill',
        created_at: now,
      });
      await excel.insert('appointment_provider', {
        appointment_id: apptId,
        provider_id: slot.provider_id,
        role: 'primary_surgeon',
      });

      if (tp) {
        await excel.update(
          'treatment_procedure',
          (t) => t.tp_id === tp.tp_id,
          { status: 'scheduled' }
        );
      } else if (tierBAppt) {
        // Tier B move-up accepted -> free their old appointment and add to queue with source="chain"
        chainSlotOpened = await openChainSlot(tierBAppt.appointment_id, slot.slot_id);
      }

      await excel.update(
        'open_slot',
        (s) => s.slot_id === slot.slot_id,
        { status: 'Filled' }
      );

      await excel.insert('audit_log', {
        at: now,
        actor: 'scheduling_agent',
        action: 'backfill_booked',
        detail: `Filled ${slot.slot_id} with ${pat.first_name} ${pat.last_name} (${prod.code}, $${prod.value_usd}) under approval ${approval_id}.`,
      });
    }

    callLogs.push({
      ...logRow,
      patient_name: `${pat.first_name} ${pat.last_name}`,
      production_name: prod.name,
      lines,
    });
  }

  if (!slotFilled) {
    await excel.update(
      'open_slot',
      (s) => s.slot_id === slot.slot_id,
      { status: 'Open' }
    );
  }

  const finalSlot = enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === slot.slot_id));
  const summaryKpis = computeScheduleKpis(finalSlot.practice_id);

  return {
    approval_id,
    slot: finalSlot,
    filled: slotFilled,
    booked_appointment: bookedAppointment,
    chain_slot: chainSlotOpened,
    calls: callLogs,
    summary_kpis: summaryKpis,
  };
}

function getOutreachStatus(approvalId) {
  const approval = excel.findOne('approval', (a) => a.approval_id === approvalId);
  if (!approval) {
    const err = new Error(`Approval not found: ${approvalId}`);
    err.statusCode = 404;
    throw err;
  }
  const slot = enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === approval.slot_id));
  const patientsById = Object.fromEntries(excel.rows('patient').map((p) => [p.patient_id, p]));
  const rawCalls = excel.rows('call_log').filter((c) => c.approval_id === approvalId);

  const calls = rawCalls.map((c) => {
    const pat = patientsById[c.patient_id] || {};
    let lines = [];
    try {
      lines = JSON.parse(c.transcript || '[]');
    } catch (_) {
      lines = [{ speaker: 'System', text: c.transcript || '' }];
    }
    return {
      ...c,
      patient_name: `${pat.first_name || ''} ${pat.last_name || ''}`.trim() || c.patient_id,
      lines,
    };
  });

  return {
    approval,
    slot,
    calls,
  };
}

async function logLiveOutreachOutcome({ approval_id, call_id, slot_id, patient_id, outcome, transcript_lines = [] }) {
  if (!approval_id) {
    const err = new Error('Approval required.');
    err.statusCode = 403;
    throw err;
  }
  const approval = excel.findOne('approval', (a) => a.approval_id === approval_id);
  if (!approval) {
    const err = new Error('Approval required.');
    err.statusCode = 403;
    throw err;
  }

  const slot = enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === (slot_id || approval.slot_id)));
  const pat = excel.findOne('patient', (p) => p.patient_id === patient_id);
  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;
  const now = new Date().toISOString();

  const cid = call_id || `CALL_${String(excel.rows('call_log').length + 1).padStart(4, '0')}`;
  const logRow = await excel.insert('call_log', {
    call_id: cid,
    approval_id,
    slot_id: slot.slot_id,
    patient_id,
    direction: 'outbound',
    mode: 'live',
    outcome,
    transcript: JSON.stringify(transcript_lines),
    created_at: now,
  });

  if (outcome !== 'slot filled before call') {
    await upsertOutreachContact(patient_id, demoToday);
  }

  let bookedAppointment = null;
  let chainSlot = null;

  if (outcome === 'accepted' && slot.status !== 'Filled') {
    const tp = excel.findOne(
      'treatment_procedure',
      (t) => t.patient_id === patient_id && t.provider_id === slot.provider_id && t.status === 'accepted'
    );
    const tierBAppt = !tp
      ? excel.findOne(
          'appointment',
          (a) =>
            a.patient_id === patient_id &&
            a.provider_id === slot.provider_id &&
            a.status !== 'cancelled' &&
            a.date > slot.date
        )
      : null;
    const prodCode = tp?.production_code || tierBAppt?.production_code || 'IMP';
    const prod = excel.findOne('production_type', (p) => p.code === prodCode);
    const apptId = `APT_BF_${String(excel.rows('appointment').length + 1).padStart(4, '0')}`;

    bookedAppointment = await excel.insert('appointment', {
      appointment_id: apptId,
      patient_id,
      provider_id: slot.provider_id,
      operatory_id: slot.operatory_id,
      date: slot.date,
      start: slot.start,
      minutes: Number(tierBAppt?.minutes || prod?.default_minutes || slot.minutes),
      production_code: prodCode,
      status: 'booked',
      source: 'backfill',
      created_at: now,
    });
    await excel.insert('appointment_provider', {
      appointment_id: apptId,
      provider_id: slot.provider_id,
      role: 'primary_surgeon',
    });

    if (tp) {
      await excel.update('treatment_procedure', (t) => t.tp_id === tp.tp_id, { status: 'scheduled' });
    } else if (tierBAppt) {
      chainSlot = await openChainSlot(tierBAppt.appointment_id, slot.slot_id);
    }

    await excel.update('open_slot', (s) => s.slot_id === slot.slot_id, { status: 'Filled' });
  }

  return {
    call: logRow,
    patient_name: pat ? `${pat.first_name} ${pat.last_name}` : patient_id,
    booked_appointment: bookedAppointment,
    chain_slot: chainSlot,
    slot: enrichOpenSlot(excel.findOne('open_slot', (s) => s.slot_id === slot.slot_id)),
  };
}

module.exports = {
  buildOutboundTranscriptLines,
  approveOutreach,
  runOutreach,
  getOutreachStatus,
  logLiveOutreachOutcome,
};
