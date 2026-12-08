const config = require('./config');
const excel = require('./excel');
const {
  toMinutes,
  toHHMM,
  format12h,
  weekdayShort,
  isClosedDate,
  getNextBusinessDays,
  businessDaysBetween,
} = require('./schedule');

let slotSearchCounter = 0;

function getSlotSearchCount() {
  return slotSearchCounter;
}

function resetSlotSearchCount() {
  slotSearchCounter = 0;
}

function incrementSlotSearchCount() {
  slotSearchCounter += 1;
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

function getActivePreferences(providerId, weekday) {
  return excel
    .rows('provider_preference')
    .filter(
      (r) =>
        r.provider_id === providerId &&
        Boolean(r.active) &&
        (r.weekday === 'ALL' || r.weekday === weekday)
    )
    .map((r) => ({
      ...r,
      params: safeParseJson(r.params_json),
    }));
}

function matchesProdTarget(prod, params) {
  if (!prod || !params) return false;
  if (Array.isArray(params.codes) && params.codes.includes(prod.code)) return true;
  if (params.code && params.code === prod.code) return true;
  if (params.sedation && params.sedation === prod.sedation) return true;
  if (params.category) {
    const cat = String(params.category).toLowerCase();
    const prodCat = String(prod.category || '').toLowerCase();
    const prodName = String(prod.name || '').toLowerCase();
    if (cat === prodCat) return true;
    if (cat === 'extraction' && (prodCat === 'extraction' || prodName.includes('extraction'))) {
      // For "between my extractions", match extraction-category procedures (EXT, or BG/EXT_IMP if needed)
      return prodCat === 'extraction' || prod.code === 'EXT';
    }
    if (cat === 'bone_graft' && (prodCat === 'bone_graft' || prodName.includes('bone graft'))) {
      return true;
    }
    if (cat === 'sinus_lift' && (prodCat === 'sinus_lift' || prodName.includes('sinus'))) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates all 6 active provider_preference rule types for a candidate interval.
 * Returns { valid: boolean, failedRule?: object, reason?: string, rulesApplied: string[] }
 */
function evaluatePreferenceRules({
  providerId,
  practice,
  demoToday,
  date,
  weekday,
  startMin,
  endMin,
  operatoryId,
  prod,
  dayAppointments,
  activeRules,
}) {
  const rulesApplied = [];

  // Specific weekday block_window overrides ALL block_window for the same category
  const specificBlockWindows = activeRules.filter(
    (r) => r.rule_type === 'block_window' && r.weekday === weekday
  );

  for (const rule of activeRules) {
    const p = rule.params || {};

    if (rule.rule_type === 'block_window') {
      const targetCat = String(p.category || '').toLowerCase();
      if (targetCat && targetCat === String(prod.block_type || '').toLowerCase()) {
        if (
          rule.weekday === 'ALL' &&
          specificBlockWindows.some((sr) => String(sr.params?.category || '').toLowerCase() === targetCat)
        ) {
          continue; // Superseded by weekday-specific window (e.g., Tuesday consults 2:00 PM)
        }
        const winStart = toMinutes(p.start || '07:00');
        const winEnd = toMinutes(p.end || '16:30');
        if (startMin < winStart || endMin > winEnd) {
          return {
            valid: false,
            failedRule: rule,
            reason: rule.note || `${targetCat} allowed ${format12h(p.start)}–${format12h(p.end)}`,
            rulesApplied,
          };
        }
        rulesApplied.push(rule.note || `${targetCat} window ${format12h(p.start)}–${format12h(p.end)}`);
      }
    } else if (rule.rule_type === 'latest_start') {
      if (matchesProdTarget(prod, p)) {
        const cutoff = toMinutes(p.latest_start || '10:30');
        if (startMin > cutoff) {
          return {
            valid: false,
            failedRule: rule,
            reason: rule.note || `Must start no later than ${format12h(p.latest_start)}`,
            rulesApplied,
          };
        }
        rulesApplied.push(rule.note || `Starts by ${format12h(p.latest_start)}`);
      }
    } else if (rule.rule_type === 'gap_between') {
      const gapMins = Number(p.minutes || 15);
      const cat = String(p.category || 'extraction').toLowerCase();
      const appliesToCandidate =
        String(prod.category || '').toLowerCase() === cat ||
        (cat === 'extraction' && prod.code === 'EXT') ||
        (Array.isArray(p.codes) && p.codes.includes(prod.code));

      if (appliesToCandidate) {
        let gapRespected = true;
        let bumpedAfter = false;
        for (const appt of dayAppointments) {
          if (appt.provider_id !== providerId || appt.status === 'cancelled') continue;
          const apptCat = String(appt.category || '').toLowerCase();
          const apptMatches =
            apptCat === cat ||
            (cat === 'extraction' && appt.production_code === 'EXT') ||
            (Array.isArray(p.codes) && p.codes.includes(appt.production_code));
          if (!apptMatches) continue;

          const aStart = appt.start_min;
          const aEnd = appt.end_min;
          if (startMin < aEnd + gapMins && endMin + gapMins > aStart) {
            gapRespected = false;
            break;
          }
          if (startMin === aEnd + gapMins) {
            bumpedAfter = true;
          }
        }
        if (!gapRespected) {
          return {
            valid: false,
            failedRule: rule,
            reason: rule.note || `Requires ${gapMins}-minute gap between ${cat}s`,
            rulesApplied,
          };
        }
        rulesApplied.push(
          bumpedAfter
            ? `${gapMins}-min gap after prior ${cat}`
            : rule.note || `${gapMins}-min gap between ${cat}s`
        );
      }
    } else if (rule.rule_type === 'no_procedure_on_day') {
      const ruleDay = p.weekday || rule.weekday;
      if (ruleDay === 'ALL' || ruleDay === weekday) {
        if (matchesProdTarget(prod, p)) {
          return {
            valid: false,
            failedRule: rule,
            reason: rule.note || `No ${prod.name.toLowerCase()} on ${weekday}s`,
            rulesApplied,
          };
        }
      }
    } else if (rule.rule_type === 'short_notice_exclude') {
      const minBizDays = Number(p.business_days ?? config.shortNoticeBusinessDays);
      if (Boolean(prod.complex) && Boolean(p.complex !== false)) {
        const bizDiff = businessDaysBetween(practice, demoToday, date);
        if (bizDiff <= minBizDays) {
          return {
            valid: false,
            failedRule: rule,
            reason:
              rule.note ||
              `Complex procedure (${prod.name.toLowerCase()}) requires >${minBizDays} business days notice`,
            rulesApplied,
          };
        }
        rulesApplied.push(`>${minBizDays} business days prep window`);
      }
    } else if (rule.rule_type === 'max_overlap') {
      const targetBlock = String(p.block_type || 'surgery').toLowerCase();
      const maxRooms = Number(p.max_rooms || 2);
      if (String(prod.block_type || '').toLowerCase() === targetBlock) {
        for (let t = startMin; t < endMin; t += config.gridMinutes) {
          const activeOps = new Set([operatoryId]);
          for (const appt of dayAppointments) {
            if (appt.provider_id !== providerId || appt.status === 'cancelled') continue;
            if (String(appt.block_type || '').toLowerCase() !== targetBlock) continue;
            if (appt.start_min <= t && t < appt.end_min) {
              activeOps.add(appt.operatory_id);
            }
          }
          if (activeOps.size > maxRooms) {
            return {
              valid: false,
              failedRule: rule,
              reason: rule.note || `Exceeds max ${maxRooms} simultaneous ${targetBlock} rooms`,
              rulesApplied,
            };
          }
        }
        rulesApplied.push(`Within ${maxRooms}-room surgery concurrency`);
      }
    }
  }

  return { valid: true, rulesApplied: Array.from(new Set(rulesApplied)) };
}

function suggestSlots({
  provider_id,
  production_code,
  minutes,
  preferred_days = [],
  preferred_time = 'any',
  urgency = 'routine',
  countSearch = true,
}) {
  if (countSearch) incrementSlotSearchCount();

  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;
  const demoNowMin = toMinutes(config.demoNowTime || '08:00');

  const providers = excel.rows('provider');
  const provider = providers.find((p) => p.provider_id === provider_id) || providers[0];
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === provider.practice_id) || practices[0];
  const operatories = Object.fromEntries(
    excel
      .rows('operatory')
      .filter((o) => o.practice_id === practice.practice_id)
      .map((o) => [o.operatory_id, o])
  );

  const prodTypes = Object.fromEntries(excel.rows('production_type').map((pt) => [pt.code, pt]));
  const prod = prodTypes[production_code] || prodTypes.IMP || Object.values(prodTypes)[0];
  const duration = Number(minutes || prod.default_minutes || 30);

  const prefDaysSet = new Set(
    (Array.isArray(preferred_days)
      ? preferred_days
      : String(preferred_days || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
    ).map((d) => d.slice(0, 3))
  );
  const prefTimeNorm = String(preferred_time || 'any').toLowerCase();
  const urgencyNorm = String(urgency || 'routine').toLowerCase();

  const searchDates = getNextBusinessDays(practice, demoToday, config.slotFinderBusinessDays, true);
  const allTemplates = excel
    .rows('schedule_template')
    .filter((t) => t.provider_id === provider.provider_id);
  const allAppts = excel.rows('appointment').filter((a) => a.status !== 'cancelled');

  const candidates = [];

  searchDates.forEach((date, dayIndex) => {
    if (isClosedDate(practice, date).closed) return;
    const wd = weekdayShort(date);

    // Allowed template block types
    const allowedBlocks = new Set([prod.block_type]);
    if (urgencyNorm === 'emergency') {
      allowedBlocks.add('emergency');
      // Allow urgent visit in surgery/consult blocks if emergency code or surgical emergency
      if (prod.code === 'EMERG') {
        allowedBlocks.add('surgery');
      }
    }

    const dayTemplates = allTemplates.filter(
      (t) => t.weekday === wd && allowedBlocks.has(t.block_type)
    );
    if (dayTemplates.length === 0) return;

    const dayAppointments = allAppts
      .filter((a) => a.date === date)
      .map((a) => {
        const apProd = prodTypes[a.production_code] || {};
        const sMin = toMinutes(a.start);
        return {
          ...a,
          category: apProd.category || '',
          block_type: apProd.block_type || 'surgery',
          sedation: apProd.sedation || 'none',
          start_min: sMin,
          end_min: sMin + Number(a.minutes || 30),
        };
      });

    const activeRules = getActivePreferences(provider.provider_id, wd);

    for (const tpl of dayTemplates) {
      const blockStart = toMinutes(tpl.start);
      const blockEnd = toMinutes(tpl.end);

      for (let sMin = blockStart; sMin + duration <= blockEnd; sMin += config.gridMinutes) {
        const eMin = sMin + duration;

        // Not in the past relative to DEMO_TODAY 08:00 AM
        if (date === demoToday && sMin < demoNowMin) continue;

        // Check overlap with booked appointments in this (provider, operatory) column
        const roomOverlap = dayAppointments.some(
          (a) =>
            a.provider_id === provider.provider_id &&
            a.operatory_id === tpl.operatory_id &&
            sMin < a.end_min &&
            eMin > a.start_min
        );
        if (roomOverlap) continue;

        // Evaluate provider preference rules (skip surgery window mismatch when explicitly using an emergency block)
        const rulesToCheck =
          tpl.block_type === 'emergency'
            ? activeRules.filter((r) => r.rule_type !== 'block_window')
            : activeRules;

        const ruleEval = evaluatePreferenceRules({
          providerId: provider.provider_id,
          practice,
          demoToday,
          date,
          weekday: wd,
          startMin: sMin,
          endMin: eMin,
          operatoryId: tpl.operatory_id,
          prod,
          dayAppointments,
          activeRules: rulesToCheck,
        });

        if (!ruleEval.valid) continue;

        // Score per SPEC 4.2
        let score = 0;
        const whyParts = [];

        const dayMatched = prefDaysSet.has(wd);
        if (dayMatched) {
          score += config.slotScoring.preferredDay;
          whyParts.push(`Matches preferred ${wd}`);
        }

        const isMorning = sMin < 12 * 60;
        const timeMatched =
          (prefTimeNorm === 'morning' && isMorning) ||
          (prefTimeNorm === 'afternoon' && !isMorning);
        if (timeMatched) {
          score += config.slotScoring.preferredTime;
          whyParts.push(isMorning ? 'Morning window' : 'Afternoon window');
        }

        if (urgencyNorm === 'soon' || urgencyNorm === 'emergency') {
          const earliness = Math.max(
            0,
            ((config.slotFinderBusinessDays - 1 - dayIndex) /
              Math.max(1, config.slotFinderBusinessDays - 1)) *
              config.slotScoring.urgentMax
          );
          score += earliness;
          if (tpl.block_type === 'emergency') {
            score += 12; // Surface dedicated emergency block prominently for emergency requests
            whyParts.push('Dedicated daily emergency block');
          } else if (dayIndex <= 2) {
            whyParts.push('Earliest available opening');
          }
        } else {
          // Routine: +10 for dates 3 or more days out
          const calDaysOut = Math.round(
            (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${demoToday}T00:00:00Z`)) / 86400000
          );
          if (calDaysOut >= config.slotScoring.routineMinDaysOut) {
            score += config.slotScoring.routineBonus;
            whyParts.push('Routine lead time (3+ days out)');
          }
        }

        // Fit tightness: up to +5 when adjacent to block boundary or existing booking (avoids orphan 15m gaps)
        const roomDayAppts = dayAppointments.filter(
          (a) => a.provider_id === provider.provider_id && a.operatory_id === tpl.operatory_id
        );
        const prevBoundary = Math.max(
          blockStart,
          ...roomDayAppts.filter((a) => a.end_min <= sMin).map((a) => a.end_min)
        );
        const nextBoundary = Math.min(
          blockEnd,
          ...roomDayAppts.filter((a) => a.start_min >= eMin).map((a) => a.start_min)
        );
        const gapBefore = sMin - prevBoundary;
        const gapAfter = nextBoundary - eMin;

        // When a gap_between rule shifts the slot immediately after a prior procedure + buffer, treat that buffered start as cleanly abutting (no penalty)
        const bufferedStartMatch = ruleEval.rulesApplied.some((r) => r.includes('-min gap after prior'));
        let tightness = 0;
        if (gapBefore === 0 && gapAfter === 0) {
          tightness = 5;
          whyParts.push('Exact gap fit (zero fragmentation)');
        } else if (bufferedStartMatch) {
          tightness = 4.5;
          whyParts.push('Earliest post-buffer start');
        } else if (gapBefore === 0 || gapAfter === 0) {
          tightness = gapBefore === 15 || gapAfter === 15 ? 2 : 4;
          whyParts.push('Cleanly abuts adjacent block');
        } else if (gapBefore >= 30 && gapAfter >= 30) {
          tightness = 2;
        }
        score += tightness;

        // Surface key applied preference rules first (especially gap rules or Tuesday consult or IV cutoff) so they never get truncated!
        const priorityRuleTexts = ruleEval.rulesApplied.filter(
          (r) =>
            r.toLowerCase().includes('gap') ||
            r.toLowerCase().includes('between') ||
            r.includes('2:00 PM') ||
            r.includes('10:30 AM')
        );
        const orderedWhy = [
          ...priorityRuleTexts,
          ...whyParts,
          ...ruleEval.rulesApplied,
        ];

        const op = operatories[tpl.operatory_id] || { room_name: tpl.operatory_id };
        candidates.push({
          slot_key: `${date}_${toHHMM(sMin)}_${tpl.operatory_id}`,
          provider_id: provider.provider_id,
          provider_name: provider.display_name,
          practice_id: practice.practice_id,
          operatory_id: tpl.operatory_id,
          room_name: op.room_name,
          date,
          weekday: wd,
          start: toHHMM(sMin),
          end: toHHMM(eMin),
          start_12h: format12h(toHHMM(sMin)),
          end_12h: format12h(toHHMM(eMin)),
          minutes: duration,
          production_code: prod.code,
          production_name: prod.name,
          block_type: tpl.block_type,
          is_emergency_block: tpl.block_type === 'emergency',
          score: Number(score.toFixed(1)),
          rulesApplied: ruleEval.rulesApplied,
          why: Array.from(new Set(orderedWhy)).slice(0, 3).join(' · ') || `Valid ${tpl.block_type} block`,
        });
      }
    }
  });

  // Sort by score DESC, then earlier date, then earlier time, then Room 1 before Room 2
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.start !== b.start) return a.start.localeCompare(b.start);
    return a.operatory_id.localeCompare(b.operatory_id);
  });

  // Top 3 with different days when possible (SPEC 4.2)
  // Special care: if urgency === 'emergency' and an emergency block exists, ensure at least 1 emergency block is in top 3
  const picked = [];
  const usedDates = new Set();

  if (urgencyNorm === 'emergency') {
    const firstEmerg = candidates.find((c) => c.is_emergency_block);
    if (firstEmerg) {
      picked.push(firstEmerg);
      usedDates.add(firstEmerg.date);
    }
  }

  for (const cand of candidates) {
    if (picked.length >= 3) break;
    if (picked.some((p) => p.slot_key === cand.slot_key)) continue;
    if (!usedDates.has(cand.date)) {
      picked.push(cand);
      usedDates.add(cand.date);
    }
  }

  // Fill remaining up to 3 if fewer than 3 distinct dates had valid slots (allow different times on same date, avoiding overlapping identical time in another room unless needed)
  for (const cand of candidates) {
    if (picked.length >= 3) break;
    if (picked.some((p) => p.slot_key === cand.slot_key)) continue;
    if (picked.some((p) => p.date === cand.date && p.start === cand.start)) continue;
    picked.push(cand);
  }

  return {
    provider,
    production_type: prod,
    duration_minutes: duration,
    slots: picked,
    total_valid_evaluated: candidates.length,
  };
}

async function bookSlot({
  patient_id,
  patient_name,
  provider_id,
  operatory_id,
  date,
  start,
  minutes,
  production_code,
  source = 'slot finder',
}) {
  const prodTypes = Object.fromEntries(excel.rows('production_type').map((pt) => [pt.code, pt]));
  const prod = prodTypes[production_code];
  if (!prod) {
    const err = new Error(`Unknown production_code: ${production_code}`);
    err.statusCode = 400;
    throw err;
  }

  const dur = Number(minutes || prod.default_minutes || 30);
  const sMin = toMinutes(start);
  const eMin = sMin + dur;

  // Verify no room conflict in this provider's operatory
  const conflict = excel.findOne(
    'appointment',
    (a) =>
      a.status !== 'cancelled' &&
      a.date === date &&
      a.provider_id === provider_id &&
      a.operatory_id === operatory_id &&
      sMin < toMinutes(a.start) + Number(a.minutes) &&
      eMin > toMinutes(a.start)
  );
  if (conflict) {
    const err = new Error(`Selected slot conflicts with an existing appointment at ${conflict.start}.`);
    err.statusCode = 409;
    throw err;
  }

  let resolvedPatientId = patient_id;
  if (!resolvedPatientId && patient_name) {
    const norm = String(patient_name).trim().toLowerCase();
    const hit = excel.findOne(
      'patient',
      (p) => `${p.first_name} ${p.last_name}`.trim().toLowerCase() === norm
    );
    if (hit) resolvedPatientId = hit.patient_id;
  }
  if (!resolvedPatientId) {
    resolvedPatientId = 'PAT_024'; // Default walk-in / consult-room patient if unspecified
  }

  const allAppts = excel.rows('appointment');
  const nextId = `APT_BOOK_${String(allAppts.length + 1).padStart(4, '0')}`;
  const createdAt = new Date().toISOString();

  const newAppt = await excel.insert('appointment', {
    appointment_id: nextId,
    patient_id: resolvedPatientId,
    provider_id,
    operatory_id,
    date,
    start,
    minutes: dur,
    production_code,
    status: 'booked',
    source,
    created_at: createdAt,
  });

  await excel.insert('appointment_provider', {
    appointment_id: nextId,
    provider_id,
    role: 'primary_surgeon',
  });

  await excel.insert('audit_log', {
    at: createdAt,
    actor: 'coordinator',
    action: 'slot_booked',
    detail: `Booked ${production_code} (${dur}m) for ${resolvedPatientId} on ${date} ${start} in ${operatory_id} via ${source}`,
  });

  const pat = excel.findOne('patient', (p) => p.patient_id === resolvedPatientId);
  return {
    ...newAppt,
    patient_name: pat ? `${pat.first_name} ${pat.last_name}` : resolvedPatientId,
    production_name: prod.name,
  };
}

module.exports = {
  getSlotSearchCount,
  resetSlotSearchCount,
  getActivePreferences,
  evaluatePreferenceRules,
  suggestSlots,
  bookSlot,
};
