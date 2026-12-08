import {
  apiFetch,
  escapeHtml,
  refreshKpiStrip,
  renderKpiStrip,
  showToast,
} from './shell.js';
import { renderRightMiniSchedule, updateNavOpenSlotCount } from './hub.js';
import { pickNaturalVoice } from './voice.js';

let skipRequested = false;

function speakLineBrowser(text, enabled) {
  return new Promise((resolve) => {
    if (!enabled || skipRequested || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voice = pickNaturalVoice();
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang;
      }
      utter.rate = 1.0;
      const timer = setTimeout(() => {
        resolve();
      }, 3800);
      utter.onend = () => {
        clearTimeout(timer);
        resolve();
      };
      utter.onerror = () => {
        clearTimeout(timer);
        resolve();
      };
      window.speechSynthesis.speak(utter);
    } catch (_) {
      resolve();
    }
  });
}

function waitPacing(ms) {
  return new Promise((resolve) => {
    if (skipRequested) {
      resolve();
      return;
    }
    const checkInterval = setInterval(() => {
      if (skipRequested) {
        clearInterval(checkInterval);
        clearTimeout(timer);
        resolve();
      }
    }, 50);
    const timer = setTimeout(() => {
      clearInterval(checkInterval);
      resolve();
    }, ms);
  });
}

function outcomeChip(outcome) {
  const o = String(outcome || '').toLowerCase();
  if (o === 'accepted') return `<span class="chip chip-good">Accepted</span>`;
  if (o === 'declined') return `<span class="chip chip-warn">Declined</span>`;
  if (o.includes('filled before')) return `<span class="chip">Slot filled before call</span>`;
  return `<span class="chip">${escapeHtml(outcome)}</span>`;
}

export function initOutreachModule(state) {
  state.mountOutreachControls = async (container, backfillData, appState, rerenderHub) => {
    const checkboxes = Array.from(container.querySelectorAll('.cand-checkbox'));
    const approveBtn = container.querySelector('#approve-outreach-btn');
    const rightTitle = container.querySelector('#hub-right-title');
    const rightBody = container.querySelector('#hub-right-body');

    const syncApproveBtn = () => {
      if (!approveBtn) return;
      if (backfillData.slot.status === 'Filled') {
        approveBtn.disabled = true;
        return;
      }
      const anyChecked = checkboxes.some((cb) => cb.checked);
      approveBtn.disabled = !anyChecked;
    };

    checkboxes.forEach((cb) => {
      cb.onchange = syncApproveBtn;
    });
    syncApproveBtn();

    // If this slot already has a completed approval log, display it in the right panel
    const approvalIdToShow = appState.activeApprovalId || backfillData.latest_approval_id;
    if (approvalIdToShow) {
      try {
        const logData = await apiFetch(`/api/outreach/${encodeURIComponent(approvalIdToShow)}`);
        if (logData.calls && logData.calls.length > 0) {
          renderStaticOutreachLog(rightTitle, rightBody, logData, appState);
        } else {
          await renderRightMiniSchedule(rightBody, backfillData.slot, appState);
        }
      } catch (_) {
        await renderRightMiniSchedule(rightBody, backfillData.slot, appState);
      }
    } else {
      await renderRightMiniSchedule(rightBody, backfillData.slot, appState);
    }

    if (approveBtn && backfillData.slot.status !== 'Filled') {
      approveBtn.onclick = async () => {
        const selectedPatientIds = checkboxes
          .filter((cb) => cb.checked)
          .map((cb) => cb.dataset.patientId);

        if (selectedPatientIds.length === 0) return;
        approveBtn.disabled = true;
        approveBtn.textContent = 'Approving...';

        try {
          const approveRes = await apiFetch('/api/outreach/approve', {
            method: 'POST',
            body: {
              slot_id: backfillData.slot.slot_id,
              patient_ids: selectedPatientIds,
              approver: 'Coordinator lead',
            },
          });

          appState.activeApprovalId = approveRes.approval_id;

          // If live voice outbound handler is active & mode === 'live', let Phase 5 voice engine drive live calls
          if (
            appState.voiceMode === 'live' &&
            !appState.voiceFallback &&
            typeof appState.runLiveVoiceOutreach === 'function'
          ) {
            const handledLive = await appState.runLiveVoiceOutreach({
              approvalId: approveRes.approval_id,
              slot: approveRes.slot,
              patientIds: selectedPatientIds,
              candidates: backfillData.candidates,
              rightTitle,
              rightBody,
              rerenderHub,
            });
            if (handledLive) return;
          }

          // Run outreach via server gate (/api/outreach/run) and play paced transcript in right panel
          const runRes = await apiFetch('/api/outreach/run', {
            method: 'POST',
            body: { approval_id: approveRes.approval_id, mode: 'scripted' },
          });

          await animateOutreachPlayback(rightTitle, rightBody, runRes, appState);

          if (runRes.booked_appointment) {
            appState.lastFlashedAppointmentId = runRes.booked_appointment.appointment_id;
            appState.lastFlashedSlotId = runRes.slot.slot_id;
          }
          if (runRes.summary_kpis) {
            renderKpiStrip(runRes.summary_kpis);
          } else {
            await refreshKpiStrip(appState);
          }
          await updateNavOpenSlotCount(appState);

          if (runRes.chain_slot) {
            showToast(
              `Slot filled! Move-up freed ${runRes.chain_slot.date_human} ${runRes.chain_slot.start_12h} — added to queue.`
            );
          } else if (runRes.filled) {
            showToast(`Slot filled and confirmed on the schedule!`);
          }

          await rerenderHub();
        } catch (err) {
          showToast(`Outreach error: ${err.message}`);
          approveBtn.disabled = false;
          approveBtn.textContent = 'Approve & Start Outreach';
        }
      };
    }
  };
}

function renderOutreachHeaderControls(rightTitle, rightBody, appState, showSkip) {
  if (rightTitle) {
    rightTitle.textContent = 'Approved Outreach Log';
  }
  rightBody.innerHTML = `
    <div class="outreach-controls-bar">
      <label class="speak-toggle-label">
        <input type="checkbox" id="outreach-speak-cb" ${appState.speechEnabled ? 'checked' : ''} />
        <span>Speak lines</span>
      </label>
      ${
        showSkip
          ? `<button type="button" class="btn btn-secondary btn-compact" id="outreach-skip-btn">Skip ahead &raquo;</button>`
          : `<span class="chip chip-good">Completed</span>`
      }
    </div>
    <div id="outreach-cards-list" class="outreach-cards-list"></div>
  `;

  const cb = rightBody.querySelector('#outreach-speak-cb');
  if (cb) {
    cb.onchange = () => {
      appState.speechEnabled = cb.checked;
      if (!appState.speechEnabled && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }
  const skipBtn = rightBody.querySelector('#outreach-skip-btn');
  if (skipBtn) {
    skipBtn.onclick = () => {
      skipRequested = true;
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }
}

async function animateOutreachPlayback(rightTitle, rightBody, runRes, appState) {
  skipRequested = false;
  renderOutreachHeaderControls(rightTitle, rightBody, appState, true);
  const listEl = rightBody.querySelector('#outreach-cards-list');

  for (const call of runRes.calls || []) {
    const card = document.createElement('div');
    card.className = 'outreach-call-card';
    card.innerHTML = `
      <div class="outreach-call-head">
        <strong>${escapeHtml(call.patient_name)}</strong>
        <span class="call-outcome-slot"><span class="chip chip-warn">Dialing...</span></span>
      </div>
      <div class="outreach-lines"></div>
    `;
    listEl.appendChild(card);

    const linesHost = card.querySelector('.outreach-lines');
    for (const ln of call.lines || []) {
      const row = document.createElement('div');
      row.className = `outreach-line ${
        ln.speaker === 'Scheduling agent' ? 'line-agent' : 'line-patient'
      }`;
      row.innerHTML = `<strong>${escapeHtml(ln.speaker)}:</strong> ${escapeHtml(ln.text)}`;
      linesHost.appendChild(row);
      rightBody.scrollTop = rightBody.scrollHeight;

      if (ln.speaker === 'Scheduling agent') {
        await speakLineBrowser(ln.text, appState.speechEnabled);
      }
      await waitPacing(950);
    }

    card.querySelector('.call-outcome-slot').innerHTML = outcomeChip(call.outcome);
  }
}

function renderStaticOutreachLog(rightTitle, rightBody, logData, appState) {
  renderOutreachHeaderControls(rightTitle, rightBody, appState, false);
  const listEl = rightBody.querySelector('#outreach-cards-list');
  listEl.innerHTML = (logData.calls || [])
    .map(
      (call) => `
      <div class="outreach-call-card">
        <div class="outreach-call-head">
          <strong>${escapeHtml(call.patient_name)}</strong>
          ${outcomeChip(call.outcome)}
        </div>
        <div class="outreach-lines">
          ${(call.lines || [])
            .map(
              (ln) => `
            <div class="outreach-line ${
              ln.speaker === 'Scheduling agent' ? 'line-agent' : 'line-patient'
            }">
              <strong>${escapeHtml(ln.speaker)}:</strong> ${escapeHtml(ln.text)}
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
    )
    .join('');
}
