const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const ExcelJS = require('exceljs');
const pg = require('pg');
const config = require('./config');
const bundledSeeds = require('./bundled-seeds.json');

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

const SNAPSHOT_FILES = {
  'after-cancel': 'after-cancel.xlsx',
  'after-approval': 'after-approval.xlsx',
  'after-preference': 'after-preference.xlsx',
  'after-feedback': 'after-feedback.xlsx',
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

const scopeContext = new AsyncLocalStorage();
const storesByScope = {
  production: null,
  preview: null,
};
const metaByScope = {
  production: { voiceModeOverride: null },
  preview: { voiceModeOverride: null },
};

let localInitialized = false;
let writeChain = Promise.resolve();
let pgPool = null;
let pgSchemaReady = false;

function getDatabaseUrl() {
  return typeof process.env.DATABASE_URL === 'string' ? process.env.DATABASE_URL.trim() : '';
}

function getStorageBackend() {
  if (getDatabaseUrl() !== '') return 'postgres';
  if (config.isHosted) return 'tmp_json';
  return 'local_xlsx';
}

function currentScope() {
  const ctx = scopeContext.getStore();
  return ctx === 'preview' ? 'preview' : 'production';
}

function cloneStore(src) {
  const out = {};
  for (const [sheetName, cols] of Object.entries(SHEET_SCHEMAS)) {
    const rowsList = Array.isArray(src?.[sheetName]) ? src[sheetName] : [];
    out[sheetName] = rowsList.map((item) => {
      const clean = {};
      for (const col of cols) {
        clean[col] = normalizeCellValue(col, item[col]);
      }
      return clean;
    });
  }
  return out;
}

function getBundledSnapshot(snapshotKey = 'seed') {
  const target = bundledSeeds[snapshotKey] || bundledSeeds.seed;
  return cloneStore(target);
}

function getActiveStore() {
  const sc = currentScope();
  if (!storesByScope[sc]) {
    storesByScope[sc] = getBundledSnapshot('seed');
  }
  return storesByScope[sc];
}

function getScopeMeta() {
  const sc = currentScope();
  return metaByScope[sc];
}

function normalizeCellValue(col, raw) {
  if (raw === null || raw === undefined) {
    if (BOOLEAN_COLS.has(col)) return false;
    return '';
  }
  let val = raw;
  if (typeof val === 'object' && val !== null) {
    if (val instanceof Date) {
      val = val.toISOString();
    } else if ('result' in val) {
      val = val.result;
    } else if ('text' in val) {
      val = val.text;
    } else {
      val = String(val);
    }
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

async function readWorkbookToMemory(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const store = {};

  for (const [sheetName, cols] of Object.entries(SHEET_SCHEMAS)) {
    const ws = wb.getWorksheet(sheetName);
    const list = [];
    if (ws) {
      const headerRow = ws.getRow(1);
      const colIndexByName = {};
      cols.forEach((c, idx) => {
        colIndexByName[c] = idx + 1;
      });
      headerRow.eachCell((cell, colNumber) => {
        const header = String(cell.value || '').trim();
        if (header) colIndexByName[header] = colNumber;
      });

      for (let r = 2; r <= ws.rowCount; r += 1) {
        const row = ws.getRow(r);
        let nonEmpty = false;
        const obj = {};
        for (const col of cols) {
          const idx = colIndexByName[col];
          const cellVal = idx ? row.getCell(idx).value : '';
          if (cellVal !== null && cellVal !== undefined && cellVal !== '') {
            nonEmpty = true;
          }
          obj[col] = normalizeCellValue(col, cellVal);
        }
        if (nonEmpty) {
          list.push(obj);
        }
      }
    }
    store[sheetName] = list;
  }
  return store;
}

async function writeStoreToWorkbook(store, filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Schedule Oracle';
  wb.created = new Date('2026-11-17T23:40:00Z');
  wb.modified = new Date('2026-11-17T23:40:00Z');

  for (const [sheetName, cols] of Object.entries(SHEET_SCHEMAS)) {
    const ws = wb.addWorksheet(sheetName);
    ws.columns = cols.map((col) => ({
      header: col,
      key: col,
      width: Math.max(col.length + 4, 16),
    }));
    const sheetRows = store[sheetName] || [];
    for (const item of sheetRows) {
      const rowData = {};
      for (const col of cols) {
        rowData[col] = normalizeCellValue(col, item[col]);
      }
      ws.addRow(rowData);
    }
  }

  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await wb.xlsx.writeFile(tmpPath);
  fs.renameSync(tmpPath, filePath);
}

function getPool() {
  if (!pgPool) {
    pgPool = new pg.Pool({
      connectionString: getDatabaseUrl(),
      max: 5,
    });
  }
  return pgPool;
}

async function ensurePgTable() {
  if (pgSchemaReady) return;
  const pool = getPool();
  await pool.query(
    `create table if not exists oracle_state (
      scope text primary key,
      store_json jsonb not null,
      meta_json jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now()
    )`
  );
  pgSchemaReady = true;
}

function tmpJsonPathForScope(sc) {
  const safeScope = sc === 'preview' ? 'preview' : 'production';
  return path.join(os.tmpdir(), `schedule-oracle-state-${safeScope}.json`);
}

async function persistScopeState(sc) {
  const backend = getStorageBackend();
  const store = storesByScope[sc] || getBundledSnapshot('seed');
  const meta = metaByScope[sc] || { voiceModeOverride: null };

  if (backend === 'postgres') {
    await ensurePgTable();
    const pool = getPool();
    await pool.query(
      `insert into oracle_state (scope, store_json, meta_json, updated_at)
       values ($1, $2::jsonb, $3::jsonb, now())
       on conflict (scope) do update
         set store_json = excluded.store_json,
             meta_json = excluded.meta_json,
             updated_at = now()`,
      [sc, JSON.stringify(store), JSON.stringify(meta)]
    );
    return;
  }

  if (backend === 'tmp_json') {
    const p = tmpJsonPathForScope(sc);
    fs.writeFileSync(p, JSON.stringify({ store, meta }));
    return;
  }

  // local_xlsx
  await writeStoreToWorkbook(store, config.paths.demoWorkbook);
}

function enqueueSave() {
  const sc = currentScope();
  writeChain = writeChain
    .catch(() => {})
    .then(() => persistScopeState(sc));
  return writeChain;
}

async function syncScope(sc = 'production') {
  const targetScope = sc === 'preview' ? 'preview' : 'production';
  const backend = getStorageBackend();

  if (backend === 'postgres') {
    await ensurePgTable();
    const pool = getPool();
    const res = await pool.query(
      'select store_json, meta_json from oracle_state where scope = $1',
      [targetScope]
    );
    if (res.rows.length > 0 && res.rows[0].store_json) {
      storesByScope[targetScope] = cloneStore(res.rows[0].store_json);
      metaByScope[targetScope] = {
        voiceModeOverride: null,
        ...(res.rows[0].meta_json || {}),
      };
    } else {
      storesByScope[targetScope] = getBundledSnapshot('seed');
      metaByScope[targetScope] = { voiceModeOverride: null };
      await persistScopeState(targetScope);
    }
    return;
  }

  if (backend === 'tmp_json') {
    const p = tmpJsonPathForScope(targetScope);
    if (fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        storesByScope[targetScope] = cloneStore(parsed.store);
        metaByScope[targetScope] = { voiceModeOverride: null, ...(parsed.meta || {}) };
        return;
      } catch (_) {
        // Fall through to seed
      }
    }
    storesByScope[targetScope] = getBundledSnapshot('seed');
    metaByScope[targetScope] = { voiceModeOverride: null };
    fs.writeFileSync(p, JSON.stringify({ store: storesByScope[targetScope], meta: metaByScope[targetScope] }));
    return;
  }

  await init();
}

async function withRequestScope(stage, fn) {
  const sc = stage === 'preview' ? 'preview' : 'production';
  await syncScope(sc);
  return scopeContext.run(sc, fn);
}

async function init(options = {}) {
  const { forceReload = false } = options;
  const backend = getStorageBackend();

  if (backend !== 'local_xlsx') {
    await syncScope(currentScope());
    return;
  }

  if (localInitialized && !forceReload && storesByScope.production) return;

  fs.mkdirSync(config.paths.dataDir, { recursive: true });
  if (!fs.existsSync(config.paths.demoWorkbook)) {
    if (fs.existsSync(config.paths.seedWorkbook)) {
      fs.copyFileSync(config.paths.seedWorkbook, config.paths.demoWorkbook);
    } else {
      storesByScope.production = getBundledSnapshot('seed');
      await writeStoreToWorkbook(storesByScope.production, config.paths.demoWorkbook);
    }
  }
  storesByScope.production = await readWorkbookToMemory(config.paths.demoWorkbook);
  localInitialized = true;
}

async function reset(snapshotName) {
  await writeChain.catch(() => {});
  const sc = currentScope();
  const backend = getStorageBackend();

  let snapKey = 'seed';
  if (snapshotName !== undefined && snapshotName !== null && snapshotName !== '') {
    const requested = String(snapshotName).trim();
    if (!Object.prototype.hasOwnProperty.call(SNAPSHOT_FILES, requested)) {
      const err = new Error(`Snapshot not found: ${requested}`);
      err.statusCode = 404;
      throw err;
    }
    snapKey = requested;
  }

  if (backend === 'local_xlsx') {
    const sourcePath =
      snapKey === 'seed'
        ? config.paths.seedWorkbook
        : path.join(config.paths.snapshotsDir, SNAPSHOT_FILES[snapKey]);

    if (fs.existsSync(sourcePath)) {
      fs.mkdirSync(config.paths.dataDir, { recursive: true });
      fs.copyFileSync(sourcePath, config.paths.demoWorkbook);
      storesByScope[sc] = await readWorkbookToMemory(config.paths.demoWorkbook);
      localInitialized = true;
      return;
    }
  }

  storesByScope[sc] = getBundledSnapshot(snapKey);
  await persistScopeState(sc);
}

async function setVoiceModeOverride(val) {
  const sc = currentScope();
  metaByScope[sc].voiceModeOverride = val;
  if (getStorageBackend() !== 'local_xlsx') {
    await enqueueSave();
  }
}

function getVoiceModeOverride() {
  return getScopeMeta().voiceModeOverride || null;
}

function ensureSheet(sheet) {
  if (!SHEET_SCHEMAS[sheet]) {
    throw new Error(`Unknown sheet: ${sheet}`);
  }
  const store = getActiveStore();
  if (!store[sheet]) {
    store[sheet] = [];
  }
  return { cols: SHEET_SCHEMAS[sheet], list: store[sheet] };
}

function rows(sheet) {
  const { list } = ensureSheet(sheet);
  return list.map((r) => ({ ...r }));
}

function findOne(sheet, predicate) {
  const { list } = ensureSheet(sheet);
  const hit = list.find(predicate);
  return hit ? { ...hit } : null;
}

function findMany(sheet, predicate) {
  const { list } = ensureSheet(sheet);
  return list.filter(predicate).map((r) => ({ ...r }));
}

const BOUNDED_DYNAMIC_SHEETS = new Set([
  'open_slot',
  'approval',
  'call_log',
  'audit_log',
  'provider_preference',
]);

async function insert(sheet, rowObj) {
  const { cols, list } = ensureSheet(sheet);
  const clean = {};
  for (const col of cols) {
    clean[col] = normalizeCellValue(col, rowObj[col]);
  }
  if (BOUNDED_DYNAMIC_SHEETS.has(sheet) && list.length >= config.rateLimits.maxStoredCustomRows) {
    if (sheet === 'audit_log' || sheet === 'call_log') {
      list.shift();
    } else {
      const err = new Error(`Maximum demo rows reached for ${sheet}. Click Reset (?) to clear.`);
      err.statusCode = 429;
      throw err;
    }
  }
  list.push(clean);
  await enqueueSave();
  return { ...clean };
}

async function insertMany(sheet, rowObjs) {
  const { cols, list } = ensureSheet(sheet);
  const inserted = [];
  for (const rowObj of rowObjs) {
    const clean = {};
    for (const col of cols) {
      clean[col] = normalizeCellValue(col, rowObj[col]);
    }
    list.push(clean);
    inserted.push({ ...clean });
  }
  await enqueueSave();
  return inserted;
}

async function update(sheet, predicate, patchOrFn) {
  const { cols, list } = ensureSheet(sheet);
  const updated = [];
  for (let i = 0; i < list.length; i += 1) {
    const current = list[i];
    if (predicate(current)) {
      const patch = typeof patchOrFn === 'function' ? patchOrFn({ ...current }) : patchOrFn;
      const next = { ...current };
      for (const col of cols) {
        if (Object.prototype.hasOwnProperty.call(patch, col)) {
          next[col] = normalizeCellValue(col, patch[col]);
        }
      }
      list[i] = next;
      updated.push({ ...next });
    }
  }
  if (updated.length > 0) {
    await enqueueSave();
  }
  return updated;
}

async function remove(sheet, predicate) {
  const store = getActiveStore();
  ensureSheet(sheet);
  const before = store[sheet].length;
  store[sheet] = store[sheet].filter((r) => !predicate(r));
  const removedCount = before - store[sheet].length;
  if (removedCount > 0) {
    await enqueueSave();
  }
  return removedCount;
}

function getMetaMap() {
  const map = {};
  for (const r of rows('app_meta')) {
    map[r.key] = r.value;
  }
  return map;
}

module.exports = {
  SHEET_SCHEMAS,
  init,
  reset,
  syncScope,
  withRequestScope,
  setVoiceModeOverride,
  getVoiceModeOverride,
  getStorageBackend,
  rows,
  findOne,
  findMany,
  insert,
  insertMany,
  update,
  remove,
  getMetaMap,
  writeStoreToWorkbook,
  readWorkbookToMemory,
};
