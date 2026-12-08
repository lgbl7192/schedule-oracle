const excel = require('./excel');
const { format12h } = require('./schedule');
const { suggestSlots } = require('./slots');
const { callXaiRuleParser } = require('./llm');

let prefUpdateCounter = 0;

function getPrefUpdateCount() {
  return prefUpdateCounter;
}

function resetPrefUpdateCount() {
  prefUpdateCounter = 0;
}

const WEEKDAY_MAP = {
  mon: 'Mon',
  monday: 'Mon',
  mondays: 'Mon',
  tue: 'Tue',
  tues: 'Tue',
  tuesday: 'Tue',
  tuesdays: 'Tue',
  wed: 'Wed',
  weds: 'Wed',
  wednesday: 'Wed',
  wednesdays: 'Wed',
  thu: 'Thu',
  thur: 'Thu',
  thurs: 'Thu',
  thursday: 'Thu',
  thursdays: 'Thu',
  fri: 'Fri',
  friday: 'Fri',
  fridays: 'Fri',
};

const WEEKDAY_FULL = {
  Mon: 'Mondays',
  Tue: 'Tuesdays',
  Wed: 'Wednesdays',
  Thu: 'Thursdays',
  Fri: 'Fridays',
  ALL: 'All weekdays',
};

function extractWeekday(text) {
  const lower = String(text || '').toLowerCase();
  for (const [token, code] of Object.entries(WEEKDAY_MAP)) {
    const re = new RegExp(`\\b${token}\\b`, 'i');
    if (re.test(lower)) return code;
  }
  return null;
}

function normalizeProcedureTarget(text) {
  const lower = String(text || '').toLowerCase();
  if (lower.includes('bone graft') || lower.includes('graft')) {
    return {
      category: 'bone_graft',
      codes: ['BG'],
      label: 'bone grafts',
      sampleCode: 'BG',
    };
  }
  if (lower.includes('sinus')) {
    return {
      category: 'sinus_lift',
      codes: ['SIN'],
      label: 'sinus lifts',
      sampleCode: 'SIN',
    };
  }
  if (lower.includes('third molar') || lower.includes('wisdom') || lower.includes('iv sed') || lower.includes('sedation')) {
    return {
      category: 'third_molars',
      codes: ['TM_IV', 'SIN'],
      sedation: 'iv',
      label: 'IV sedation / third molar surgeries',
      sampleCode: 'TM_IV',
    };
  }
  if (lower.includes('immediate implant')) {
    return {
      category: 'implant',
      codes: ['EXT_IMP'],
      label: 'immediate implants',
      sampleCode: 'EXT_IMP',
    };
  }
  if (lower.includes('implant')) {
    return {
      category: 'implant',
      codes: ['IMP', 'EXT_IMP'],
      label: 'implants',
      sampleCode: 'IMP',
    };
  }
  if (lower.includes('consult')) {
    return {
      category: 'consult',
      codes: ['CON'],
      label: 'consults',
      sampleCode: 'CON',
    };
  }
  // Default extraction
  return {
    category: 'extraction',
    codes: ['EXT'],
    label: 'extractions',
    sampleCode: 'EXT',
  };
}

function parseTimeToken(rawTime, defaultMeridiem = 'am') {
  const s = String(rawTime || '').trim().toLowerCase();
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/i);
  if (!m) return '12:00';
  let h = Number(m[1]);
  const mins = m[2] ? Number(m[2]) : 0;
  const mer = m[3] ? (m[3].startsWith('p') ? 'pm' : 'am') : defaultMeridiem;
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function safeParseJson(str) {
  if (!str) return {};
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch (_) {
    return {};
  }
}

function describeRulePlain(rule) {
  if (rule.note && rule.note.trim()) return rule.note.trim();
  const p = safeParseJson(rule.params_json || rule.params);
  const dayLabel = WEEKDAY_FULL[rule.weekday] || rule.weekday;

  switch (rule.rule_type) {
    case 'block_window':
      return `${p.category === 'consult' ? 'Consults' : 'Surgeries'} run ${format12h(
        p.start
      )} to ${format12h(p.end)} (${dayLabel})`;
    case 'latest_start':
      return `${p.sedation === 'iv' ? 'IV sedation procedures' : 'Selected procedures'} start no later than ${format12h(
        p.latest_start
      )}`;
    case 'gap_between':
      return `Keep ${p.minutes} minutes between ${p.category}s`;
    case 'no_procedure_on_day':
      return `No ${(p.category || 'selected procedure').replace('_', ' ')}s on ${
        WEEKDAY_FULL[p.weekday || rule.weekday] || rule.weekday
      }`;
    case 'short_notice_exclude':
      return `Complex procedures require >${p.business_days || 2} business days notice`;
    case 'max_overlap':
      return `At most ${p.max_rooms || 2} ${p.block_type || 'surgery'} rooms at once`;
    default:
      return `${rule.rule_type} (${dayLabel})`;
  }
}

function queryPreferences(providerId, weekday) {
  const allRows = excel
    .rows('provider_preference')
    .filter((r) => r.provider_id === providerId);

  const filtered = weekday
    ? allRows.filter(
        (r) =>
          Boolean(r.active) &&
          (r.weekday === 'ALL' || r.weekday.toLowerCase() === String(weekday).slice(0, 3).toLowerCase())
      )
    : allRows;

  // If querying a specific day (e.g. Tue) and there's a weekday-specific block_window, annotate clearly
  const enriched = filtered.map((r) => ({
    ...r,
    params: safeParseJson(r.params_json),
    sentence: describeRulePlain(r),
  }));

  return enriched;
}

function patternParsePreference(text) {
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase();
  const day = extractWeekday(clean);

  // 1. Query: "What are my preferences on Tuesday?" or "Show my rules..."
  if (
    lower.startsWith('what') ||
    lower.startsWith('show') ||
    lower.startsWith('list') ||
    lower.includes('what are my preferences') ||
    (lower.endsWith('?') && lower.includes('preference'))
  ) {
    return {
      intent: 'query',
      weekday: day || 'ALL',
      rule: null,
      parser_mode: 'pattern',
    };
  }

  // 2. Gap between: "Moving forward I need 15 minutes between my extractions" / "15m breather btwn simple exts"
  const gapMatch = clean.match(/(\d+)\s*(?:min|mins|minute|minutes|m)\b.*?\b(?:between|btwn|after)\b/i);
  if (gapMatch) {
    const mins = Number(gapMatch[1]);
    const target = normalizeProcedureTarget(clean);
    return {
      intent: 'add_rule',
      weekday: day || 'ALL',
      rule: {
        rule_type: 'gap_between',
        weekday: day || 'ALL',
        params: {
          category: target.category,
          codes: target.codes,
          minutes: mins,
        },
        note: `Require ${mins} minutes between ${target.label}`,
      },
      parser_mode: 'pattern',
    };
  }

  // 3. Feedback form: "The tool put a bone graft on a Friday. I don't want that."
  if (
    (lower.includes("don't want") ||
      lower.includes('do not want') ||
      lower.includes('never put') ||
      lower.includes('stop putting')) &&
    day
  ) {
    const target = normalizeProcedureTarget(clean);
    return {
      intent: 'feedback',
      weekday: day,
      rule: {
        rule_type: 'no_procedure_on_day',
        weekday: day,
        params: {
          category: target.category,
          codes: target.codes,
          weekday: day,
        },
        note: `No ${target.label} on ${WEEKDAY_FULL[day] || `${day}s`}`,
      },
      parser_mode: 'pattern',
    };
  }

  // 4. Direct day exclusion: "No <procedure> on <weekday>(s)"
  if ((lower.startsWith('no ') || lower.includes(' no ')) && day && !lower.includes('after') && !lower.includes('biz day')) {
    const target = normalizeProcedureTarget(clean);
    return {
      intent: 'add_rule',
      weekday: day,
      rule: {
        rule_type: 'no_procedure_on_day',
        weekday: day,
        params: {
          category: target.category,
          codes: target.codes,
          weekday: day,
        },
        note: `No ${target.label} on ${WEEKDAY_FULL[day] || `${day}s`}`,
      },
      parser_mode: 'pattern',
    };
  }

  // 5. Latest start / cutoff: "Surgeries only before 11:30" or "no sed after 1030" or "cut off 11am"
  const beforeMatch = clean.match(
    /(?:before|no later than|after|cut\s*off|latest start)\s*(\d{1,2}(?::?\d{2})?\s*(?:am|pm|a|p)?)/i
  );
  if (beforeMatch) {
    let rawT = beforeMatch[1].trim();
    // Handle "1030" -> "10:30"
    if (/^\d{4}$/.test(rawT)) {
      rawT = `${rawT.slice(0, 2)}:${rawT.slice(2)}`;
    }
    const hhmm = parseTimeToken(rawT, 'am');
    if (lower.startsWith('surger')) {
      return {
        intent: 'add_rule',
        weekday: day || 'ALL',
        rule: {
          rule_type: 'block_window',
          weekday: day || 'ALL',
          params: {
            category: 'surgery',
            start: '07:00',
            end: hhmm,
          },
          note: `Surgeries only before ${format12h(hhmm)}`,
        },
        parser_mode: 'pattern',
      };
    }
    const target = normalizeProcedureTarget(clean);
    return {
      intent: 'add_rule',
      weekday: day || 'ALL',
      rule: {
        rule_type: 'latest_start',
        weekday: day || 'ALL',
        params: {
          ...(target.sedation ? { sedation: target.sedation } : {}),
          codes: target.codes,
          latest_start: hhmm,
        },
        note: `${target.sedation === 'iv' ? 'IV sedation procedures' : target.label} start no later than ${format12h(
          hhmm
        )}`,
      },
      parser_mode: 'pattern',
    };
  }

  // 6. Short notice complex
  const noticeMatch = clean.match(/(\d+)\s*(?:biz|business|d|day)/i);
  if (noticeMatch && (lower.includes('graft') || lower.includes('complex') || lower.includes('last min'))) {
    const days = Number(noticeMatch[1]);
    return {
      intent: 'add_rule',
      weekday: 'ALL',
      rule: {
        rule_type: 'short_notice_exclude',
        weekday: 'ALL',
        params: { complex: true, business_days: days },
        note: `Complex grafting/sinus procedures require >${days} business days notice`,
      },
      parser_mode: 'pattern',
    };
  }

  // 7. Max overlap rooms
  const roomMatch = clean.match(/max\s*(\d+)\s*(?:surg\w*\s*)?rooms/i);
  if (roomMatch) {
    const maxRooms = Number(roomMatch[1]);
    return {
      intent: 'add_rule',
      weekday: 'ALL',
      rule: {
        rule_type: 'max_overlap',
        weekday: 'ALL',
        params: { block_type: 'surgery', max_rooms: maxRooms },
        note: `At most ${maxRooms} surgery rooms running simultaneously`,
      },
      parser_mode: 'pattern',
    };
  }

  // 8. Consult / surgery window ("Tues consults 2p", "Surg mornings ONLY 7-12", "Consults 1pm-4:30pm")
  if (lower.includes('consult') && lower.includes('2p')) {
    return {
      intent: 'add_rule',
      weekday: day || 'Tue',
      rule: {
        rule_type: 'block_window',
        weekday: day || 'Tue',
        params: { category: 'consult', start: '14:00', end: '16:30' },
        note: `Consults start at 2:00 PM on ${WEEKDAY_FULL[day || 'Tue']}`,
      },
      parser_mode: 'pattern',
    };
  }
  if (lower.includes('surg') && lower.includes('7') && lower.includes('12')) {
    return {
      intent: 'add_rule',
      weekday: 'ALL',
      rule: {
        rule_type: 'block_window',
        weekday: 'ALL',
        params: { category: 'surgery', start: '07:00', end: '12:00' },
        note: 'Surgery blocks run 7:00 AM to 12:00 PM',
      },
      parser_mode: 'pattern',
    };
  }
  if (lower.includes('consult') && lower.includes('1p')) {
    return {
      intent: 'add_rule',
      weekday: 'ALL',
      rule: {
        rule_type: 'block_window',
        weekday: 'ALL',
        params: { category: 'consult', start: '13:00', end: '16:30' },
        note: 'Consults run 1:00 PM to 4:30 PM',
      },
      parser_mode: 'pattern',
    };
  }

  // Fallback structured parse
  const fallbackTarget = normalizeProcedureTarget(clean);
  return {
    intent: 'add_rule',
    weekday: day || 'ALL',
    rule: {
      rule_type: 'no_procedure_on_day',
      weekday: day || 'Fri',
      params: {
        category: fallbackTarget.category,
        codes: fallbackTarget.codes,
        weekday: day || 'Fri',
      },
      note: clean,
    },
    parser_mode: 'pattern',
  };
}

function buildSampleRequestForRule(providerId, rule) {
  const p = rule?.params || {};
  if (rule?.rule_type === 'gap_between') {
    const code = (Array.isArray(p.codes) && p.codes[0]) || 'EXT';
    return {
      label: 'Simple extraction · Thursday morning',
      request: {
        provider_id: providerId,
        production_code: code,
        preferred_days: ['Thu'],
        preferred_time: 'morning',
        urgency: 'soon',
        countSearch: false,
      },
    };
  }
  if (rule?.rule_type === 'no_procedure_on_day') {
    const wd = p.weekday || rule.weekday || 'Fri';
    const code = (Array.isArray(p.codes) && p.codes[0]) || 'BG';
    const prod = excel.findOne('production_type', (pt) => pt.code === code);
    return {
      label: `${prod?.name || code} · ${WEEKDAY_FULL[wd] || wd}`,
      request: {
        provider_id: providerId,
        production_code: code,
        preferred_days: [wd],
        preferred_time: 'morning',
        urgency: 'routine',
        countSearch: false,
      },
    };
  }
  if (rule?.rule_type === 'latest_start') {
    const code = (Array.isArray(p.codes) && p.codes[0]) || 'TM_IV';
    return {
      label: 'Third molars with IV sedation · Morning',
      request: {
        provider_id: providerId,
        production_code: code,
        preferred_days: ['Tue', 'Thu'],
        preferred_time: 'morning',
        urgency: 'routine',
        countSearch: false,
      },
    };
  }
  return {
    label: 'Simple extraction · Thursday morning',
    request: {
      provider_id: providerId,
      production_code: 'EXT',
      preferred_days: ['Thu'],
      preferred_time: 'morning',
      urgency: 'soon',
      countSearch: false,
    },
  };
}

async function parsePreferenceInput({ provider_id = 'PROV_PILOT', text = '' }) {
  const llmParsed = await callXaiRuleParser(text);
  const parsed = llmParsed || patternParsePreference(text);

  if (parsed.intent === 'query') {
    const matchingRules = queryPreferences(
      provider_id,
      parsed.weekday === 'ALL' ? undefined : parsed.weekday
    ).filter((r) => Boolean(r.active));

    return {
      ...parsed,
      provider_id,
      rules: matchingRules,
      reply:
        matchingRules.length > 0
          ? `Active preferences for ${
              parsed.weekday === 'ALL' ? 'all weekdays' : WEEKDAY_FULL[parsed.weekday] || parsed.weekday
            }:`
          : 'No active preference rules found for that selection.',
    };
  }

  // Compute current "before" top-3 preview for this rule's sample scenario so saving can display exact Before vs After
  const sample = buildSampleRequestForRule(provider_id, parsed.rule);
  const beforeSuggest = suggestSlots(sample.request);

  return {
    ...parsed,
    provider_id,
    sample_label: sample.label,
    sample_request: sample.request,
    before_slots: beforeSuggest.slots,
  };
}

async function savePreferenceRule({
  provider_id = 'PROV_PILOT',
  rule_type,
  weekday = 'ALL',
  params = {},
  note = '',
  source = 'assistant',
}) {
  if (!rule_type) {
    const err = new Error('rule_type is required to save a preference rule.');
    err.statusCode = 400;
    throw err;
  }

  const ruleObj = { rule_type, weekday, params, note };
  const sample = buildSampleRequestForRule(provider_id, ruleObj);
  const beforeSlots = suggestSlots(sample.request).slots;

  const existing = excel.rows('provider_preference');
  const nextId = `PREF_${String(existing.length + 1).padStart(3, '0')}`;
  const now = new Date().toISOString();

  const saved = await excel.insert('provider_preference', {
    pref_id: nextId,
    provider_id,
    rule_type,
    params_json: typeof params === 'string' ? params : JSON.stringify(params),
    weekday: weekday || 'ALL',
    active: true,
    source,
    created_at: now,
    note: note || describeRulePlain({ rule_type, weekday, params }),
  });

  prefUpdateCounter += 1;

  await excel.insert('audit_log', {
    at: now,
    actor: 'surgeon',
    action: 'preference_saved',
    detail: `Saved ${nextId} (${rule_type}, ${weekday}) via ${source}: ${saved.note}`,
  });

  const afterSlots = suggestSlots(sample.request).slots;

  return {
    preference: {
      ...saved,
      params: safeParseJson(saved.params_json),
      sentence: describeRulePlain(saved),
    },
    comparison: {
      sample_label: sample.label,
      before_slots: beforeSlots,
      after_slots: afterSlots,
    },
  };
}

async function togglePreferenceActive(prefId, active) {
  const updated = await excel.update(
    'provider_preference',
    (r) => r.pref_id === prefId,
    { active: Boolean(active) }
  );
  if (updated.length === 0) {
    const err = new Error(`Preference not found: ${prefId}`);
    err.statusCode = 404;
    throw err;
  }
  return updated[0];
}

function previewRawExcelImport() {
  const rawRows = excel.rows('pref_excel_raw');
  const providers = excel.rows('provider');

  return rawRows.map((row) => {
    const provMatch =
      providers.find((p) => p.display_name.toLowerCase() === String(row.provider).toLowerCase()) ||
      providers.find((p) =>
        String(row.provider)
          .toLowerCase()
          .includes(p.display_name.replace(/^Dr\.\s*/i, '').toLowerCase())
      ) ||
      providers[0];

    const parsed = patternParsePreference(row.raw_text);
    const rule = parsed.rule || {
      rule_type: 'note',
      weekday: 'ALL',
      params: {},
      note: row.raw_text,
    };

    return {
      row: row.row,
      location: row.location,
      provider_name: row.provider,
      provider_id: provMatch.provider_id,
      raw_text: row.raw_text,
      mapped_rule_type: rule.rule_type,
      mapped_weekday: rule.weekday || 'ALL',
      mapped_params: rule.params || {},
      mapped_summary: rule.note || describeRulePlain(rule),
    };
  });
}

module.exports = {
  getPrefUpdateCount,
  resetPrefUpdateCount,
  describeRulePlain,
  queryPreferences,
  patternParsePreference,
  parsePreferenceInput,
  savePreferenceRule,
  togglePreferenceActive,
  previewRawExcelImport,
};
