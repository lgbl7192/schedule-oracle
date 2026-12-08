#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const config = require('../lib/config');
const excel = require('../lib/excel');
const slots = require('../lib/slots');
const backfill = require('../lib/backfill');
const outreach = require('../lib/outreach');
const prefs = require('../lib/prefs');

async function copyDemoToSnapshot(name) {
  fs.mkdirSync(config.paths.snapshotsDir, { recursive: true });
  const dest = path.join(config.paths.snapshotsDir, `${name}.xlsx`);
  fs.copyFileSync(config.paths.demoWorkbook, dest);
  console.log(`[snapshot] Saved ${path.relative(config.paths.root, dest)}`);
}

async function buildSnapshots() {
  if (!fs.existsSync(config.paths.seedWorkbook)) {
    throw new Error('data/seed.xlsx missing — run "npm run seed" first.');
  }

  // 1. after-cancel: Megan cancels Fri Nov 20 9:00 AM and rebooks Tue Nov 24 8:00 AM; Friday slot is Open in queue
  await excel.reset();
  await backfill.cancelAppointmentAndCreateOpenSlot('APT_MEGAN', 'Patient called to cancel Friday');
  const suggested = slots.suggestSlots({
    provider_id: 'PROV_PILOT',
    production_code: 'IMP',
    preferred_days: ['Tue', 'Thu'],
    preferred_time: 'morning',
    urgency: 'routine',
  });
  const tue8 = suggested.slots.find((s) => s.date === '2026-11-24' && s.start === '08:00') || suggested.slots[0];
  if (tue8) {
    await slots.bookSlot({
      patient_id: 'PAT_001',
      provider_id: tue8.provider_id,
      operatory_id: tue8.operatory_id,
      date: tue8.date,
      start: tue8.start,
      minutes: tue8.minutes,
      production_code: tue8.production_code,
      source: 'voice_agent',
    });
  }
  await copyDemoToSnapshot('after-cancel');

  // 2. after-approval: Continues from after-cancel -> Coordinator lead approves Jordan, Linda, Marcus -> outreach runs -> Linda accepts, slot Filled
  const openSlots = backfill.listOpenSlots('PRAC_LINCOLN');
  const targetSlot = openSlots[0];
  const approved = await outreach.approveOutreach({
    slot_id: targetSlot.slot_id,
    patient_ids: ['PAT_002', 'PAT_003', 'PAT_004'],
    approver: 'Coordinator lead',
  });
  await outreach.runOutreach({
    approval_id: approved.approval_id,
    mode: 'scripted',
  });
  await copyDemoToSnapshot('after-approval');

  // 3. after-preference: Clean seed + "Moving forward I need 15 minutes between my extractions." saved
  await excel.reset();
  const parsedGap = await prefs.parsePreferenceInput({
    provider_id: 'PROV_PILOT',
    text: 'Moving forward I need 15 minutes between my extractions.',
  });
  await prefs.savePreferenceRule({
    provider_id: 'PROV_PILOT',
    rule_type: parsedGap.rule.rule_type,
    weekday: parsedGap.rule.weekday,
    params: parsedGap.rule.params,
    note: parsedGap.rule.note,
    source: 'assistant',
  });
  await copyDemoToSnapshot('after-preference');

  // 4. after-feedback: Continues from after-preference + "The tool put a bone graft on a Friday. I don't want that." saved
  const parsedFb = await prefs.parsePreferenceInput({
    provider_id: 'PROV_PILOT',
    text: "The tool put a bone graft on a Friday. I don't want that.",
  });
  await prefs.savePreferenceRule({
    provider_id: 'PROV_PILOT',
    rule_type: parsedFb.rule.rule_type,
    weekday: parsedFb.rule.weekday,
    params: parsedFb.rule.params,
    note: parsedFb.rule.note,
    source: 'feedback',
  });
  await copyDemoToSnapshot('after-feedback');

  // Restore clean start state in demo.xlsx
  await excel.reset();
  console.log('[snapshot] All 4 snapshots generated and demo.xlsx restored to clean start state.');
}

if (require.main === module) {
  buildSnapshots().catch((err) => {
    console.error('[snapshot] Failed:', err);
    process.exit(1);
  });
}

module.exports = { buildSnapshots };
