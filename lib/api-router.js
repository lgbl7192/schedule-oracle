const config = require('./config');
const excel = require('./excel');
const schedule = require('./schedule');
const slots = require('./slots');
const backfill = require('./backfill');
const outreach = require('./outreach');
const prefs = require('./prefs');
const voice = require('./voice');
const insights = require('./insights');

function resolveEffectiveVoiceMode() {
  const override = excel.getVoiceModeOverride();
  const configured = override || config.voiceMode || 'auto';
  const hasKey = Boolean(config.xaiApiKey && config.xaiApiKey.length > 0);
  if (configured === 'scripted') {
    return { mode: 'scripted', configured, has_key: hasKey };
  }
  if (configured === 'live') {
    return { mode: 'live', configured, has_key: hasKey };
  }
  return {
    mode: hasKey ? 'live' : 'scripted',
    configured: 'auto',
    has_key: hasKey,
  };
}

function checkSameOriginCsrf({ method, originHeader, hostHeader, secFetchSite }) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return;

  const site = String(secFetchSite || '').toLowerCase();
  if (site === 'same-origin') return;
  // same-site is refused too: sibling apps share the parent domain.
  if (site === 'cross-site' || site === 'same-site') {
    const err = new Error('Cross-site request blocked.');
    err.statusCode = 403;
    throw err;
  }

  // Without Sec-Fetch-Site, compare Origin against every host the request was addressed to;
  // behind the hosting proxy, Host can be an internal deployment host.
  if (originHeader && hostHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      const expectedHosts = (Array.isArray(hostHeader) ? hostHeader : [hostHeader])
        .flatMap((h) => String(h || '').split(','))
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      if (expectedHosts.length > 0 && !expectedHosts.includes(originHost)) {
        const err = new Error('Origin mismatch.');
        err.statusCode = 403;
        throw err;
      }
    } catch (e) {
      if (e.statusCode) throw e;
      const err = new Error('Malformed Origin header.');
      err.statusCode = 403;
      throw err;
    }
  }
}

/**
 * Dispatches any /api/* request and returns { status, body }.
 */
async function dispatchApiRequest({ method, pathname, query = {}, body = {} }) {
  const m = String(method || 'GET').toUpperCase();
  const cleanPath = String(pathname || '/').replace(/\/+$/, '') || '/';

  if (m === 'GET' && cleanPath === '/api/health') {
    return { status: 200, body: { ok: true } };
  }

  if (m === 'GET' && cleanPath === '/api/meta') {
    const meta = excel.getMetaMap();
    const practices = excel.rows('practice');
    const providers = excel.rows('provider');
    const operatories = excel.rows('operatory');
    const productionTypes = excel.rows('production_type');
    const pilotPractice =
      practices.find((p) => p.practice_id === (meta.pilot_practice_id || 'PRAC_LINCOLN')) || practices[0];
    const pilotProvider =
      providers.find((p) => p.provider_id === (meta.pilot_provider_id || 'PROV_PILOT')) || providers[0];

    return {
      status: 200,
      body: {
        demo_today: meta.demo_today || config.demoToday,
        seed_time: meta.seed_time || '',
        data_as_of: meta.data_as_of || 'Nov 17, 11:40 PM',
        pilot_practice: pilotPractice,
        pilot_provider: pilotProvider,
        practices,
        providers,
        operatories,
        production_types: productionTypes,
        voice: resolveEffectiveVoiceMode(),
      },
    };
  }

  if (m === 'GET' && cleanPath === '/api/practices') {
    const practices = excel.rows('practice');
    const providers = excel.rows('provider');
    const operatories = excel.rows('operatory');
    const payload = practices.map((prac) => ({
      ...prac,
      providers: providers.filter((p) => p.practice_id === prac.practice_id),
      operatories: operatories.filter((o) => o.practice_id === prac.practice_id),
      summary_kpis: schedule.computeScheduleKpis(prac.practice_id),
    }));
    return { status: 200, body: { practices: payload } };
  }

  if (m === 'GET' && cleanPath === '/api/voice/mode') {
    return { status: 200, body: resolveEffectiveVoiceMode() };
  }

  if (m === 'POST' && cleanPath === '/api/voice/mode') {
    const next = body?.mode ? String(body.mode).toLowerCase() : null;
    if (next === 'live' || next === 'scripted' || next === 'auto') {
      await excel.setVoiceModeOverride(next === 'auto' ? null : next);
    } else {
      await excel.setVoiceModeOverride(null);
    }
    return { status: 200, body: resolveEffectiveVoiceMode() };
  }

  if (m === 'POST' && cleanPath === '/api/voice/token') {
    const tokenPayload = await voice.mintVoiceToken(resolveEffectiveVoiceMode);
    return { status: 200, body: tokenPayload };
  }

  if (m === 'GET' && cleanPath === '/api/voice/context') {
    return { status: 200, body: voice.getInboundCallContext() };
  }

  if (m === 'GET' && cleanPath === '/api/appointments/lookup') {
    return { status: 200, body: voice.lookupPatientAndAppointments(query.patient_name || '') };
  }

  if (m === 'GET' && cleanPath === '/api/schedule') {
    const practiceId = query.practice || 'PRAC_LINCOLN';
    const date = query.date || excel.getMetaMap().demo_today || config.demoToday;
    const view = query.view === 'week' ? 'week' : 'day';
    return { status: 200, body: schedule.getSchedulePayload({ practiceId, date, view }) };
  }

  // POST /api/appointments/:id/cancel
  const apptCancelMatch = cleanPath.match(/^\/api\/appointments\/([^/]+)\/cancel$/);
  if (m === 'POST' && apptCancelMatch) {
    const apptId = decodeURIComponent(apptCancelMatch[1]);
    const reason = body?.reason ? String(body.reason).slice(0, 200) : 'patient request';
    const result = await backfill.cancelAppointmentAndCreateOpenSlot(apptId, reason);
    return { status: 200, body: result };
  }

  // PATCH /api/appointments/:id
  const apptPatchMatch = cleanPath.match(/^\/api\/appointments\/([^/]+)$/);
  if (m === 'PATCH' && apptPatchMatch && apptPatchMatch[1] !== 'lookup') {
    const apptId = decodeURIComponent(apptPatchMatch[1]);
    const updated = await schedule.updateAppointment(apptId, body || {});
    return { status: 200, body: { appointment: updated } };
  }

  if (m === 'GET' && cleanPath === '/api/open-slots') {
    return { status: 200, body: { slots: backfill.listOpenSlots(query.practice || undefined) } };
  }

  const backfillMatch = cleanPath.match(/^\/api\/backfill\/([^/]+)$/);
  if (m === 'GET' && backfillMatch) {
    const slotId = decodeURIComponent(backfillMatch[1]);
    return { status: 200, body: backfill.getBackfillForSlot(slotId, query.tierOrder || undefined) };
  }

  if (m === 'POST' && cleanPath === '/api/outreach/approve') {
    return { status: 200, body: await outreach.approveOutreach(body || {}) };
  }

  if (m === 'POST' && cleanPath === '/api/outreach/run') {
    return { status: 200, body: await outreach.runOutreach(body || {}) };
  }

  if (m === 'POST' && cleanPath === '/api/outreach/outcome') {
    return { status: 200, body: await outreach.logLiveOutreachOutcome(body || {}) };
  }

  const outreachGetMatch = cleanPath.match(/^\/api\/outreach\/([^/]+)$/);
  if (m === 'GET' && outreachGetMatch) {
    const approvalId = decodeURIComponent(outreachGetMatch[1]);
    return { status: 200, body: outreach.getOutreachStatus(approvalId) };
  }

  if (m === 'GET' && cleanPath === '/api/prefs') {
    const providerId = query.provider || 'PROV_PILOT';
    const weekday = query.weekday || undefined;
    const rules = prefs.queryPreferences(providerId, weekday);
    return { status: 200, body: { provider_id: providerId, weekday: weekday || 'ALL', rules } };
  }

  if (m === 'POST' && cleanPath === '/api/prefs/parse') {
    return { status: 200, body: await prefs.parsePreferenceInput(body || {}) };
  }

  if (m === 'POST' && cleanPath === '/api/prefs') {
    return { status: 200, body: await prefs.savePreferenceRule(body || {}) };
  }

  if (m === 'POST' && cleanPath === '/api/prefs/import') {
    const mappings = prefs.previewRawExcelImport();
    return { status: 200, body: { count: mappings.length, mappings } };
  }

  const prefPatchMatch = cleanPath.match(/^\/api\/prefs\/([^/]+)$/);
  if (m === 'PATCH' && prefPatchMatch && prefPatchMatch[1] !== 'parse' && prefPatchMatch[1] !== 'import') {
    const prefId = decodeURIComponent(prefPatchMatch[1]);
    const updated = await prefs.togglePreferenceActive(prefId, body?.active);
    return { status: 200, body: { preference: updated } };
  }

  if (m === 'GET' && cleanPath === '/api/insights') {
    return { status: 200, body: insights.getPracticeInsights(query.practice || 'PRAC_LINCOLN') };
  }

  if (m === 'GET' && cleanPath === '/api/patients') {
    return {
      status: 200,
      body: {
        patients: excel.rows('patient'),
        consult_summaries: excel.rows('consult_summary'),
      },
    };
  }

  if (m === 'POST' && cleanPath === '/api/slots/suggest') {
    return { status: 200, body: slots.suggestSlots(body || {}) };
  }

  if (m === 'POST' && cleanPath === '/api/slots/book') {
    const booked = await slots.bookSlot(body || {});
    return { status: 200, body: { appointment: booked } };
  }

  if (m === 'POST' && cleanPath === '/api/reset') {
    const snapshot = body?.snapshot ? String(body.snapshot) : undefined;
    await excel.reset(snapshot);
    slots.resetSlotSearchCount();
    prefs.resetPrefUpdateCount();
    return {
      status: 200,
      body: {
        ok: true,
        snapshot: snapshot || 'seed',
        demo_today: excel.getMetaMap().demo_today || config.demoToday,
      },
    };
  }

  const notFound = new Error(`Route not found: ${m} ${cleanPath}`);
  notFound.statusCode = 404;
  throw notFound;
}

module.exports = {
  resolveEffectiveVoiceMode,
  checkSameOriginCsrf,
  dispatchApiRequest,
};
