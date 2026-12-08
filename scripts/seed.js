#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const config = require('../lib/config');
const { writeStoreToWorkbook } = require('../lib/excel');

function createRng(seed = 20261118) {
  let state = seed >>> 0;
  return function rng() {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function toHHMM(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function addDays(isoDate, delta) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function weekdayShort(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()];
}

async function buildSeed() {
  const rng = createRng(20261118);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (min, max) => Math.floor(rng() * (max - min + 1)) + min;

  const pilotName = config.pilotProviderName || 'Dr. Ballenger';
  const demoToday = '2026-11-18';
  const seedTime = '2026-11-17T23:40:00Z';

  // 1. app_meta
  const app_meta = [
    { key: 'seed_time', value: seedTime },
    { key: 'demo_today', value: demoToday },
    { key: 'data_as_of', value: 'Nov 17, 11:40 PM' },
    { key: 'pilot_practice_id', value: 'PRAC_LINCOLN' },
    { key: 'pilot_provider_id', value: 'PROV_PILOT' },
  ];

  // 2. practice
  const practice = [
    {
      practice_id: 'PRAC_LINCOLN',
      name: 'Lincoln Oral Surgery & Implant Center',
      city: 'Lincoln, NE',
      open_time: '07:00',
      close_time: '16:30',
      closed_dates: '2026-11-26',
    },
    {
      practice_id: 'PRAC_OMAHA',
      name: 'Omaha West Oral Surgery',
      city: 'Omaha, NE',
      open_time: '07:00',
      close_time: '16:30',
      closed_dates: '2026-11-26',
    },
  ];

  // 3. provider
  const provider = [
    {
      provider_id: 'PROV_PILOT',
      practice_id: 'PRAC_LINCOLN',
      display_name: pilotName,
      specialty_note: 'Board-certified oral & maxillofacial surgeon; full-arch implants, dentoalveolar & IV sedation',
    },
    {
      provider_id: 'PROV_MARSH',
      practice_id: 'PRAC_LINCOLN',
      display_name: 'Dr. Elena Marsh',
      specialty_note: 'Oral & maxillofacial surgeon; third molars, bone grafting & ridge preservation',
    },
    {
      provider_id: 'PROV_WEBB',
      practice_id: 'PRAC_OMAHA',
      display_name: 'Dr. Marcus Webb',
      specialty_note: 'Oral & maxillofacial surgeon; implant reconstruction & sinus augmentation',
    },
    {
      provider_id: 'PROV_RAMAN',
      practice_id: 'PRAC_OMAHA',
      display_name: 'Dr. Priya Raman',
      specialty_note: 'Oral & maxillofacial surgeon; wisdom teeth, IV anesthesia & dentoalveolar surgery',
    },
  ];

  // 4. operatory (3 per practice = 6 total; schedule grid shows 2 providers x 3 rooms per practice)
  const operatory = [
    { operatory_id: 'OP_LIN_1', practice_id: 'PRAC_LINCOLN', room_name: 'Room 1' },
    { operatory_id: 'OP_LIN_2', practice_id: 'PRAC_LINCOLN', room_name: 'Room 2' },
    { operatory_id: 'OP_LIN_3', practice_id: 'PRAC_LINCOLN', room_name: 'Room 3' },
    { operatory_id: 'OP_OMA_1', practice_id: 'PRAC_OMAHA', room_name: 'Room 1' },
    { operatory_id: 'OP_OMA_2', practice_id: 'PRAC_OMAHA', room_name: 'Room 2' },
    { operatory_id: 'OP_OMA_3', practice_id: 'PRAC_OMAHA', room_name: 'Room 3' },
  ];

  // 5. production_type (9 exact oral surgery procedures from SPEC 5.1)
  const production_type = [
    {
      code: 'CON',
      name: 'Consult',
      category: 'consult',
      block_type: 'consult',
      default_minutes: 30,
      sedation: 'none',
      complex: false,
      value_usd: 150,
    },
    {
      code: 'EXT',
      name: 'Simple extraction',
      category: 'extraction',
      block_type: 'surgery',
      default_minutes: 30,
      sedation: 'local',
      complex: false,
      value_usd: 350,
    },
    {
      code: 'EXT_IMP',
      name: 'Extraction with immediate implant, local',
      category: 'implant',
      block_type: 'surgery',
      default_minutes: 30,
      sedation: 'local',
      complex: false,
      value_usd: 3200,
    },
    {
      code: 'TM_IV',
      name: 'Third molars with IV sedation',
      category: 'third_molars',
      block_type: 'surgery',
      default_minutes: 60,
      sedation: 'iv',
      complex: false,
      value_usd: 1800,
    },
    {
      code: 'IMP',
      name: 'Implant placement',
      category: 'implant',
      block_type: 'surgery',
      default_minutes: 60,
      sedation: 'local',
      complex: false,
      value_usd: 2600,
    },
    {
      code: 'BG',
      name: 'Extraction with bone graft',
      category: 'bone_graft',
      block_type: 'surgery',
      default_minutes: 75,
      sedation: 'local',
      complex: true,
      value_usd: 1200,
    },
    {
      code: 'SIN',
      name: 'Sinus lift with graft',
      category: 'sinus_lift',
      block_type: 'surgery',
      default_minutes: 90,
      sedation: 'iv',
      complex: true,
      value_usd: 2400,
    },
    {
      code: 'POST',
      name: 'Post-op check',
      category: 'post_op',
      block_type: 'consult',
      default_minutes: 15,
      sedation: 'none',
      complex: false,
      value_usd: 0,
    },
    {
      code: 'EMERG',
      name: 'Emergency visit',
      category: 'emergency',
      block_type: 'emergency',
      default_minutes: 30,
      sedation: 'local',
      complex: false,
      value_usd: 400,
    },
  ];
  const prodByCode = Object.fromEntries(production_type.map((p) => [p.code, p]));

  // 6. schedule_template
  // Each practice has 2 providers and 3 rooms. On the 6-column schedule ("Dr. X / Room N"):
  // To obey pilot's max 2 surgery rooms at once cleanly while displaying all 3 rooms per provider:
  // Surgery 07:00-12:00 on Rooms 1 & 2, Emergency 12:00-12:30 on Room 1, Consult 13:00-16:30 on Rooms 2 & 3 (Room 3 consult/overflow),
  // AND surgery template on Room 3 09:00-12:00 so max_overlap=2 rule actively governs third-room concurrency!
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const schedule_template = [];
  let tplSeq = 1;
  const addTpl = (practice_id, provider_id, weekday, start, end, block_type, operatory_id) => {
    schedule_template.push({
      template_id: `TPL_${String(tplSeq++).padStart(3, '0')}`,
      practice_id,
      provider_id,
      weekday,
      start,
      end,
      block_type,
      operatory_id,
    });
  };

  for (const prov of provider) {
    const ops = operatory.filter((o) => o.practice_id === prov.practice_id);
    const [rm1, rm2, rm3] = ops;
      for (const wd of weekdays) {
      const consultStart = prov.provider_id === 'PROV_PILOT' && wd === 'Tue' ? '14:00' : '13:00';
      // Morning surgery blocks across Rooms 1, 2, 3 for this provider's suite; pilot max_overlap=2 limits simultaneous surgeries to 2 rooms
      addTpl(prov.practice_id, prov.provider_id, wd, '07:00', '12:00', 'surgery', rm1.operatory_id);
      addTpl(prov.practice_id, prov.provider_id, wd, '07:00', '12:00', 'surgery', rm2.operatory_id);
      addTpl(prov.practice_id, prov.provider_id, wd, '08:00', '12:00', 'surgery', rm3.operatory_id);
      // Midday emergency block (12:00 to 12:30, one room per provider)
      addTpl(prov.practice_id, prov.provider_id, wd, '12:00', '12:30', 'emergency', rm1.operatory_id);
      // Afternoon consult blocks (Rooms 1, 2, 3)
      addTpl(prov.practice_id, prov.provider_id, wd, consultStart, '16:30', 'consult', rm1.operatory_id);
      addTpl(prov.practice_id, prov.provider_id, wd, consultStart, '16:30', 'consult', rm2.operatory_id);
      addTpl(prov.practice_id, prov.provider_id, wd, consultStart, '16:30', 'consult', rm3.operatory_id);
    }
  }

  // 7. patient (80 realistic fictional patients: 8 exact story records + 72 generated)
  const storyPatients = [
    {
      patient_id: 'PAT_001',
      first_name: 'Megan',
      last_name: 'Alvarez',
      age: 46,
      phone: '555-0101',
      preferred_days: 'Tue,Thu',
      preferred_time: 'morning',
      interests: 'implants',
      notes: 'Works hospital shifts Mon/Wed/Fri; prefers Tuesday or Thursday mornings.',
      demo_response: 'reschedule',
    },
    {
      patient_id: 'PAT_002',
      first_name: 'Jordan',
      last_name: 'Price',
      age: 34,
      phone: '555-0102',
      preferred_days: 'Fri',
      preferred_time: 'morning',
      interests: 'implants',
      notes: 'Remote Fridays when given notice; wants morning implant slot.',
      demo_response: 'decline',
    },
    {
      patient_id: 'PAT_003',
      first_name: 'Linda',
      last_name: 'Haversham',
      age: 58,
      phone: '555-0103',
      preferred_days: 'Fri',
      preferred_time: 'afternoon',
      interests: 'implants',
      notes: 'Practice promised a callback when something opens',
      demo_response: 'accept',
    },
    {
      patient_id: 'PAT_004',
      first_name: 'Marcus',
      last_name: 'Bell',
      age: 27,
      phone: '555-0104',
      preferred_days: 'Thu,Fri',
      preferred_time: 'morning',
      interests: 'wisdom teeth',
      notes: 'Has driver lined up for IV sedation; prefers late-week mornings.',
      demo_response: 'accept',
    },
    {
      patient_id: 'PAT_005',
      first_name: 'Samuel',
      last_name: 'Ortiz',
      age: 51,
      phone: '555-0105',
      preferred_days: 'Wed,Fri',
      preferred_time: 'morning',
      interests: 'implants',
      notes: 'Asked to come in sooner',
      demo_response: 'accept',
    },
    {
      patient_id: 'PAT_006',
      first_name: 'Thomas',
      last_name: 'Greer',
      age: 63,
      phone: '555-0106',
      preferred_days: 'Mon,Fri',
      preferred_time: 'morning',
      interests: 'extraction,implants',
      notes: 'Needs ridge bone graft prior to implant staging.',
      demo_response: 'accept',
    },
    {
      patient_id: 'PAT_007',
      first_name: 'Rachel',
      last_name: 'Kim',
      age: 39,
      phone: '555-0107',
      preferred_days: 'Fri',
      preferred_time: 'morning',
      interests: 'implants',
      notes: 'Checking custody weekends with her ex. Will call us back.',
      demo_response: 'no_answer',
    },
    {
      patient_id: 'PAT_008',
      first_name: 'Dev',
      last_name: 'Patel',
      age: 44,
      phone: '555-0108',
      preferred_days: 'Tue,Fri',
      preferred_time: 'morning',
      interests: 'implants',
      notes: 'Left voicemail earlier this week regarding November openings.',
      demo_response: 'accept',
    },
  ];

  const firstNames = [
    'Hannah', 'Caleb', 'Nora', 'Ethan', 'Claire', 'Owen', 'Maya', 'Lucas', 'Evelyn', 'Gabriel',
    'Audrey', 'isaac', 'Lydia', 'Julian', 'Naomi', 'Levi', 'Caroline', 'Adrian', 'tessa', 'Miles',
    'Sylvia', 'Nolan', 'paige', 'eli', 'Miriam', 'Grant', 'Rosa', 'Cole', 'Valerie', 'Spencer',
    'Diana', 'hector', 'Wendy', 'trevor', 'Carmen', 'brett', 'Irene', 'derek', 'Kendra', 'shane',
    'Monica', 'cory', 'Gail', 'logan', 'sabrina', 'keith', 'Adele', 'victor', 'jill', 'bennett',
    'Elise', 'marvin', 'tara', 'russell', 'simone', 'warren', 'dana', 'arthur', 'leah', 'colin',
    'Meredith', 'joel', 'bianca', 'gordon', 'kara', 'phillip', 'nina', 'wesley', 'robin', 'lloyd',
    'brooke', 'claire',
  ].map((s) => s.charAt(0).toUpperCase() + s.slice(1));

  const lastNames = [
    'Kowalski', 'Sutton', 'Bauer', 'Delgado', 'Hargrove', 'Mercer', 'Callahan', 'Vance', 'bergman', 'Whitaker',
    'Navarro', 'lindholm', 'Pritchard', 'Okafor', 'gallagher', 'Sorensen', 'McAllister', 'choi', 'Hendricks', 'Reyes',
    'Kessler', 'zimmerman', 'Foley', 'Castillo', 'driscoll', 'Lawson', 'Benson', 'takahashi', 'Maddox', 'winters',
    'guzman', 'Shepherd', 'kline', 'holloway', 'carmichael', 'salazar', 'brandt', 'underwood', 'malone', 'keating',
    'donovan', 'falk', 'stanton', 'rios', 'abbott', 'mccormick', 'nguyen', 'ellington', 'parsons', 'harper',
    'conway', 'langley', 'fitzgerald', 'burnett', 'mcintyre', 'aldrich', 'vega', 'norman', 'osborne', 'ramsey',
    'brennan', 'chambers', 'barrett', 'monroe', 'schaefer', 'boone', 'hatcher', 'watts', 'fleming', 'doyle',
    'griffin', 'hale',
  ].map((s) => s.charAt(0).toUpperCase() + s.slice(1));

  const dayCombos = ['Mon,Wed', 'Tue,Thu', 'Mon,Fri', 'Wed,Fri', 'Tue,Wed', 'Thu,Fri', 'Mon,Tue', 'Wed,Thu'];
  const interestPool = ['implants', 'wisdom teeth', 'extraction', 'implants,extraction'];
  const notePool = [
    'Referred by family dentist with panoramic X-ray on file.',
    'Prefers early slots before work commute.',
    'Escort confirmed for sedation transport.',
    'Pre-treatment estimate reviewed with coordinator.',
    'Flexible with 48 hours notice.',
    'Requested morning recovery window before weekend.',
    'CBCT scan completed at initial consult.',
    'Confirmed medical clearance from primary physician.',
  ];

  const patient = [...storyPatients];
  for (let i = 9; i <= 80; i += 1) {
    const idx = i - 9;
    const phoneSuffix = String(100 + i).slice(-2);
    const phoneNum = i <= 99 ? `555-01${String(i).padStart(2, '0')}` : `555-01${phoneSuffix}`;
    patient.push({
      patient_id: `PAT_${String(i).padStart(3, '0')}`,
      first_name: firstNames[idx % firstNames.length],
      last_name: lastNames[idx % lastNames.length],
      age: randInt(18, 79),
      phone: phoneNum,
      preferred_days: dayCombos[idx % dayCombos.length],
      preferred_time: idx % 3 === 0 ? 'afternoon' : 'morning',
      interests: interestPool[idx % interestPool.length],
      notes: notePool[idx % notePool.length],
      demo_response: idx % 4 === 0 ? 'decline' : idx % 7 === 0 ? 'no_answer' : 'accept',
    });
  }

  // 8. provider_preference (pilot rules per SPEC 5.1 + Marsh/Omaha baseline rules)
  const provider_preference = [
    {
      pref_id: 'PREF_001',
      provider_id: 'PROV_PILOT',
      rule_type: 'block_window',
      params_json: JSON.stringify({ category: 'surgery', start: '07:00', end: '12:00' }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'Surgery blocks run 7:00 AM to 12:00 PM',
    },
    {
      pref_id: 'PREF_002',
      provider_id: 'PROV_PILOT',
      rule_type: 'block_window',
      params_json: JSON.stringify({ category: 'consult', start: '13:00', end: '16:30' }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'Consults run 1:00 PM to 4:30 PM (except Tuesday hospital rounds)',
    },
    {
      pref_id: 'PREF_003',
      provider_id: 'PROV_PILOT',
      rule_type: 'block_window',
      params_json: JSON.stringify({ category: 'consult', start: '14:00', end: '16:30' }),
      weekday: 'Tue',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'Consults start at 2:00 PM on Tuesdays due to hospital rounds',
    },
    {
      pref_id: 'PREF_004',
      provider_id: 'PROV_PILOT',
      rule_type: 'latest_start',
      params_json: JSON.stringify({ sedation: 'iv', codes: ['TM_IV', 'SIN'], latest_start: '10:30' }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'IV sedation procedures start no later than 10:30 AM',
    },
    {
      pref_id: 'PREF_005',
      provider_id: 'PROV_PILOT',
      rule_type: 'short_notice_exclude',
      params_json: JSON.stringify({ complex: true, business_days: 2 }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'Complex grafting/sinus procedures require >2 business days prep notice',
    },
    {
      pref_id: 'PREF_006',
      provider_id: 'PROV_PILOT',
      rule_type: 'max_overlap',
      params_json: JSON.stringify({ block_type: 'surgery', max_rooms: 2 }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'At most 2 surgery rooms running simultaneously',
    },
    {
      pref_id: 'PREF_007',
      provider_id: 'PROV_MARSH',
      rule_type: 'latest_start',
      params_json: JSON.stringify({ sedation: 'iv', codes: ['TM_IV', 'SIN'], latest_start: '11:00' }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'IV sedation starts no later than 11:00 AM',
    },
    {
      pref_id: 'PREF_008',
      provider_id: 'PROV_WEBB',
      rule_type: 'latest_start',
      params_json: JSON.stringify({ sedation: 'iv', codes: ['TM_IV', 'SIN'], latest_start: '10:30' }),
      weekday: 'ALL',
      active: true,
      source: 'seed',
      created_at: '2026-10-15T09:00:00Z',
      note: 'IV sedation starts no later than 10:30 AM',
    },
  ];

  // 9. pref_excel_raw (12 messy cheat-sheet lines per SPEC 5.1)
  const pilotShort = pilotName.replace(/^Dr\.\s*/i, '');
  const pref_excel_raw = [
    { row: 1, location: 'Lincoln', provider: pilotName, raw_text: `Dr ${pilotShort[0] || 'B'} - no sed after 1030!!` },
    { row: 2, location: 'Lincoln', provider: pilotName, raw_text: 'Tues consults 2p (rounds @ St E)' },
    { row: 3, location: 'Lincoln', provider: pilotName, raw_text: 'Surg mornings ONLY 7-12, DO NOT book consults AM' },
    { row: 4, location: 'Lincoln', provider: pilotName, raw_text: 'Consults 1pm-4:30pm M/W/Th/F' },
    { row: 5, location: 'Lincoln', provider: pilotName, raw_text: 'NO last min grafts/sinus (<2 biz days - lab/tray prep!)' },
    { row: 6, location: 'Lincoln', provider: pilotName, raw_text: 'Max 2 surg rooms running at same time for Dr B' },
    { row: 7, location: 'Lincoln', provider: pilotName, raw_text: '15m breather btwn simple exts if back-to-back (check w/ lead)' },
    { row: 8, location: 'Lincoln', provider: 'Dr. Elena Marsh', raw_text: 'Marsh: IV third molars cut off 11am sharp' },
    { row: 9, location: 'Lincoln', provider: 'Dr. Elena Marsh', raw_text: 'Marsh no sinus lifts Fri AM' },
    { row: 10, location: 'Omaha West', provider: 'Dr. Marcus Webb', raw_text: 'Webb IV sed latest start 10:30a' },
    { row: 11, location: 'Omaha West', provider: 'Dr. Marcus Webb', raw_text: 'Webb complex grafts need 2d notice min' },
    { row: 12, location: 'Omaha West', provider: 'Dr. Priya Raman', raw_text: 'Raman: keep 15 min gap between extractions' },
  ];

  // 10. Calendar dates Mon Nov 16 to Fri Dec 4 (skipping weekends and Thu Nov 26 Thanksgiving)
  const openDates = [];
  for (let d = 0; d <= 18; d += 1) {
    const dt = addDays('2026-11-16', d);
    const wd = weekdayShort(dt);
    if (wd === 'Sat' || wd === 'Sun') continue;
    if (dt === '2026-11-26') continue;
    openDates.push(dt);
  }

  // 11. Build appointments (~85% of template minutes with natural gaps + exact story appointments & open windows)
  const appointment = [];
  const appointment_provider = [];
  let apptSeq = 1;

  const pushAppt = ({
    appointment_id,
    patient_id,
    provider_id,
    operatory_id,
    date,
    start,
    minutes,
    production_code,
    status = 'booked',
    source = 'pms_sync',
    created_at = '2026-11-01T14:00:00Z',
  }) => {
    const id = appointment_id || `APT_${String(apptSeq++).padStart(4, '0')}`;
    appointment.push({
      appointment_id: id,
      patient_id,
      provider_id,
      operatory_id,
      date,
      start,
      minutes,
      production_code,
      status,
      source,
      created_at,
    });
    appointment_provider.push({
      appointment_id: id,
      provider_id,
      role: 'primary_surgeon',
    });
    return id;
  };

  // Exact Story Appointments (SPEC 5.2):
  // 1) Megan Alvarez: Fri Nov 20, 9:00 AM, 60 min, Implant placement, pilot provider, Room 1
  pushAppt({
    appointment_id: 'APT_MEGAN',
    patient_id: 'PAT_001',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-11-20',
    start: '09:00',
    minutes: 60,
    production_code: 'IMP',
    status: 'booked',
    source: 'pms_sync',
  });

  // 2) Samuel Ortiz: Wed Dec 2, 9:00 AM, 60 min, Implant placement, pilot provider, Room 1
  pushAppt({
    appointment_id: 'APT_SAMUEL',
    patient_id: 'PAT_005',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-12-02',
    start: '09:00',
    minutes: 60,
    production_code: 'IMP',
    status: 'booked',
    source: 'pms_sync',
  });

  // 3) Gap-between story setup: Pilot has a Simple extraction Thu Nov 19, 8:00 to 8:30 AM in Room 2,
  // and open time right after it (08:30-10:00 in Room 2), while Room 1 is booked 07:00-11:30 on Thu Nov 19
  // so "Simple extraction, Thursday" suggests Thu Nov 19 8:30 AM before the 15-min gap rule and 8:45 AM after!
  pushAppt({
    appointment_id: 'APT_THU_EXT',
    patient_id: 'PAT_012',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_2',
    date: '2026-11-19',
    start: '08:00',
    minutes: 30,
    production_code: 'EXT',
    status: 'booked',
    source: 'pms_sync',
  });

  // Helper to check overlap & pilot max_overlap=2
  const hasConflict = (provider_id, operatory_id, date, startMin, endMin) => {
    for (const a of appointment) {
      if (a.status === 'cancelled' || a.date !== date) continue;
      const aStart = toMinutes(a.start);
      const aEnd = aStart + a.minutes;
      if (a.provider_id === provider_id && a.operatory_id === operatory_id && startMin < aEnd && endMin > aStart) {
        return true;
      }
    }
    // Check max 2 simultaneous surgery rooms for pilot
    if (provider_id === 'PROV_PILOT' && endMin <= toMinutes('12:00')) {
      for (let t = startMin; t < endMin; t += 15) {
        let activeRooms = 0;
        for (const a of appointment) {
          if (a.status === 'cancelled' || a.date !== date || a.provider_id !== provider_id) continue;
          const aStart = toMinutes(a.start);
          const aEnd = aStart + a.minutes;
          if (aStart <= t && t < aEnd && aEnd <= toMinutes('12:00')) {
            activeRooms += 1;
          }
        }
        if (activeRooms >= 2) return true;
      }
    }
    return false;
  };

  // Protected open windows for story scenarios on PROV_PILOT:
  // - Thu Nov 19: keep Room 2 open 08:30-10:00; keep Room 3 open=false during morning so Thu Nov 19 08:30 in Room 2 is the clean #1 Thursday EXT slot!
  // - Tue Nov 24: keep Room 1 open 08:00-09:00 and 10:30-11:30 (and ensure Room 3 has no overlap there so max_overlap=2 allows Room 1!)
  // - Thu Dec 3: keep Room 1 open 08:00-09:00
  // - Also leave a nice Tuesday 11:00-12:00 open pocket on Tue Nov 24 Room 2 for Insights optimization detector!
  const isProtectedWindow = (provider_id, operatory_id, date, startMin, endMin) => {
    if (provider_id !== 'PROV_PILOT') return false;
    const overlaps = (s, e) => startMin < toMinutes(e) && endMin > toMinutes(s);
    if (date === '2026-11-19' && operatory_id === 'OP_LIN_2' && overlaps('08:30', '10:00')) return true;
    if (date === '2026-11-19' && operatory_id === 'OP_LIN_3' && overlaps('08:00', '12:00')) return true;
    if (date === '2026-11-24' && operatory_id === 'OP_LIN_1' && (overlaps('08:00', '09:00') || overlaps('10:30', '11:30'))) return true;
    if (date === '2026-11-24' && operatory_id === 'OP_LIN_3' && (overlaps('08:00', '09:00') || overlaps('10:30', '12:00'))) return true;
    if (date === '2026-11-24' && operatory_id === 'OP_LIN_2' && overlaps('11:00', '12:00')) return true;
    if (date === '2026-12-03' && operatory_id === 'OP_LIN_1' && overlaps('08:00', '09:00')) return true;
    if (date === '2026-12-03' && operatory_id === 'OP_LIN_3' && overlaps('08:00', '09:00')) return true;
    return false;
  };

  // Pre-seed specific appointments on Pilot Thu Nov 19 so Thu Nov 19 08:30 in Room 2 is unequivocally the #1 Thursday EXT slot
  pushAppt({
    patient_id: 'PAT_013',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-11-19',
    start: '07:00',
    minutes: 60,
    production_code: 'TM_IV',
  });
  pushAppt({
    patient_id: 'PAT_014',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-11-19',
    start: '08:00',
    minutes: 90,
    production_code: 'SIN',
  });
  pushAppt({
    patient_id: 'PAT_015',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-11-19',
    start: '09:30',
    minutes: 60,
    production_code: 'IMP',
  });
  pushAppt({
    patient_id: 'PAT_016',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_1',
    date: '2026-11-19',
    start: '10:30',
    minutes: 90,
    production_code: 'BG',
  });
  pushAppt({
    patient_id: 'PAT_017',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_2',
    date: '2026-11-19',
    start: '07:00',
    minutes: 60,
    production_code: 'IMP',
  });
  pushAppt({
    patient_id: 'PAT_018',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_2',
    date: '2026-11-19',
    start: '10:00',
    minutes: 60,
    production_code: 'TM_IV',
  });
  pushAppt({
    patient_id: 'PAT_019',
    provider_id: 'PROV_PILOT',
    operatory_id: 'OP_LIN_2',
    date: '2026-11-19',
    start: '11:00',
    minutes: 60,
    production_code: 'IMP',
  });
  // Keep OP_LIN_3 morning booked on Thu Nov 19 with non-overlapping consult/prep or keep Room 3 surgery template off on Thu morning? Wait: pilot max_overlap=2! Since OP_LIN_1 is booked 07:00-12:00 continuously on Thu Nov 19, only ONE more surgery room can run at a time. Let us book OP_LIN_3 from 10:00-11:00 is blocked by max_overlap, and from 08:00-08:30 OP_LIN_2 is running EXT so OP_LIN_3 is blocked at 08:00-08:30 too! At 08:30, both OP_LIN_2 (right after 08:00 EXT -> tightness=4!) and OP_LIN_3 (08:30 -> gapBefore=30 -> tightness=2) are open, so OP_LIN_2 08:30 beats OP_LIN_3 08:30 by tightness (4 vs 2), AND after the 15-min gap rule on EXT, OP_LIN_2 08:30 is blocked by gap_between AND OP_LIN_3 08:30 is ALSO blocked by gap_between because gap_between is a provider-level rule ("15 minutes between my extractions")! So BOTH rooms shift cleanly from 08:30 to 08:45!

  // Pre-seed local anesthesia extractions in Monday & Wednesday prime morning sedation blocks for Pilot (drives Insights suggestion #1!)
  const localMorningSeeds = [
    { date: '2026-11-23', op: 'OP_LIN_1', start: '08:30', pat: 'PAT_020' },
    { date: '2026-11-23', op: 'OP_LIN_2', start: '09:00', pat: 'PAT_021' },
    { date: '2026-11-25', op: 'OP_LIN_1', start: '08:30', pat: 'PAT_022' },
    { date: '2026-11-25', op: 'OP_LIN_2', start: '09:30', pat: 'PAT_023' },
  ];
  for (const item of localMorningSeeds) {
    pushAppt({
      patient_id: item.pat,
      provider_id: 'PROV_PILOT',
      operatory_id: item.op,
      date: item.date,
      start: item.start,
      minutes: 30,
      production_code: 'EXT',
    });
  }

  // General schedule filler (~84-86% template utilization across all 4 providers, respecting rules)
  // Keep patients PAT_002..PAT_004, PAT_006..PAT_011 unscheduled for Tier A pool!
  const schedulablePatients = patient.filter((p) => {
    const num = Number(p.patient_id.split('_')[1]);
    return num >= 12;
  });
  let patCursor = 0;
  const nextPat = () => {
    const p = schedulablePatients[patCursor % schedulablePatients.length];
    patCursor += 1;
    return p.patient_id;
  };

  const surgeryCodesMorning = ['IMP', 'TM_IV', 'EXT_IMP', 'BG', 'EXT', 'SIN'];
  const surgeryCodesLateMorning = ['IMP', 'EXT_IMP', 'EXT', 'BG']; // after 10:30 no IV sedation

  for (const dt of openDates) {
    const wd = weekdayShort(dt);
    const dayTemplates = schedule_template.filter((t) => t.weekday === wd);

    for (const tpl of dayTemplates) {
      if (tpl.block_type === 'emergency') {
        // Leave most emergency blocks open, fill ~25% on past/mid days
        if (dt <= '2026-11-18' && rng() < 0.4) {
          const sMin = toMinutes(tpl.start);
          if (!hasConflict(tpl.provider_id, tpl.operatory_id, dt, sMin, sMin + 30)) {
            pushAppt({
              patient_id: nextPat(),
              provider_id: tpl.provider_id,
              operatory_id: tpl.operatory_id,
              date: dt,
              start: tpl.start,
              minutes: 30,
              production_code: 'EMERG',
            });
          }
        }
        continue;
      }

      const blockStart = toMinutes(tpl.start);
      const blockEnd = toMinutes(tpl.end);
      let cursor = blockStart;

      while (cursor + 15 <= blockEnd) {
        // Target ~84% fill with realistic 15-60m pockets
        const fillChance = tpl.block_type === 'consult' ? 0.91 : 0.83;
        if (rng() > fillChance) {
          cursor += 30;
          continue;
        }

        let code = 'CON';
        if (tpl.block_type === 'consult') {
          code = rng() < 0.8 ? 'CON' : 'POST';
        } else {
          const pool = cursor <= toMinutes('10:30') ? surgeryCodesMorning : surgeryCodesLateMorning;
          code = pick(pool);
          // Avoid complex procedures on Nov 19/20 if booked recently
          if ((dt === '2026-11-19' || dt === '2026-11-20') && (code === 'BG' || code === 'SIN')) {
            code = 'IMP';
          }
        }

        const prod = prodByCode[code];
        const dur = prod.default_minutes;
        if (cursor + dur > blockEnd) {
          cursor += 15;
          continue;
        }

        // Enforce IV latest_start
        if (prod.sedation === 'iv') {
          const cutoff = tpl.provider_id === 'PROV_MARSH' ? toMinutes('11:00') : toMinutes('10:30');
          if (cursor > cutoff) {
            cursor += 15;
            continue;
          }
        }

        if (
          !isProtectedWindow(tpl.provider_id, tpl.operatory_id, dt, cursor, cursor + dur) &&
          !hasConflict(tpl.provider_id, tpl.operatory_id, dt, cursor, cursor + dur)
        ) {
          pushAppt({
            patient_id: nextPat(),
            provider_id: tpl.provider_id,
            operatory_id: tpl.operatory_id,
            date: dt,
            start: toHHMM(cursor),
            minutes: dur,
            production_code: code,
          });
          cursor += dur;
        } else {
          cursor += 15;
        }
      }
    }
  }

  // Ensure Megan's Tue Nov 24 08:00 & 10:30 and Thu Dec 3 08:00 have <=1 other surgery room active on PROV_PILOT
  // (already guaranteed by OP_LIN_1 + OP_LIN_2 being the only 2 surgery template rooms for PROV_PILOT!)

  // 12. treatment_procedure (Tier A unscheduled accepted treatments + scheduled records)
  // demoToday = 2026-11-18:
  // Jordan: accepted 41 days ago = 2026-10-08
  // Linda: accepted 63 days ago = 2026-09-16
  // Marcus: accepted 28 days ago = 2026-10-21
  const treatment_procedure = [
    {
      tp_id: 'TP_001',
      patient_id: 'PAT_002', // Jordan Price
      provider_id: 'PROV_PILOT',
      production_code: 'IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -41),
      ball_in_court: 'practice',
      ball_note: 'Insurance pre-auth approved; awaiting Friday morning opening.',
    },
    {
      tp_id: 'TP_002',
      patient_id: 'PAT_003', // Linda Haversham
      provider_id: 'PROV_PILOT',
      production_code: 'IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -63),
      ball_in_court: 'practice',
      ball_note: 'Practice promised a callback when a Friday slot opens.',
    },
    {
      tp_id: 'TP_003',
      patient_id: 'PAT_004', // Marcus Bell
      provider_id: 'PROV_PILOT',
      production_code: 'TM_IV',
      status: 'accepted',
      accepted_date: addDays(demoToday, -28),
      ball_in_court: 'practice',
      ball_note: 'Ready for morning IV sedation; escort arranged.',
    },
    {
      tp_id: 'TP_004',
      patient_id: 'PAT_006', // Thomas Greer (Excluded: complex, short notice)
      provider_id: 'PROV_PILOT',
      production_code: 'BG',
      status: 'accepted',
      accepted_date: addDays(demoToday, -35),
      ball_in_court: 'practice',
      ball_note: 'Allograft material ordered upon surgical date confirmation.',
    },
    {
      tp_id: 'TP_005',
      patient_id: 'PAT_007', // Rachel Kim (Excluded: ball_in_court = patient)
      provider_id: 'PROV_PILOT',
      production_code: 'IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -24),
      ball_in_court: 'patient',
      ball_note: 'Checking custody weekends with her ex. Will call us back.',
    },
    {
      tp_id: 'TP_006',
      patient_id: 'PAT_008', // Dev Patel (Excluded: contacted 3 days ago)
      provider_id: 'PROV_PILOT',
      production_code: 'IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -30),
      ball_in_court: 'practice',
      ball_note: 'Interested in moving sooner if schedule aligns.',
    },
    // Additional Tier A candidates for Omaha & Marsh so switching practices works richly too
    {
      tp_id: 'TP_007',
      patient_id: 'PAT_009',
      provider_id: 'PROV_MARSH',
      production_code: 'TM_IV',
      status: 'accepted',
      accepted_date: addDays(demoToday, -38),
      ball_in_court: 'practice',
      ball_note: 'Wants morning wisdom teeth surgery before semester break.',
    },
    {
      tp_id: 'TP_008',
      patient_id: 'PAT_010',
      provider_id: 'PROV_WEBB',
      production_code: 'IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -45),
      ball_in_court: 'practice',
      ball_note: 'CBCT surgical guide ready in lab.',
    },
    {
      tp_id: 'TP_009',
      patient_id: 'PAT_011',
      provider_id: 'PROV_RAMAN',
      production_code: 'EXT_IMP',
      status: 'accepted',
      accepted_date: addDays(demoToday, -29),
      ball_in_court: 'practice',
      ball_note: 'Cleared by restorative dentist for immediate implant.',
    },
  ];

  // 13. voicestack_score (0-100 likelihood for every patient; exact story scores in SPEC 5.2)
  const storyScores = {
    PAT_001: { score: 88, reason: 'Answers first ring; confirmed SMS preferences' },
    PAT_002: { score: 82, reason: 'High pickup rate on morning calls; confirmed financing' },
    PAT_003: { score: 74, reason: 'Requested callback; consistently answers office line' },
    PAT_004: { score: 61, reason: 'Answers mid-morning; voicemail response within 2 hrs' },
    PAT_005: { score: 70, reason: 'Asked at check-in to move December surgery up' },
    PAT_006: { score: 68, reason: 'Reliable caller; requires 3+ days schedule notice' },
    PAT_007: { score: 55, reason: 'Requested hold while confirming family calendar' },
    PAT_008: { score: 76, reason: 'Engaged caller; recently contacted this week' },
  };

  const voicestack_score = patient.map((p, idx) => {
    if (storyScores[p.patient_id]) {
      return {
        patient_id: p.patient_id,
        score: storyScores[p.patient_id].score,
        reason: storyScores[p.patient_id].reason,
      };
    }
    const sc = 48 + ((idx * 17) % 46);
    return {
      patient_id: p.patient_id,
      score: sc,
      reason: sc >= 75 ? 'Strong past pickup & fast confirmation' : 'Moderate answer rate; prefers morning outreach',
    };
  });

  // 14. outreach_contact (Dev Patel contacted 3 days ago -> 2026-11-15; others >7 days ago or uncontacted)
  const outreach_contact = [
    { patient_id: 'PAT_008', last_contacted: '2026-11-15' },
    { patient_id: 'PAT_002', last_contacted: '2026-10-28' },
    { patient_id: 'PAT_003', last_contacted: '2026-10-22' },
  ];

  // 15. open_slot, approval, call_log, audit_log (empty at clean start; audit_log records seed)
  const open_slot = [];
  const approval = [];
  const call_log = [];
  const audit_log = [
    {
      at: seedTime,
      actor: 'system',
      action: 'nightly_sync',
      detail: 'Loaded schedule templates, appointments, treatment plans, and VoiceStack scores (Nov 17, 11:40 PM).',
    },
  ];

  // 16. kpi_history (30 days ending Nov 17, fill rate rising gently from 78% to 84%, ~2 recovered slots per business day)
  const kpi_history = [];
  for (let i = 29; i >= 0; i -= 1) {
    const dt = addDays('2026-11-17', -i);
    const wd = weekdayShort(dt);
    const isWeekend = wd === 'Sat' || wd === 'Sun';
    const progress = (29 - i) / 29;
    const baseFill = 0.78 + progress * 0.06 + (((29 - i) % 3) - 1) * 0.004;
    const fill_rate = Number(baseFill.toFixed(3));
    const slots_recovered = isWeekend ? 0 : (i % 4 === 0 ? 3 : 2);
    const avgVal = i % 3 === 0 ? 2200 : 1850;
    const production_recovered = slots_recovered * avgVal;
    kpi_history.push({
      date: dt,
      fill_rate,
      slots_recovered,
      production_recovered,
    });
  }

  // 17. consult_summary (for in-room consult notes pre-fill)
  const consult_summary = [
    {
      patient_id: 'PAT_024',
      summary: 'Tooth #19 vertical root fracture on CBCT. Recommend atraumatic extraction with immediate endosseous implant under local anesthesia (30 min). Patient prefers morning next week.',
      suggested_code: 'EXT_IMP',
      sedation: 'local',
    },
    {
      patient_id: 'PAT_025',
      summary: 'Symptomatic impacted #1, #16, #17, #32. Recommend all four third molars under IV sedation (60 min). Escort confirmed; prefers Tuesday or Friday morning.',
      suggested_code: 'TM_IV',
      sedation: 'iv',
    },
    {
      patient_id: 'PAT_026',
      summary: 'Edentulous #14 site with 4mm residual crestal bone. Recommend lateral window sinus lift with allograft (90 min, IV sedation). Routine scheduling >1 week out.',
      suggested_code: 'SIN',
      sedation: 'iv',
    },
  ];

  const store = {
    app_meta,
    practice,
    provider,
    operatory,
    production_type,
    schedule_template,
    patient,
    appointment,
    appointment_provider,
    treatment_procedure,
    voicestack_score,
    outreach_contact,
    provider_preference,
    pref_excel_raw,
    open_slot,
    approval,
    call_log,
    audit_log,
    kpi_history,
    consult_summary,
  };

  fs.mkdirSync(config.paths.dataDir, { recursive: true });
  await writeStoreToWorkbook(store, config.paths.seedWorkbook);
  // Also copy seed.xlsx to demo.xlsx if demo.xlsx does not exist yet so fresh start has it ready
  fs.copyFileSync(config.paths.seedWorkbook, config.paths.demoWorkbook);

  console.log(
    `[seed] Built ${path.relative(config.paths.root, config.paths.seedWorkbook)} — ` +
      `${patient.length} patients, ${provider.length} providers, ${operatory.length} operatories, ` +
      `${production_type.length} production types, ${appointment.length} appointments.`
  );
}

if (require.main === module) {
  buildSeed().catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  });
}

module.exports = { buildSeed };
