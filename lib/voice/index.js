const config = require('../config');
const excel = require('../excel');
const scripts = require('./scripts');

function lookupPatientAndAppointments(patientName) {
  const norm = String(patientName || '').trim().toLowerCase();
  const patients = excel.rows('patient');
  const pat =
    patients.find((p) => `${p.first_name} ${p.last_name}`.trim().toLowerCase() === norm) ||
    patients.find((p) => `${p.first_name} ${p.last_name}`.toLowerCase().includes(norm));

  if (!pat) {
    return { found: false, patient: null, appointments: [] };
  }

  const prods = Object.fromEntries(excel.rows('production_type').map((pt) => [pt.code, pt]));
  const provs = Object.fromEntries(excel.rows('provider').map((pr) => [pr.provider_id, pr]));
  const ops = Object.fromEntries(excel.rows('operatory').map((o) => [o.operatory_id, o]));
  const demoToday = excel.getMetaMap().demo_today || config.demoToday;

  const appts = excel
    .rows('appointment')
    .filter((a) => a.patient_id === pat.patient_id && a.status !== 'cancelled' && a.date >= demoToday)
    .sort((a, b) => `${a.date}_${a.start}`.localeCompare(`${b.date}_${b.start}`))
    .map((a) => ({
      ...a,
      production_name: prods[a.production_code]?.name || a.production_code,
      provider_name: provs[a.provider_id]?.display_name || a.provider_id,
      room_name: ops[a.operatory_id]?.room_name || a.operatory_id,
    }));

  return {
    found: true,
    patient: pat,
    appointments: appts,
  };
}

const tokenMintTimestamps = [];

function checkTokenBudgetAllowed() {
  const now = Date.now();
  const oneHourAgo = now - 3600_000;
  while (tokenMintTimestamps.length > 0 && tokenMintTimestamps[0] < oneHourAgo) {
    tokenMintTimestamps.shift();
  }
  if (tokenMintTimestamps.length >= config.rateLimits.voiceTokensPerHour) {
    return false;
  }
  tokenMintTimestamps.push(now);
  return true;
}

/**
 * Mints a short-lived single-session browser client token against xAI's official
 * Realtime ephemeral secret endpoint (https://api.x.ai/v1/realtime/client_secrets).
 * The server-side XAI_API_KEY never leaves the server and is never logged.
 */
async function mintVoiceToken(voiceStateResolver) {
  const resolved = typeof voiceStateResolver === 'function' ? voiceStateResolver() : { mode: 'scripted' };
  const apiKey = config.xaiApiKey;

  if (resolved.mode === 'scripted') {
    return {
      mode: 'scripted',
      reason: 'voice_mode_scripted',
    };
  }

  if (!apiKey) {
    // If VOICE_MODE=live was forced with an empty key, report missing_key so browser shows fallback badge cleanly
    return {
      mode: 'scripted',
      fallback: resolved.configured === 'live',
      reason: 'missing_api_key',
    };
  }

  if (!checkTokenBudgetAllowed()) {
    return {
      mode: 'scripted',
      fallback: true,
      reason: 'voice_hourly_budget_reached',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    const response = await fetch('https://api.x.ai/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expires_after: { seconds: 300 },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return {
        mode: 'scripted',
        fallback: true,
        reason: `xai_token_http_${response.status}`,
      };
    }

    const payload = await response.json();
    // Support both { client_secret: { value, expires_at } } and { value, expires_at } response shapes
    const secretValue =
      payload?.client_secret?.value || payload?.value || payload?.token || '';

    if (!secretValue) {
      return {
        mode: 'scripted',
        fallback: true,
        reason: 'empty_ephemeral_secret',
      };
    }

    const rawVoice = config.xaiVoice || 'Eve';
    const normalizedVoice = rawVoice.charAt(0).toUpperCase() + rawVoice.slice(1);

    return {
      mode: 'live',
      ephemeral_token: secretValue,
      expires_at: payload?.client_secret?.expires_at || payload?.expires_at || null,
      model: config.xaiVoiceModel || 'grok-voice-latest',
      voice: normalizedVoice,
      ws_url: `wss://api.x.ai/v1/realtime?model=${encodeURIComponent(
        config.xaiVoiceModel || 'grok-voice-latest'
      )}`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      mode: 'scripted',
      fallback: true,
      reason: err?.name === 'AbortError' ? 'token_timeout' : 'token_network_error',
    };
  }
}

function getInboundCallContext() {
  const meta = excel.getMetaMap();
  const prac =
    excel.findOne('practice', (p) => p.practice_id === (meta.pilot_practice_id || 'PRAC_LINCOLN')) ||
    excel.rows('practice')[0];
  const prov =
    excel.findOne('provider', (p) => p.provider_id === (meta.pilot_provider_id || 'PROV_PILOT')) ||
    excel.rows('provider')[0];

  return {
    practice_name: prac?.name || 'Lincoln Oral Surgery & Implant Center',
    practice_short: 'Lincoln Oral Surgery',
    pilot_provider_id: prov?.provider_id || 'PROV_PILOT',
    pilot_provider_name: prov?.display_name || config.pilotProviderName,
    inbound_patient_lines: scripts.INBOUND_PATIENT_LINES,
    inbound_script_steps: scripts.INBOUND_SCRIPT_STEPS,
  };
}

module.exports = {
  lookupPatientAndAppointments,
  mintVoiceToken,
  getInboundCallContext,
  scripts,
};
