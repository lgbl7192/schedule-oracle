#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const config = require('../lib/config');

const SHEET_SCHEMAS = {
  app_meta: ['key', 'value'],
  practice: ['practice_id', 'name', 'city', 'open_time', 'close_time', 'closed_dates'],
  provider: ['provider_id', 'practice_id', 'display_name', 'specialty_note'],
  operatory: ['operatory_id', 'practice_id', 'room_name'],
  production_type: ['code', 'name', 'category', 'block_type', 'default_minutes', 'sedation', 'complex', 'value_usd'],
  schedule_template: ['template_id', 'practice_id', 'provider_id', 'weekday', 'start', 'end', 'block_type', 'operatory_id'],
  patient: ['patient_id', 'first_name', 'last_name', 'age', 'phone', 'preferred_days', 'preferred_time', 'interests', 'notes', 'demo_response'],
  appointment: ['appointment_id', 'patient_id', 'provider_id', 'operatory_id', 'date', 'start', 'minutes', 'production_code', 'status', 'source', 'created_at'],
  appointment_provider: ['appointment_id', 'provider_id', 'role'],
  treatment_procedure: ['tp_id', 'patient_id', 'provider_id', 'production_code', 'status', 'accepted_date', 'ball_in_court', 'ball_note'],
  voicestack_score: ['patient_id', 'score', 'reason'],
  outreach_contact: ['patient_id', 'last_contacted'],
  provider_preference: ['pref_id', 'provider_id', 'rule_type', 'params_json', 'weekday', 'active', 'source', 'created_at', 'note'],
  pref_excel_raw: ['row', 'location', 'provider', 'raw_text'],
  open_slot: ['slot_id', 'provider_id', 'operatory_id', 'date', 'start', 'minutes', 'block_type', 'source', 'origin_appointment_id', 'status'],
  approval: ['approval_id', 'slot_id', 'approver', 'patient_ids', 'created_at'],
  call_log: ['call_id', 'approval_id', 'slot_id', 'patient_id', 'direction', 'mode', 'outcome', 'transcript', 'created_at'],
  audit_log: ['at', 'actor', 'action', 'detail'],
  kpi_history: ['date', 'fill_rate', 'slots_recovered', 'production_recovered'],
  consult_summary: ['patient_id', 'summary', 'suggested_code', 'sedation'],
};

const BOOLEAN_COLS = new Set(['complex', 'active']);
const NUMBER_COLS = new Set([
  'age',
  'default_minutes',
  'value_usd',
  'minutes',
  'score',
  'row',
  'fill_rate',
  'slots_recovered',
  'production_recovered',
]);

function normalizeVal(col, raw) {
  if (raw === null || raw === undefined) return BOOLEAN_COLS.has(col) ? false : '';
  let val = raw;
  if (typeof val === 'object' && val !== null) {
    if (val instanceof Date) val = val.toISOString();
    else if ('result' in val) val = val.result;
    else if ('text' in val) val = val.text;
    else val = String(val);
  }
  if (BOOLEAN_COLS.has(col)) {
    if (typeof val === 'boolean') return val;
    const s = String(val).trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  if (NUMBER_COLS.has(col)) {
    if (val === '') return 0;
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  }
  return String(val);
}

async function readXlsx(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const store = {};
  for (const [sheetName, cols] of Object.entries(SHEET_SCHEMAS)) {
    const ws = wb.getWorksheet(sheetName);
    const list = [];
    if (ws) {
      const colIdx = {};
      cols.forEach((c, idx) => {
        colIdx[c] = idx + 1;
      });
      ws.getRow(1).eachCell((cell, cn) => {
        const h = String(cell.value || '').trim();
        if (h) colIdx[h] = cn;
      });
      for (let r = 2; r <= ws.rowCount; r += 1) {
        const row = ws.getRow(r);
        let nonEmpty = false;
        const obj = {};
        for (const col of cols) {
          const cv = row.getCell(colIdx[col]).value;
          if (cv !== null && cv !== undefined && cv !== '') nonEmpty = true;
          obj[col] = normalizeVal(col, cv);
        }
        if (nonEmpty) list.push(obj);
      }
    }
    store[sheetName] = list;
  }
  return store;
}

async function main() {
  const bundle = {};
  bundle.seed = await readXlsx(config.paths.seedWorkbook);
  const snaps = ['after-cancel', 'after-approval', 'after-preference', 'after-feedback'];
  for (const snap of snaps) {
    const p = path.join(config.paths.snapshotsDir, `${snap}.xlsx`);
    if (fs.existsSync(p)) {
      bundle[snap] = await readXlsx(p);
    }
  }
  const outPath = path.join(__dirname, '..', 'lib', 'bundled-seeds.json');
  fs.writeFileSync(outPath, JSON.stringify(bundle));
  console.log(`[build-bundled-seeds] Wrote ${path.relative(config.paths.root, outPath)} (${Object.keys(bundle).join(', ')})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
