import {
  apiFetch,
  closeDrawer,
  escapeHtml,
  formatDateHuman,
  formatTime12,
  refreshKpiStrip,
  renderTopBadges,
  showToast,
} from './shell.js';
import { openCallPanel } from './callpanel.js';
import { updateNavOpenSlotCount } from './hub.js';

const REALTIME_TOOLS = [
  {
    type: 'function',
    name: 'lookup_appointment',
    description: 'Look up a patient by full name and return their upcoming booked appointments and scheduling preferences.',
    parameters: {
      type: 'object',
      properties: {
        patient_name: { type: 'string', description: 'Full name of the patient, e.g. Megan Alvarez' },
      },
      required: ['patient_name'],
    },
  },
  {
    type: 'function',
    name: 'cancel_appointment',
    description: 'Cancel a booked appointment by appointment_id and open the freed surgical slot in the backfill queue.',
    parameters: {
      type: 'object',
      properties: {
        appointment_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['appointment_id'],
    },
  },
  {
    type: 'function',
    name: 'find_slots',
    description: 'Find the top 3 valid reschedule slots for a patient and procedure.',
    parameters: {
      type: 'object',
      properties: {
        patient_id: { type: 'string' },
        production_code: { type: 'string' },
        preferred_days: {
          type: 'array',
          items: { type: 'string' },
          description: 'Three-letter weekday codes such as Tue, Thu',
        },
        preferred_time: { type: 'string', enum: ['morning', 'afternoon', 'any'] },
        urgency: { type: 'string', enum: ['routine', 'soon', 'emergency'] },
      },
      required: ['production_code'],
    },
  },
  {
    type: 'function',
    name: 'book_slot',
    description: 'Book a selected slot for a patient.',
    parameters: {
      type: 'object',
      properties: {
        patient_id: { type: 'string' },
        slot: {
          type: 'object',
          properties: {
            provider_id: { type: 'string' },
            operatory_id: { type: 'string' },
            date: { type: 'string' },
            start: { type: 'string' },
            minutes: { type: 'number' },
            production_code: { type: 'string' },
          },
          required: ['provider_id', 'operatory_id', 'date', 'start', 'production_code'],
        },
      },
      required: ['patient_id', 'slot'],
    },
  },
  {
    type: 'function',
    name: 'log_outreach_outcome',
    description: 'Record the outcome of an approved outbound backfill call.',
    parameters: {
      type: 'object',
      properties: {
        call_id: { type: 'string' },
        outcome: { type: 'string', enum: ['accepted', 'declined', 'no answer'] },
      },
      required: ['outcome'],
    },
  },
];

function fillPlaceholders(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_m, k) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`
  );
}

function base64ToInt16Array(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

function float32ToBase64Pcm16(float32Array) {
  const pcm16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

class PcmAudioStreamPlayer {
  constructor(sampleRate = 24000) {
    this.sampleRate = sampleRate;
    this.ctx = null;
    this.nextStartTime = 0;
    this.activeSources = new Set();
    this.paused = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx({ sampleRate: this.sampleRate });
      }
    }
    if (this.ctx && this.ctx.state === 'suspended' && !this.paused) {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  enqueueBase64Pcm16(b64) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const pcm16 = base64ToInt16Array(b64);
    if (pcm16.length === 0) return;

    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i += 1) {
      float32[i] = pcm16[i] / 32768.0;
    }

    const buffer = ctx.createBuffer(1, float32.length, this.sampleRate);
    buffer.getChannelData(0).set(float32);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.02, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
  }

  setPaused(paused) {
    this.paused = paused;
    if (!this.ctx) return;
    if (paused) this.ctx.suspend().catch(() => {});
    else this.ctx.resume().catch(() => {});
  }

  flush() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch (_) {}
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
  }

  stopAll() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch (_) {}
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

const NATURAL_VOICE_PATTERNS = [
  /natural/i,
  /neural/i,
  /online/i,
  /google us english/i,
  /samantha/i,
  /\b(ava|aria|jenny|allison|susan|zira)\b/i,
  /google/i,
];

let cachedNaturalVoice;

export function pickNaturalVoice() {
  if (cachedNaturalVoice !== undefined) return cachedNaturalVoice;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  const english = voices.filter((v) => /^en[-_]US/i.test(v.lang));
  const pool = english.length ? english : voices.filter((v) => /^en/i.test(v.lang));
  cachedNaturalVoice = null;
  for (const pattern of NATURAL_VOICE_PATTERNS) {
    const match = pool.find((v) => pattern.test(v.name));
    if (match) {
      cachedNaturalVoice = match;
      break;
    }
  }
  if (!cachedNaturalVoice) cachedNaturalVoice = pool.find((v) => v.default) || pool[0] || null;
  return cachedNaturalVoice;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.addEventListener?.('voiceschanged', () => {
    cachedNaturalVoice = undefined;
  });
}

function speakSynthesisUtterance(text, enabled) {
  return new Promise((resolve) => {
    if (!enabled || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickNaturalVoice();
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.rate = 1.0;
      const timer = setTimeout(resolve, Math.max(4200, String(text).length * 75));
      u.onend = () => {
        clearTimeout(timer);
        resolve();
      };
      u.onerror = () => {
        clearTimeout(timer);
        resolve();
      };
      window.speechSynthesis.speak(u);
    } catch (_) {
      resolve();
    }
  });
}

export function initVoiceModule(appState, navigateToRoute) {
  let activeSessionCleanup = null;

  function stopCurrentCallSession() {
    if (typeof activeSessionCleanup === 'function') {
      activeSessionCleanup();
      activeSessionCleanup = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  appState.onSimulateInboundCall = async () => {
    stopCurrentCallSession();
    try {
      await startInboundCancelCall(appState, navigateToRoute, (cleanup) => {
        activeSessionCleanup = cleanup;
      });
    } catch (err) {
      console.error('[voice] Inbound call failed:', err);
      showToast(`Inbound call could not start: ${err?.message || 'request failed'}.`, 7000);
    }
  };

  appState.runLiveVoiceOutreach = async ({
    approvalId,
    slot,
    patientIds,
    candidates,
    rightTitle,
    rightBody,
    rerenderHub,
  }) => {
    // Check token first; if token fails or falls back, return false so Phase 4 scripted runner handles it seamlessly
    let tokenData = null;
    try {
      tokenData = await apiFetch('/api/voice/token', { method: 'POST', body: {} });
    } catch (_) {
      tokenData = { mode: 'scripted', fallback: true };
    }

    if (!tokenData || tokenData.mode !== 'live' || !tokenData.ephemeral_token) {
      if (tokenData?.fallback) {
        appState.voiceFallback = true;
        renderTopBadges(appState);
      }
      return false;
    }

    return runLiveOutboundSequence({
      tokenData,
      approvalId,
      slot,
      patientIds,
      candidates,
      rightTitle,
      rightBody,
      appState,
      rerenderHub,
    });
  };
}

async function executeVoiceToolCall(name, args, callCtx, panel, appState) {
  if (name === 'lookup_appointment') {
    if (callCtx.live && !args.patient_name) return { found: false, error: 'Ask the caller for their full name first.' };
    const res = await apiFetch(
      `/api/appointments/lookup?patient_name=${encodeURIComponent(args.patient_name || 'Megan Alvarez')}`
    );
    if (res.found && res.patient) {
      callCtx.patient = res.patient;
      callCtx.targetAppt = res.appointments[0] || null;
      const prefDays = String(res.patient.preferred_days || 'Tue,Thu')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      callCtx.preferredDays = prefDays;
      callCtx.preferredTime = res.patient.preferred_time || 'morning';

      panel.setUnderstood({
        caller: `${res.patient.first_name} ${res.patient.last_name} (Age ${res.patient.age})`,
        appointment: callCtx.targetAppt
          ? `${formatDateHuman(callCtx.targetAppt.date)} · ${formatTime12(
              callCtx.targetAppt.start
            )} · ${callCtx.targetAppt.production_name}`
          : 'None upcoming',
        intent: callCtx.live
          ? callCtx.targetAppt
            ? 'Manage upcoming appointment'
            : 'Schedule a procedure'
          : 'Cancel Friday appointment & reschedule',
        preferred_days: `${prefDays.join(', ')} (${callCtx.preferredTime})`,
        urgency: 'Routine',
      });
      panel.addActionStep(
        'Looked up appointment',
        callCtx.targetAppt
          ? `${callCtx.targetAppt.production_name} on ${formatDateHuman(callCtx.targetAppt.date)} at ${formatTime12(
              callCtx.targetAppt.start
            )}`
          : 'Patient record loaded'
      );
    }
    return res;
  }

  if (name === 'cancel_appointment') {
    const apptId =
      args.appointment_id || callCtx.targetAppt?.appointment_id || (callCtx.live ? '' : 'APT_MEGAN');
    if (!apptId) return { error: 'Look up the caller\'s appointment first.' };
    const res = await apiFetch(`/api/appointments/${encodeURIComponent(apptId)}/cancel`, {
      method: 'POST',
      body: { reason: args.reason || 'Patient called to cancel' },
    });
    callCtx.openedSlot = res.open_slot;
    if (res.open_slot) {
      appState.selectedSlotId = res.open_slot.slot_id;
    }
    panel.addActionStep(
      'Cancelled appointment',
      `Opened ${res.open_slot?.date_human || 'Fri Nov 20'} ${res.open_slot?.start_12h || '9:00 AM'} in queue`
    );
    await updateNavOpenSlotCount(appState);
    await refreshKpiStrip(appState);
    return res;
  }

  if (name === 'find_slots') {
    const providerId = callCtx.targetAppt?.provider_id || appState.providerId || 'PROV_PILOT';
    const prodCode = args.production_code || callCtx.targetAppt?.production_code || 'IMP';
    const prefDays = args.preferred_days || callCtx.preferredDays || ['Tue', 'Thu'];
    const prefTime = args.preferred_time || callCtx.preferredTime || 'morning';
    const res = await apiFetch('/api/slots/suggest', {
      method: 'POST',
      body: {
        provider_id: providerId,
        production_code: prodCode,
        preferred_days: prefDays,
        preferred_time: prefTime,
        urgency: args.urgency || 'routine',
      },
    });
    callCtx.suggestedSlots = res.slots || [];
    panel.setUnderstood({
      intent: callCtx.live ? `Find openings (${prodCode})` : 'Reschedule implant placement',
      preferred_days: `${prefDays.join(', ')} (${prefTime})`,
    });
    panel.addActionStep(
      'Found 3 slots',
      callCtx.suggestedSlots
        .map((s) => `${formatDateHuman(s.date)} ${s.start_12h}`)
        .join(' · ')
    );
    return res;
  }

  if (name === 'book_slot') {
    const chosen = args.slot || (callCtx.live ? null : callCtx.suggestedSlots?.[0]);
    if (!chosen) return { error: 'Pass the exact slot object the caller chose from find_slots.' };
    const patientId = args.patient_id || callCtx.patient?.patient_id || (callCtx.live ? '' : 'PAT_001');
    if (!patientId) return { error: 'Look up the caller by full name before booking.' };
    const res = await apiFetch('/api/slots/book', {
      method: 'POST',
      body: {
        patient_id: patientId,
        provider_id: chosen.provider_id || 'PROV_PILOT',
        operatory_id: chosen.operatory_id || 'OP_LIN_1',
        date: chosen.date,
        start: chosen.start,
        minutes: chosen.minutes || 60,
        production_code: chosen.production_code || 'IMP',
        source: 'voice_agent',
      },
    });
    callCtx.bookedReschedule = res.appointment;
    appState.lastFlashedAppointmentId = res.appointment.appointment_id;
    panel.addActionStep(
      callCtx.live && !callCtx.openedSlot ? 'Booked appointment' : 'Booked reschedule',
      `${formatDateHuman(res.appointment.date)} at ${formatTime12(res.appointment.start)}`
    );
    await refreshKpiStrip(appState);
    return res;
  }

  if (name === 'log_outreach_outcome') {
    if (!callCtx.approvalId) return { ok: false, error: 'No active approval_id' };
    const res = await apiFetch('/api/outreach/outcome', {
      method: 'POST',
      body: {
        approval_id: callCtx.approvalId,
        call_id: args.call_id,
        slot_id: callCtx.slotId,
        patient_id: callCtx.outboundPatientId,
        outcome: args.outcome,
        transcript_lines: callCtx.transcriptLines || [],
      },
    });
    return res;
  }

  return { error: `Unknown tool: ${name}` };
}

async function startInboundCancelCall(appState, navigateToRoute, registerCleanup) {
  const voiceCtx = await apiFetch('/api/voice/context');
  let tokenRes;
  try {
    tokenRes = await apiFetch('/api/voice/token', { method: 'POST', body: {} });
  } catch (err) {
    console.warn('[voice] Token request failed; using scripted call:', err?.message || err);
    tokenRes = { mode: 'scripted', fallback: true, reason: 'token_request_failed' };
  }

  let isFallback = Boolean(tokenRes.fallback);
  let activeMode = tokenRes.mode === 'live' && tokenRes.ephemeral_token ? 'live' : 'scripted';

  if (isFallback) {
    appState.voiceFallback = true;
    renderTopBadges(appState);
  }

  const callCtx = {
    practiceName: voiceCtx.practice_name,
    practiceShort: voiceCtx.practice_short,
    providerName: voiceCtx.pilot_provider_name,
    patient: null,
    targetAppt: null,
    openedSlot: null,
    suggestedSlots: [],
    bookedReschedule: null,
    preferredDays: ['Tue', 'Thu'],
    preferredTime: 'morning',
    paused: false,
    takenOver: false,
    closed: false,
    scriptStepIdx: 0,
    livePatientIdx: 0,
  };

  let ws = null;
  let watchdogTimer = null;
  let firstAudioReceived = false;
  let micStream = null;
  let micProcessor = null;
  let micAudioCtx = null;
  let nextStepResolver = null;
  const audioPlayer = new PcmAudioStreamPlayer(24000);

  function cleanupResources() {
    callCtx.closed = true;
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
    stopMicCapture();
    audioPlayer.stopAll();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  registerCleanup(cleanupResources);

  async function startMicCapture() {
    if (micStream) return true;
    if (!navigator.mediaDevices?.getUserMedia || !ws || ws.readyState !== WebSocket.OPEN) {
      showToast('Microphone unavailable — use "Next line" to send caller lines.');
      return false;
    }
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (callCtx.closed || !ws || ws.readyState !== WebSocket.OPEN) {
        stopMicCapture();
        return false;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      micAudioCtx = new AudioCtx({ sampleRate: 24000 });
      const source = micAudioCtx.createMediaStreamSource(micStream);
      micProcessor = micAudioCtx.createScriptProcessor(4096, 1, 1);
      micProcessor.onaudioprocess = (ev) => {
        if (!ws || ws.readyState !== WebSocket.OPEN || callCtx.paused) return;
        const input = ev.inputBuffer.getChannelData(0);
        ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: float32ToBase64Pcm16(input) }));
      };
      source.connect(micProcessor);
      micProcessor.connect(micAudioCtx.destination);
      return true;
    } catch (_) {
      stopMicCapture();
      showToast('Microphone permission declined — click "Next line" instead.');
      return false;
    }
  }

  function stopMicCapture() {
    if (micProcessor) {
      try {
        micProcessor.disconnect();
      } catch (_) {}
      micProcessor = null;
    }
    if (micAudioCtx) {
      micAudioCtx.close().catch(() => {});
      micAudioCtx = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
  }

  const panel = openCallPanel({
    title: 'Inbound Call · Coordinator Copilot',
    modeLabel: isFallback
      ? 'fallback: scripted'
      : activeMode === 'live'
      ? 'Grok Voice (live)'
      : 'Voice: scripted',
    onNextLine: () => {
      if (callCtx.takenOver || callCtx.closed) return;
      if (activeMode === 'live' && ws && ws.readyState === WebSocket.OPEN) {
        queueLivePatientLine();
      } else if (nextStepResolver) {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        const r = nextStepResolver;
        nextStepResolver = null;
        r();
      }
    },
    onPauseToggle: () => {
      callCtx.paused = !callCtx.paused;
      audioPlayer.setPaused(callCtx.paused);
      if (callCtx.paused && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      panel.setStatus(callCtx.paused ? 'Paused' : 'Call active', callCtx.paused ? 'chip-warn' : 'chip-teal');
      return callCtx.paused;
    },
    onRestart: async () => {
      cleanupResources();
      await apiFetch('/api/reset', { method: 'POST', body: {} });
      appState.selectedSlotId = null;
      await updateNavOpenSlotCount(appState);
      await refreshKpiStrip(appState);
      await startInboundCancelCall(appState, navigateToRoute, registerCleanup);
    },
    onTakeOver: async () => {
      callCtx.takenOver = true;
      cleanupResources();
      panel.setStatus('Coordinator handling', 'chip-indigo');
      panel.addActionStep('Coordinator took over call', 'Agent muted; opening pre-filled Slot Finder');

      // Pre-fill Slot Finder with caller context
      appState.inRoomMode = false;
      appState.slotFinderPrefill = {
        provider_id: callCtx.targetAppt?.provider_id || voiceCtx.pilot_provider_id || 'PROV_PILOT',
        production_code: callCtx.targetAppt?.production_code || 'IMP',
        minutes: callCtx.targetAppt?.minutes || 60,
        preferred_days: callCtx.preferredDays || ['Tue', 'Thu'],
        preferred_time: callCtx.preferredTime || 'morning',
        urgency: 'routine',
        patient_id: callCtx.patient?.patient_id || 'PAT_001',
        patient_name: callCtx.patient
          ? `${callCtx.patient.first_name} ${callCtx.patient.last_name}`
          : 'Megan Alvarez',
      };

      setTimeout(() => {
        const drawer = document.getElementById('slide-drawer');
        if (drawer) drawer.style.width = '';
        closeDrawer();
        navigateToRoute('slot-finder');
        showToast('Coordinator handling call — Slot Finder pre-filled for Megan Alvarez.');
      }, 450);
    },
    onToggleMic:
      activeMode === 'live'
        ? async () => {
            if (micStream) {
              stopMicCapture();
              return false;
            }
            return startMicCapture();
          }
        : null,
    onClose: () => {
      cleanupResources();
    },
  });

  if (isFallback) {
    panel.setModeBadge('fallback: scripted', true);
  }

  async function finishInboundFlow() {
    if (callCtx.closed || callCtx.takenOver) return;
    panel.setStatus('Completed', 'chip-good');
    await updateNavOpenSlotCount(appState);
    await refreshKpiStrip(appState);

    if (callCtx.openedSlot) {
      appState.selectedSlotId = callCtx.openedSlot.slot_id;
      appState.lastFlashedSlotId = callCtx.openedSlot.slot_id;
    }
    showToast(
      'Friday 9:00 AM opened. The scheduling agent is finding the best patients to fill it.'
    );
    navigateToRoute('hub');
  }

  const runScriptedTool = async (name, args) => {
    try {
      return await executeVoiceToolCall(name, args, callCtx, panel, appState);
    } catch (err) {
      console.warn(`[voice] Scripted step ${name} failed:`, err?.message || err);
      panel.addActionStep(`Could not complete ${name.replace(/_/g, ' ')}`, err?.message || 'Request failed');
      return {};
    }
  };

  const slotLabel = (sl) => `${formatDateHuman(sl.date)} at ${sl.start_12h}`;

  function resumeStepIndex(steps, heardGreeting) {
    const idxOf = (tool) => steps.findIndex((st) => st.afterStepTool === tool);
    if (callCtx.bookedReschedule) return idxOf('book_slot') + 1;
    if (callCtx.suggestedSlots?.length) return idxOf('find_slots') + 1;
    if (callCtx.openedSlot) return idxOf('lookup_and_cancel') + 1;
    if (callCtx.livePatientIdx > 0) return idxOf('lookup_and_cancel');
    return heardGreeting ? 1 : 0;
  }

  async function runScriptedFromCurrentState({ resumeFromLive = false, heardGreeting = false } = {}) {
    activeMode = 'scripted';
    const steps = voiceCtx.inbound_script_steps || [];
    const templateVars = {
      practiceShort: callCtx.practiceShort,
      provider: callCtx.providerName,
      slot1: 'Tuesday Nov 24 at 8:00 AM',
      slot2: 'Tuesday Nov 24 at 10:30 AM',
      slot3: 'Thursday Dec 3 at 8:00 AM',
    };
    const applySuggestedSlots = (sl) => {
      if (sl[0]) templateVars.slot1 = slotLabel(sl[0]);
      if (sl[1]) templateVars.slot2 = slotLabel(sl[1]);
      if (sl[2]) templateVars.slot3 = slotLabel(sl[2]);
    };

    if (resumeFromLive) {
      callCtx.scriptStepIdx = Math.max(0, resumeStepIndex(steps, heardGreeting));
      applySuggestedSlots(callCtx.suggestedSlots || []);
      if (callCtx.bookedReschedule) templateVars.slot1 = slotLabel(callCtx.bookedReschedule);
    }

    const waitStepOrNextClick = (ms) =>
      new Promise((resolve) => {
        let timer = setTimeout(() => {
          nextStepResolver = null;
          resolve();
        }, ms);
        nextStepResolver = () => {
          clearTimeout(timer);
          resolve();
        };
      });

    for (let i = callCtx.scriptStepIdx; i < steps.length; i += 1) {
      if (callCtx.closed || callCtx.takenOver) return;
      while (callCtx.paused && !callCtx.closed && !callCtx.takenOver) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (callCtx.closed || callCtx.takenOver) return;

      callCtx.scriptStepIdx = i + 1;
      const step = steps[i];
      const rendered = fillPlaceholders(step.template, templateVars);
      const patientLineNo = steps.slice(0, i).filter((st) => st.speaker === 'Patient').length;
      const alreadySaidLive = step.speaker === 'Patient' && patientLineNo < callCtx.livePatientIdx;
      if (!alreadySaidLive) {
        panel.appendTranscript(step.speaker, rendered);
      }

      if (step.speaker === 'Scheduling agent') {
        await speakSynthesisUtterance(rendered, appState.speechEnabled);
      }

      if (step.afterStepTool === 'lookup_and_cancel' && !callCtx.openedSlot) {
        const looked = await runScriptedTool(
          'lookup_appointment',
          { patient_name: 'Megan Alvarez' }
        );
        const apptId = looked.appointments?.[0]?.appointment_id || 'APT_MEGAN';
        await runScriptedTool(
          'cancel_appointment',
          { appointment_id: apptId, reason: 'Patient cannot make Friday' }
        );
      } else if (step.afterStepTool === 'find_slots') {
        if (!callCtx.suggestedSlots?.length) {
          await runScriptedTool(
            'find_slots',
            {
              patient_id: callCtx.patient?.patient_id || 'PAT_001',
              production_code: 'IMP',
              preferred_days: ['Tue', 'Thu'],
              preferred_time: 'morning',
              urgency: 'routine',
            }
          );
        }
        applySuggestedSlots(callCtx.suggestedSlots || []);
      } else if (step.afterStepTool === 'book_slot' && !callCtx.bookedReschedule) {
        const targetSlot =
          callCtx.suggestedSlots?.find((s) => s.date === '2026-11-24' && s.start === '08:00') ||
          callCtx.suggestedSlots?.[0];
        if (targetSlot) {
          templateVars.slot1 = slotLabel(targetSlot);
          await runScriptedTool(
            'book_slot',
            {
              patient_id: callCtx.patient?.patient_id || 'PAT_001',
              slot: targetSlot,
            }
          );
        }
      }

      await waitStepOrNextClick(850);
    }

    await finishInboundFlow();
  }

  if (activeMode !== 'live') {
    await runScriptedFromCurrentState();
    return;
  }

  // LIVE GROK VOICE REALTIME WEBSOCKET CONNECTION
  callCtx.live = true;
  let switchedToFallback = false;
  const triggerLiveFallback = async (reason) => {
    if (switchedToFallback || callCtx.closed || callCtx.takenOver) return;
    switchedToFallback = true;
    console.warn('[voice] Switching to scripted fallback:', reason);
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
    stopMicCapture();
    panel.setMicState(false, false);
    audioPlayer.stopAll();
    callCtx.live = false;
    appState.voiceFallback = true;
    renderTopBadges(appState);
    // A caller speaking freely is not on the demo script, so the script can't continue for them.
    if (callCtx.callerSpoke) {
      panel.setModeBadge('live voice disconnected', true);
      panel.setStatus('Coordinator needed', 'chip-warn');
      panel.addActionStep('Live voice disconnected', 'Use Take over to finish with the caller, or Restart');
      showToast('Live voice disconnected. Use Take over to finish the call, or Restart.', 7000);
      return;
    }
    panel.setModeBadge('fallback: scripted', true);
    if (firstAudioReceived) {
      panel.addActionStep('Live voice disconnected', 'Continuing the same call with the scripted voice');
    }
    await runScriptedFromCurrentState({ resumeFromLive: true, heardGreeting: firstAudioReceived });
  };

  // 5-second watchdog until first audio arrives
  watchdogTimer = setTimeout(() => {
    if (!firstAudioReceived) {
      triggerLiveFallback('no_first_audio_within_5s');
    }
  }, 5000);

  try {
    ws = new WebSocket(tokenRes.ws_url, [
      'realtime',
      `xai-client-secret.${tokenRes.ephemeral_token}`,
      'openai-beta.realtime-v1',
    ]);
  } catch (err) {
    await triggerLiveFallback('ws_construct_error');
    return;
  }

  let currentAgentLineEl = null;
  let currentAgentText = '';
  let greetingSent = false;
  let responseInFlight = false;
  let pendingToolOutputsCount = 0;
  let activeToolExecutions = 0;
  let queuedPatientLines = 0;
  let awaitingResponseCreated = false;

  function requestResponse(response) {
    responseInFlight = true;
    awaitingResponseCreated = true;
    ws.send(JSON.stringify(response ? { type: 'response.create', response } : { type: 'response.create' }));
  }

  function liveTurnBusy() {
    return responseInFlight || activeToolExecutions > 0 || pendingToolOutputsCount > 0;
  }

  // Sending response.create while a response or tool round-trip is active makes the server
  // reject it, so patient lines wait for the current turn to finish.
  function flushQueuedPatientLine() {
    if (queuedPatientLines === 0 || liveTurnBusy() || !ws || ws.readyState !== WebSocket.OPEN) return;
    const nextLine = voiceCtx.inbound_patient_lines[callCtx.livePatientIdx];
    queuedPatientLines -= 1;
    if (!nextLine) return;
    callCtx.livePatientIdx += 1;
    panel.appendTranscript('Patient', nextLine);
    ws.send(
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: nextLine }],
        },
      })
    );
    requestResponse();
  }

  function queueLivePatientLine() {
    const remaining = voiceCtx.inbound_patient_lines.length - callCtx.livePatientIdx;
    if (queuedPatientLines >= remaining) return;
    queuedPatientLines += 1;
    flushQueuedPatientLine();
  }

  ws.onopen = () => {
    if (callCtx.closed || switchedToFallback) return;
    const instructions = `You are the scheduling agent answering the phone for ${callCtx.practiceName}, an oral surgery practice.
You speak only as the scheduling agent. Never speak for the caller, never guess what they will say, and never follow a script. After each question, stop and wait for the caller to answer.
Be warm, concise and natural: one or two short sentences per turn. Never give medical advice. Offer to connect a scheduling coordinator whenever the caller wants a person.
Today is Wednesday, November 18, 2026. The surgeon is ${callCtx.providerName}.
Handle whatever the caller asks for: booking a new procedure, rescheduling, or cancelling.
- Ask for the caller's full name and call lookup_appointment before changing or booking anything.
- To cancel, confirm which appointment they mean, then call cancel_appointment with its appointment_id.
- To book or reschedule, ask what procedure and which days and time of day they prefer, then call find_slots and offer the options in plain language.
- Book only the time the caller picks: call book_slot with the patient_id and that exact slot object from find_slots, then confirm the date and time back to them.
Procedure codes for find_slots: CON consult, EXT simple extraction, EXT_IMP extraction with immediate implant, TM_IV third molars with IV sedation, IMP implant placement, BG extraction with bone graft, SIN sinus lift with graft, POST post-op check, EMERG emergency visit.
If a tool returns an error, explain briefly and ask the caller for what is missing.`;

    ws.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          voice: tokenRes.voice || 'Eve',
          instructions,
          modalities: ['audio', 'text'],
          input_audio_format: 'pcm16',
          output_audio_format: 'pcm16',
          input_audio_transcription: { model: 'whisper-1' },
          // Long enough that a caller pausing mid-sentence isn't cut off.
          turn_detection: {
            type: 'server_vad',
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 900,
          },
          tools: REALTIME_TOOLS,
          tool_choice: 'auto',
        },
      })
    );
  };

  ws.onmessage = async (event) => {
    if (callCtx.closed || switchedToFallback) return;
    let msg = null;
    try {
      msg = JSON.parse(event.data);
    } catch (_) {
      return;
    }

    const type = msg.type || '';

    // Realtime error events are per-request and leave the session usable; only a closed
    // socket (or no audio before the watchdog) ends the live call.
    if (type === 'error') {
      console.warn('[voice] Realtime error event (session continues):', msg.error || msg);
      if (awaitingResponseCreated) {
        awaitingResponseCreated = false;
        responseInFlight = false;
      }
      flushQueuedPatientLine();
      return;
    }

    if (type === 'session.updated' && !greetingSent) {
      greetingSent = true;
      startMicCapture().then((ok) => panel.setMicState(ok));
      requestResponse({
        modalities: ['audio', 'text'],
        instructions: `Greet the caller warmly: "Thank you for calling ${callCtx.practiceShort}. This is the scheduling assistant. How can I help?"`,
      });
      return;
    }

    if (type === 'response.created') {
      responseInFlight = true;
      awaitingResponseCreated = false;
      return;
    }

    // Audio chunks (support both response.audio.delta and response.output_audio.delta)
    if (type === 'response.audio.delta' || type === 'response.output_audio.delta') {
      if (!firstAudioReceived) {
        firstAudioReceived = true;
        if (watchdogTimer) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
      }
      if (msg.delta && !callCtx.paused) {
        audioPlayer.enqueueBase64Pcm16(msg.delta);
      }
      return;
    }

    // Streaming agent transcript deltas
    if (
      type === 'response.audio_transcript.delta' ||
      type === 'response.output_audio_transcript.delta' ||
      type === 'response.text.delta'
    ) {
      if (!firstAudioReceived) {
        firstAudioReceived = true;
        if (watchdogTimer) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
      }
      const deltaText = msg.delta || '';
      if (deltaText) {
        currentAgentText += deltaText;
        if (!currentAgentLineEl) {
          currentAgentLineEl = panel.appendTranscript('Scheduling agent', currentAgentText);
        } else {
          panel.updateStreamingAgentLine(currentAgentLineEl, currentAgentText);
        }
      }
      return;
    }

    if (
      type === 'response.audio_transcript.done' ||
      type === 'response.output_audio_transcript.done'
    ) {
      currentAgentLineEl = null;
      currentAgentText = '';
      return;
    }

    if (type === 'response.done') {
      responseInFlight = false;
      currentAgentLineEl = null;
      currentAgentText = '';
      if (msg.response?.status && msg.response.status !== 'completed') {
        console.warn('[voice] Response ended with status', msg.response.status, msg.response.status_details || '');
      }

      // If all tool outputs for the completed response are ready, trigger continuation response now
      if (activeToolExecutions === 0 && pendingToolOutputsCount > 0 && ws && ws.readyState === WebSocket.OPEN) {
        pendingToolOutputsCount = 0;
        requestResponse();
        return;
      }

      if (
        callCtx.bookedReschedule &&
        callCtx.livePatientIdx >= voiceCtx.inbound_patient_lines.length &&
        activeToolExecutions === 0
      ) {
        await finishInboundFlow();
        return;
      }
      flushQueuedPatientLine();
      return;
    }

    // Barge-in: the caller started talking, so stop Grok's audio and cancel its reply.
    if (type === 'input_audio_buffer.speech_started') {
      callCtx.callerSpoke = true;
      audioPlayer.flush();
      if (responseInFlight && !awaitingResponseCreated) {
        ws.send(JSON.stringify({ type: 'response.cancel' }));
      }
      currentAgentLineEl = null;
      currentAgentText = '';
      return;
    }

    if (type === 'conversation.item.input_audio_transcription.completed' && msg.transcript) {
      callCtx.callerSpoke = true;
      panel.appendTranscript('Caller', msg.transcript.trim());
      return;
    }

    // Function / tool call execution against local Express API
    if (type === 'response.function_call_arguments.done') {
      const fnName = msg.name;
      const callId = msg.call_id;
      let fnArgs = {};
      try {
        fnArgs = JSON.parse(msg.arguments || '{}');
      } catch (_) {}

      activeToolExecutions += 1;
      try {
        let toolResult;
        try {
          toolResult = await executeVoiceToolCall(fnName, fnArgs, callCtx, panel, appState);
        } catch (err) {
          console.warn(`[voice] Live tool ${fnName} failed:`, err?.message || err);
          toolResult = { error: err?.message || 'Tool call failed' };
        }
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.create',
              item: {
                type: 'function_call_output',
                call_id: callId,
                output: JSON.stringify(compactToolResultForModel(fnName, toolResult)),
              },
            })
          );
          pendingToolOutputsCount += 1;
        }
      } finally {
        activeToolExecutions -= 1;
      }

      // Trigger response.create only once the parent response is done and all parallel tool calls finished
      if (!responseInFlight && activeToolExecutions === 0 && pendingToolOutputsCount > 0 && ws && ws.readyState === WebSocket.OPEN) {
        pendingToolOutputsCount = 0;
        requestResponse();
      }
    }
  };

  // A WebSocket error is always followed by close, which carries the code and reason.
  ws.onerror = (ev) => {
    console.warn('[voice] Realtime WebSocket error', ev?.message || '');
  };

  ws.onclose = (ev) => {
    if (switchedToFallback || callCtx.closed || callCtx.takenOver) return;
    console.warn(`[voice] Realtime WebSocket closed: code=${ev.code} reason=${ev.reason || '(none)'} clean=${ev.wasClean}`);
    if (callCtx.bookedReschedule && callCtx.livePatientIdx >= voiceCtx.inbound_patient_lines.length) {
      finishInboundFlow();
      return;
    }
    triggerLiveFallback(`websocket_closed_${ev.code}`);
  };
}

// Tool outputs go back to the model; keep them to the fields it needs to talk and to call the
// next tool, instead of full patient and schedule records.
function compactToolResultForModel(name, result) {
  if (!result || result.error) return result || { error: 'No result' };
  const slot = (s) =>
    s && {
      provider_id: s.provider_id,
      operatory_id: s.operatory_id,
      date: s.date,
      start: s.start,
      minutes: s.minutes,
      production_code: s.production_code,
      label: `${formatDateHuman(s.date)} ${s.start_12h || formatTime12(s.start)}`,
    };
  if (name === 'lookup_appointment') {
    return {
      found: Boolean(result.found),
      patient: result.patient && {
        patient_id: result.patient.patient_id,
        name: `${result.patient.first_name} ${result.patient.last_name}`,
        preferred_days: result.patient.preferred_days,
        preferred_time: result.patient.preferred_time,
      },
      appointments: (result.appointments || []).slice(0, 3).map((a) => ({
        appointment_id: a.appointment_id,
        date: a.date,
        start: a.start,
        procedure: a.production_name,
        production_code: a.production_code,
        provider: a.provider_name,
      })),
    };
  }
  if (name === 'cancel_appointment') {
    return { ok: true, opened_slot: result.open_slot && `${result.open_slot.date_human} ${result.open_slot.start_12h}` };
  }
  if (name === 'find_slots') {
    return { slots: (result.slots || []).slice(0, 3).map(slot) };
  }
  if (name === 'book_slot') {
    return { ok: true, booked: slot(result.appointment) };
  }
  return result;
}

async function runLiveOutboundSequence({
  tokenData,
  approvalId,
  slot,
  patientIds,
  candidates,
  rightTitle,
  rightBody,
  appState,
  rerenderHub,
}) {
  // Connect a short live session per approved patient; on any failure fall back to scripted /api/outreach/run
  if (rightTitle) rightTitle.textContent = 'Live Grok Voice Outreach';
  rightBody.innerHTML = `<div id="live-outreach-cards" class="outreach-cards-list"></div>`;
  const listEl = rightBody.querySelector('#live-outreach-cards');

  let slotFilled = false;

  for (const patId of patientIds) {
    const cand = candidates.find((c) => c.patient_id === patId) || {
      patient_id: patId,
      patient_name: patId,
      production_name: 'Implant placement',
      demo_response: 'accept',
    };

    if (slotFilled) {
      await apiFetch('/api/outreach/outcome', {
        method: 'POST',
        body: {
          approval_id: approvalId,
          slot_id: slot.slot_id,
          patient_id: patId,
          outcome: 'slot filled before call',
          transcript_lines: [
            {
              speaker: 'System',
              text: `That opening was just filled. We'll keep ${cand.patient_name} on the list.`,
            },
          ],
        },
      });
      continue;
    }

    const singleResult = await runSingleLiveOutboundCall({
      tokenData,
      approvalId,
      slot,
      cand,
      listEl,
    });

    if (!singleResult.ok) {
      // Seamless mid-outreach fallback to server scripted completion
      appState.voiceFallback = true;
      renderTopBadges(appState);
      return false;
    }

    if (singleResult.outcome === 'accepted') {
      slotFilled = true;
      if (singleResult.booked_appointment) {
        appState.lastFlashedAppointmentId = singleResult.booked_appointment.appointment_id;
        appState.lastFlashedSlotId = slot.slot_id;
      }
    }
  }

  await refreshKpiStrip(appState);
  await updateNavOpenSlotCount(appState);
  await rerenderHub();
  return true;
}

function runSingleLiveOutboundCall({ tokenData, approvalId, slot, cand, listEl }) {
  return new Promise((resolve) => {
    const player = new PcmAudioStreamPlayer(24000);
    const transcriptLines = [];
    let resolved = false;
    let gotAudio = false;

    const card = document.createElement('div');
    card.className = 'outreach-call-card';
    card.innerHTML = `
      <div class="outreach-call-head">
        <strong>${escapeHtml(cand.patient_name)}</strong>
        <span class="chip chip-teal">Live Grok Voice</span>
      </div>
      <div class="outreach-lines"></div>
    `;
    listEl.appendChild(card);
    const linesBox = card.querySelector('.outreach-lines');

    const finish = (payload) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(watchdog);
      player.stopAll();
      try {
        ws.close();
      } catch (_) {}
      resolve(payload);
    };

    const watchdog = setTimeout(() => {
      if (!gotAudio) finish({ ok: false, reason: 'outbound_5s_timeout' });
    }, 5000);

    let ws;
    try {
      ws = new WebSocket(tokenData.ws_url, [
        'realtime',
        `xai-client-secret.${tokenData.ephemeral_token}`,
        'openai-beta.realtime-v1',
      ]);
    } catch (_) {
      finish({ ok: false });
      return;
    }

    let agentBuf = '';
    let sentPatientReply = false;
    let outboundStarterSent = false;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            voice: tokenData.voice || 'Eve',
            modalities: ['audio', 'text'],
            output_audio_format: 'pcm16',
            instructions: `You are calling ${cand.patient_name} from ${slot.practice_name} to offer an open surgical slot on ${slot.date_human} at ${slot.start_12h} with ${slot.provider_name} for their ${cand.production_name}. Keep it to 1-2 short warm sentences. When they reply, immediately call log_outreach_outcome with accepted or declined.`,
            tools: REALTIME_TOOLS.filter((t) => t.name === 'log_outreach_outcome'),
            tool_choice: 'auto',
          },
        })
      );
    };

    ws.onmessage = async (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'error') {
        finish({ ok: false });
        return;
      }
      if (msg.type === 'session.updated' && !outboundStarterSent) {
        outboundStarterSent = true;
        ws.send(JSON.stringify({ type: 'response.create' }));
        return;
      }
      if (msg.type === 'response.audio.delta' || msg.type === 'response.output_audio.delta') {
        gotAudio = true;
        if (msg.delta) player.enqueueBase64Pcm16(msg.delta);
      }
      if (
        msg.type === 'response.audio_transcript.delta' ||
        msg.type === 'response.output_audio_transcript.delta'
      ) {
        gotAudio = true;
        agentBuf += msg.delta || '';
      }
      if (msg.type === 'response.done') {
        if (agentBuf.trim()) {
          transcriptLines.push({ speaker: 'Scheduling agent', text: agentBuf.trim() });
          const row = document.createElement('div');
          row.className = 'outreach-line line-agent';
          row.textContent = `Scheduling agent: ${agentBuf.trim()}`;
          linesBox.appendChild(row);
          agentBuf = '';
        }
        if (!sentPatientReply) {
          sentPatientReply = true;
          const replyText =
            cand.demo_response === 'decline'
              ? "Ah, I can't get off work Friday. Can you keep me on the list?"
              : 'Yes! Friday works.';
          transcriptLines.push({ speaker: 'Patient', text: replyText });
          const pRow = document.createElement('div');
          pRow.className = 'outreach-line line-patient';
          pRow.textContent = `Patient: ${replyText}`;
          linesBox.appendChild(pRow);

          ws.send(
            JSON.stringify({
              type: 'conversation.item.create',
              item: {
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: replyText }],
              },
            })
          );
          ws.send(JSON.stringify({ type: 'response.create' }));
        }
      }
      if (msg.type === 'response.function_call_arguments.done' && msg.name === 'log_outreach_outcome') {
        let parsed = {};
        try {
          parsed = JSON.parse(msg.arguments || '{}');
        } catch (_) {}
        const outcome = parsed.outcome || (cand.demo_response === 'decline' ? 'declined' : 'accepted');
        const logged = await apiFetch('/api/outreach/outcome', {
          method: 'POST',
          body: {
            approval_id: approvalId,
            slot_id: slot.slot_id,
            patient_id: cand.patient_id,
            outcome,
            transcript_lines: transcriptLines,
          },
        });
        finish({
          ok: true,
          outcome,
          booked_appointment: logged.booked_appointment,
        });
      }
    };

    ws.onerror = () => finish({ ok: false });
  });
}
