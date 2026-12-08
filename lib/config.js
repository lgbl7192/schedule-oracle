const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const isHosted = Boolean(
  (process.env.CURSOR_APP_ID && process.env.CURSOR_APP_ID.trim() !== '') ||
    (process.env.VERCEL && process.env.VERCEL.trim() !== '')
);

const ENV_PATH = path.join(__dirname, '..', '.env');
if (!isHosted) {
  dotenv.config({ path: ENV_PATH });
}

function readDynamicEnv() {
  let fileVars = {};
  if (!isHosted) {
    try {
      if (fs.existsSync(ENV_PATH)) {
        fileVars = dotenv.parse(fs.readFileSync(ENV_PATH, 'utf8'));
      }
    } catch (_) {
      // Ignore transient local .env read errors
    }
  }
  const get = (key, fallback = '') => {
    const procVal = process.env[key];
    const fileVal = fileVars[key];
    if (!isHosted && fileVal !== undefined && fileVal !== '') return fileVal.trim();
    if (procVal !== undefined && procVal !== '') return procVal.trim();
    if (!isHosted && fileVal !== undefined) return fileVal.trim();
    if (procVal !== undefined) return procVal.trim();
    return fallback;
  };
  return {
    port: Number(get('PORT', '3000')) || 3000,
    demoToday: get('DEMO_TODAY', '2026-11-18'),
    pilotProviderName: get('PILOT_PROVIDER_NAME', 'Dr. Ballenger'),
    voiceMode: get('VOICE_MODE', 'auto').toLowerCase(),
    xaiApiKey: get('XAI_API_KEY', ''),
    xaiVoiceModel: get('XAI_VOICE_MODEL', 'grok-voice-latest'),
    xaiVoice: get('XAI_VOICE', 'Eve'),
    xaiTextModel: get('XAI_TEXT_MODEL', 'grok-4.20-0309-non-reasoning'),
  };
}

const baseEnv = readDynamicEnv();

const config = {
  isHosted,
  get port() {
    return readDynamicEnv().port;
  },
  get demoToday() {
    return readDynamicEnv().demoToday;
  },
  demoNowTime: '08:00',
  get pilotProviderName() {
    return readDynamicEnv().pilotProviderName;
  },
  get voiceMode() {
    return readDynamicEnv().voiceMode;
  },
  get xaiApiKey() {
    return readDynamicEnv().xaiApiKey;
  },
  get xaiVoiceModel() {
    return readDynamicEnv().xaiVoiceModel;
  },
  get xaiVoice() {
    return readDynamicEnv().xaiVoice;
  },
  get xaiTextModel() {
    return readDynamicEnv().xaiTextModel;
  },
  readDynamicEnv,

  // Scheduling & backfill tunables (SPEC.md section 4)
  tierOrder: 'A_FIRST',
  weights: {
    fit: 30,
    likelihood: 25,
    preference: 20,
    waiting: 15,
    value: 10,
  },
  cadenceDays: 7,
  shortNoticeBusinessDays: 2,
  gridMinutes: 15,
  slotFinderBusinessDays: 10,
  slotScoring: {
    preferredDay: 40,
    preferredTime: 25,
    urgentMax: 30,
    routineBonus: 10,
    routineMinDaysOut: 3,
    fitTightnessMax: 5,
  },
  timeSaved: {
    backfill: 14,
    prefUpdate: 6,
    slotSearch: 3,
  },

  // Rate/budget caps for paid external xAI calls (prevents resource exhaustion)
  rateLimits: {
    voiceTokensPerHour: 60,
    llmParsesPerHour: 120,
    maxStoredCustomRows: 250,
  },

  paths: {
    root: path.join(__dirname, '..'),
    dataDir: path.join(__dirname, '..', 'data'),
    seedWorkbook: path.join(__dirname, '..', 'data', 'seed.xlsx'),
    demoWorkbook: path.join(__dirname, '..', 'data', 'demo.xlsx'),
    snapshotsDir: path.join(__dirname, '..', 'data', 'snapshots'),
  },

  initialPort: baseEnv.port,
};

module.exports = config;
