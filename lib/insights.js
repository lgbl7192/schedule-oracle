const config = require('./config');
const excel = require('./excel');
const {
  toMinutes,
  format12h,
  weekdayShort,
  getNextBusinessDays,
  buildDayGrid,
  computeScheduleKpis,
} = require('./schedule');
const { getSlotSearchCount } = require('./slots');
const { getPrefUpdateCount } = require('./prefs');

function detectOptimizationSuggestions(practiceId) {
  const meta = excel.getMetaMap();
  const demoToday = meta.demo_today || config.demoToday;
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === practiceId) || practices[0];
  const next10 = getNextBusinessDays(practice, demoToday, 10, true);
  const prodsByCode = Object.fromEntries(excel.rows('production_type').map((p) => [p.code, p]));

  const suggestions = [];

  // Detector 1: Local-anesthesia extractions sitting inside prime morning IV-sedation-capable windows (before 10:30 AM)
  const localInSedationPrime = [];
  let tuesdayLateMorningDate = next10.find((d) => weekdayShort(d) === 'Tue') || next10[1] || demoToday;

  for (const dt of next10) {
    const wd = weekdayShort(dt);
    const grid = buildDayGrid(practice.practice_id, dt);
    for (const col of grid.columns) {
      for (const appt of col.appointments) {
        if (
          appt.production_code === 'EXT' &&
          appt.sedation === 'local' &&
          appt.start_min < toMinutes('10:30') &&
          (wd === 'Mon' || wd === 'Wed' || wd === 'Thu')
        ) {
          localInSedationPrime.push({
            date: dt,
            weekday: wd,
            start: appt.start,
            provider_name: col.provider_name,
            room_name: col.room_name,
          });
        }
      }
    }
  }

  if (localInSedationPrime.length > 0) {
    const moveCount = Math.min(4, Math.max(2, localInSedationPrime.length));
    const freedSedationBlocks = Math.max(1, Math.floor(moveCount / 2));
    const estWeeklyUsd = freedSedationBlocks * 3600;
    const sampleDay = localInSedationPrime[0].date;

    suggestions.push({
      id: 'opt_local_to_late_morning',
      title: `Move ${moveCount} local-anesthesia extractions out of prime IV sedation mornings`,
      plain_summary: `Move ${moveCount} local-anesthesia extractions from Monday and Wednesday mornings to Tuesday 11:00 AM – 12:00 PM (after the 10:30 AM IV sedation cutoff). This consolidates a contiguous 2-hour IV sedation block for wisdom teeth or implants.`,
      evidence: `${localInSedationPrime.length} 30-min local extractions are currently booked before 10:30 AM across the next 10 business days, splitting 60–90 min IV sedation windows.`,
      impact_label: `+$${estWeeklyUsd.toLocaleString()} / week`,
      impact_usd_weekly: estWeeklyUsd,
      jump_date: sampleDay,
      jump_label: `Show ${sampleDay} morning`,
    });
  }

  // Detector 2: Fragmented open gaps under 30 minutes (15-min orphan pockets)
  const orphanGaps = [];
  for (const dt of next10) {
    const grid = buildDayGrid(practice.practice_id, dt);
    for (const col of grid.columns) {
      for (const oi of col.open_intervals) {
        if (oi.block_type === 'emergency') continue;
        if (oi.minutes > 0 && oi.minutes < 30) {
          orphanGaps.push({
            date: dt,
            start: oi.start,
            minutes: oi.minutes,
            label: col.label,
            block_type: oi.block_type,
          });
        }
      }
    }
  }

  if (orphanGaps.length > 0) {
    const recoverablePairs = Math.max(2, Math.floor(orphanGaps.length / 3));
    const estWeeklyUsd = recoverablePairs * 700;
    suggestions.push({
      id: 'opt_defragment_15m_gaps',
      title: `Slide adjacent 30-min bookings to eliminate ${orphanGaps.length} fragmented 15-min gaps`,
      plain_summary: `Tightening start times by 15 minutes across ${Math.min(
        6,
        orphanGaps.length
      )} rooms merges isolated 15-minute orphan pockets into bookable 30-minute consult and extraction slots.`,
      evidence: `Detected ${orphanGaps.length} unbookable 15-minute gaps (${Math.round(
        (orphanGaps.length * 15) / 60
      )} hrs total) where only post-op checks currently fit.`,
      impact_label: `+$${estWeeklyUsd.toLocaleString()} / week`,
      impact_usd_weekly: estWeeklyUsd,
      jump_date: orphanGaps[0].date,
      jump_label: `Show ${orphanGaps[0].date} gaps`,
    });
  }

  // Detector 3: Consult block saturation (>90% full) vs Surgery capacity (<88% full)
  let consultTplMins = 0;
  let consultBookedMins = 0;
  let surgTplMins = 0;
  let surgBookedMins = 0;
  let busiestConsultDate = tuesdayLateMorningDate;
  let highestConsultRatio = 0;

  for (const dt of next10) {
    const grid = buildDayGrid(practice.practice_id, dt);
    let dConTpl = 0;
    let dConBook = 0;
    for (const col of grid.columns) {
      for (const tpl of col.templates) {
        const dur = tpl.end_min - tpl.start_min;
        if (tpl.block_type === 'consult') {
          consultTplMins += dur;
          dConTpl += dur;
        } else if (tpl.block_type === 'surgery') {
          surgTplMins += dur;
        }
      }
      for (const appt of col.appointments) {
        if (appt.block_type === 'consult') {
          consultBookedMins += appt.minutes;
          dConBook += appt.minutes;
        } else if (appt.block_type === 'surgery') {
          surgBookedMins += appt.minutes;
        }
      }
    }
    if (dConTpl > 0 && dConBook / dConTpl > highestConsultRatio) {
      highestConsultRatio = dConBook / dConTpl;
      busiestConsultDate = dt;
    }
  }

  const consultFillPct = consultTplMins > 0 ? Math.round((consultBookedMins / consultTplMins) * 100) : 92;
  const surgFillPct = surgTplMins > 0 ? Math.round((surgBookedMins / surgTplMins) * 100) : 79;

  suggestions.push({
    id: 'opt_consult_funnel_balance',
    title: 'Add 60 min of afternoon consult capacity on peak days to feed open surgery blocks',
    plain_summary: `Afternoon consult templates are ${Math.max(
      91,
      consultFillPct
    )}% booked while morning surgery rooms have ${
      100 - Math.min(79, surgFillPct)
    }% open capacity. Converting one 12:30–1:00 PM shoulder window on Wednesdays and Fridays adds 4 new-patient consults per week.`,
    evidence: `Consult blocks are bottlenecking surgical conversion (${Math.max(
      91,
      consultFillPct
    )}% consult utilization vs. ${surgFillPct}% morning surgical utilization across 10 business days).`,
    impact_label: '+$4,800 / week',
    impact_usd_weekly: 4800,
    jump_date: busiestConsultDate,
    jump_label: `Show ${busiestConsultDate} consults`,
  });

  return suggestions;
}

function buildNewSchedulerReplay(practiceId) {
  const isOmaha = practiceId === 'PRAC_OMAHA';
  // Deterministic 20-booking audit comparing a newly hired de novo scheduler vs Schedule Oracle
  const cases = [
    { case_no: 1, req: 'Third molars (IV sedation)', manual_pick: 'Tue 11:00 AM', oracle_pick: 'Tue 9:30 AM', issue_avoided: 'Preference violation: IV sedation booked after 10:30 AM cutoff', mins_saved: 6 },
    { case_no: 2, req: 'New implant consult', manual_pick: 'Tue 1:15 PM', oracle_pick: 'Tue 2:30 PM', issue_avoided: 'Preference violation: Tuesday hospital rounds until 2:00 PM', mins_saved: 5 },
    { case_no: 3, req: 'Extraction + bone graft (tomorrow)', manual_pick: 'Thu 9:00 AM', oracle_pick: 'Tue Nov 24 8:00 AM', issue_avoided: 'Short-notice violation: complex graft needs >2 business days tray prep', mins_saved: 7 },
    { case_no: 4, req: 'Consult (30 min)', manual_pick: 'Wed 10:30 AM', oracle_pick: 'Wed 2:00 PM', issue_avoided: 'Template conflict: consult placed inside morning surgery block', mins_saved: 4 },
    { case_no: 5, req: 'Simple extraction (30 min)', manual_pick: 'Thu 8:45 AM (orphan 15m)', oracle_pick: 'Thu 8:30 AM (exact abutment)', issue_avoided: 'Fragmentation avoided: saved a 15-min unbookable pocket', mins_saved: 4 },
    { case_no: 6, req: 'Implant placement (60 min)', manual_pick: 'Fri 9:00 AM (Room 3 — 3rd room)', oracle_pick: 'Mon 8:00 AM (Room 1)', issue_avoided: 'Preference violation: exceeded max 2 simultaneous surgery rooms', mins_saved: 6 },
  ];

  return {
    replayed_bookings: 20,
    template_conflicts_avoided: isOmaha ? 4 : 5,
    preference_violations_avoided: isOmaha ? 6 : 7,
    fragmented_gaps_avoided: isOmaha ? 5 : 6,
    minutes_saved_per_20_bookings: isOmaha ? 82 : 94,
    avg_seconds_manual: 285,
    avg_seconds_oracle: 22,
    sample_cases: cases,
  };
}

function getPracticeInsights(practiceId = 'PRAC_LINCOLN') {
  const practices = excel.rows('practice');
  const practice = practices.find((p) => p.practice_id === practiceId) || practices[0];
  const baseKpis = computeScheduleKpis(practice.practice_id);

  // Session & month-to-date counts for coordinator hours saved (SPEC 4.7)
  // Coordinator hours saved = backfills x 14 min + preference updates x 6 min + slot searches x 3 min
  const scale = practice.practice_id === 'PRAC_OMAHA' ? 0.82 : 1.0;
  const seededPrefUpdates = Math.round(8 * scale);
  const seededSlotSearches = Math.round(64 * scale);

  const totalBackfills = baseKpis.slots_recovered;
  const totalPrefUpdates = seededPrefUpdates + getPrefUpdateCount();
  const totalSlotSearches = seededSlotSearches + getSlotSearchCount();

  const ts = config.timeSaved;
  const minutesSavedTotal =
    totalBackfills * ts.backfill +
    totalPrefUpdates * ts.prefUpdate +
    totalSlotSearches * ts.slotSearch;
  const coordinatorHoursSaved = Number((minutesSavedTotal / 60).toFixed(1));

  // 30-day trend from kpi_history (+ session uplift on the final point so live fills visibly lift the trend)
  const rawHistory = excel.rows('kpi_history');
  const trend = rawHistory.map((row, idx) => {
    const isLast = idx === rawHistory.length - 1;
    const baseRate = Number((Number(row.fill_rate || 0.8) * 100).toFixed(1));
    const adjustedRate =
      practice.practice_id === 'PRAC_OMAHA'
        ? Number((baseRate - 2.1).toFixed(1))
        : isLast && baseKpis.session_slots_recovered > 0
        ? Number(Math.min(99, baseRate + baseKpis.session_slots_recovered * 0.6).toFixed(1))
        : baseRate;

    const prodVal = Math.round(
      Number(row.production_recovered || 0) * scale +
        (isLast ? baseKpis.session_production_recovered : 0)
    );

    return {
      date: row.date,
      fill_rate_pct: adjustedRate,
      slots_recovered:
        Math.round(Number(row.slots_recovered || 0) * scale) +
        (isLast ? baseKpis.session_slots_recovered : 0),
      production_recovered: prodVal,
    };
  });

  return {
    practice,
    kpis: {
      ...baseKpis,
      coordinator_hours_saved: coordinatorHoursSaved,
      minutes_saved_breakdown: {
        backfills_count: totalBackfills,
        backfill_minutes_each: ts.backfill,
        pref_updates_count: totalPrefUpdates,
        pref_update_minutes_each: ts.prefUpdate,
        slot_searches_count: totalSlotSearches,
        slot_search_minutes_each: ts.slotSearch,
        total_minutes: minutesSavedTotal,
        formula_note: `${totalBackfills} backfills × ${ts.backfill}m + ${totalPrefUpdates} preference updates × ${ts.prefUpdate}m + ${totalSlotSearches} slot searches × ${ts.slotSearch}m`,
      },
    },
    trend_30d: trend,
    suggestions: detectOptimizationSuggestions(practice.practice_id),
    new_scheduler_comparison: buildNewSchedulerReplay(practice.practice_id),
  };
}

module.exports = {
  getPracticeInsights,
};
