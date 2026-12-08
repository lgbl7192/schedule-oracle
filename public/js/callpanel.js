import { closeDrawer, escapeHtml, openDrawer } from './shell.js';

export function openCallPanel({
  title = 'Inbound Call · Coordinator Copilot',
  modeLabel = 'scripted',
  onNextLine,
  onPauseToggle,
  onRestart,
  onTakeOver,
  onToggleMic,
  onClose,
}) {
  openDrawer(`
    <div class="drawer-header callpanel-header">
      <div>
        <h2 class="drawer-title">${escapeHtml(title)}</h2>
        <div class="callpanel-sub">
          <span class="chip chip-teal" id="cp-status-chip">Call active</span>
          <span class="chip" id="cp-mode-chip">${escapeHtml(modeLabel)}</span>
        </div>
      </div>
      <button type="button" class="btn-icon" id="cp-close-btn" aria-label="Close call panel">&times;</button>
    </div>

    <div class="drawer-body callpanel-body">
      <!-- Live Transcript -->
      <section class="cp-section">
        <div class="cp-section-head">
          <span>Live Transcript</span>
          <button type="button" class="btn btn-secondary btn-compact" id="cp-mic-btn" hidden>
            &#127908; Mic Off
          </button>
        </div>
        <div class="cp-transcript" id="cp-transcript"></div>
      </section>

      <!-- What the agent understood -->
      <section class="cp-section">
        <div class="cp-section-head">What the agent understood</div>
        <div class="cp-understood-grid">
          <div class="cp-kv"><span class="cp-k">Caller</span><span class="cp-v" id="cp-u-caller">Listening...</span></div>
          <div class="cp-kv"><span class="cp-k">Appointment</span><span class="cp-v" id="cp-u-appt">—</span></div>
          <div class="cp-kv"><span class="cp-k">Intent</span><span class="cp-v" id="cp-u-intent">—</span></div>
          <div class="cp-kv"><span class="cp-k">Preferred days</span><span class="cp-v" id="cp-u-days">—</span></div>
          <div class="cp-kv"><span class="cp-k">Urgency</span><span class="cp-v" id="cp-u-urgency">—</span></div>
        </div>
      </section>

      <!-- Action timeline -->
      <section class="cp-section">
        <div class="cp-section-head">Actions the scheduling agent took</div>
        <div class="cp-timeline" id="cp-timeline">
          <div style="font-size:14px;color:var(--ink-muted);" id="cp-timeline-empty">Waiting for caller request...</div>
        </div>
      </section>
    </div>

    <div class="drawer-footer callpanel-footer">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary btn-compact" id="cp-next-btn">Next line</button>
        <button type="button" class="btn btn-secondary btn-compact" id="cp-pause-btn">Pause</button>
        <button type="button" class="btn btn-secondary btn-compact" id="cp-restart-btn">Restart</button>
      </div>
      <button type="button" class="btn btn-primary btn-compact cp-takeover-btn" id="cp-takeover-btn" title="Stop agent audio immediately and open pre-filled Slot Finder">
        Take over
      </button>
    </div>
  `);

  const drawer = document.getElementById('slide-drawer');
  drawer.style.width = '460px';

  const closeBtn = document.getElementById('cp-close-btn');
  closeBtn.onclick = () => {
    drawer.style.width = '';
    if (typeof onClose === 'function') onClose();
    closeDrawer();
  };

  const backdrop = document.getElementById('drawer-backdrop');
  backdrop.onclick = () => {
    drawer.style.width = '';
    if (typeof onClose === 'function') onClose();
    closeDrawer();
  };

  const nextBtn = document.getElementById('cp-next-btn');
  const pauseBtn = document.getElementById('cp-pause-btn');
  const restartBtn = document.getElementById('cp-restart-btn');
  const takeoverBtn = document.getElementById('cp-takeover-btn');
  const micBtn = document.getElementById('cp-mic-btn');

  if (nextBtn && onNextLine) nextBtn.onclick = onNextLine;
  if (pauseBtn && onPauseToggle) {
    pauseBtn.onclick = () => {
      const isPaused = onPauseToggle();
      pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    };
  }
  if (restartBtn && onRestart) restartBtn.onclick = onRestart;
  if (takeoverBtn && onTakeOver) takeoverBtn.onclick = onTakeOver;
  const renderMicState = (active) => {
    if (!micBtn) return;
    micBtn.textContent = active ? '🎤 Mic Live' : '🎤 Mic Off';
    micBtn.classList.toggle('btn-primary', active);
    micBtn.classList.toggle('btn-secondary', !active);
  };
  if (micBtn && onToggleMic) {
    micBtn.hidden = false;
    micBtn.onclick = async () => {
      renderMicState(await onToggleMic());
    };
  }

  return {
    setMicState(active, visible = true) {
      if (!micBtn) return;
      micBtn.hidden = !visible;
      renderMicState(active);
    },
    appendTranscript(speaker, text) {
      const box = document.getElementById('cp-transcript');
      if (!box) return null;
      const line = document.createElement('div');
      line.className = `cp-line ${
        speaker === 'Scheduling agent' ? 'cp-line-agent' : 'cp-line-patient'
      }`;
      line.innerHTML = `<div class="cp-speaker">${escapeHtml(
        speaker
      )}</div><div class="cp-text">${escapeHtml(text)}</div>`;
      box.appendChild(line);
      box.scrollTop = box.scrollHeight;
      return line;
    },
    updateStreamingAgentLine(lineEl, text) {
      if (!lineEl) return;
      const t = lineEl.querySelector('.cp-text');
      if (t) t.textContent = text;
      const box = document.getElementById('cp-transcript');
      if (box) box.scrollTop = box.scrollHeight;
    },
    setUnderstood(fields = {}) {
      const map = {
        caller: 'cp-u-caller',
        appointment: 'cp-u-appt',
        intent: 'cp-u-intent',
        preferred_days: 'cp-u-days',
        urgency: 'cp-u-urgency',
      };
      for (const [k, id] of Object.entries(map)) {
        if (fields[k] !== undefined) {
          const el = document.getElementById(id);
          if (el) el.textContent = fields[k];
        }
      }
    },
    addActionStep(label, detail = '') {
      const tl = document.getElementById('cp-timeline');
      if (!tl) return;
      const empty = document.getElementById('cp-timeline-empty');
      if (empty) empty.remove();
      const item = document.createElement('div');
      item.className = 'cp-action-item';
      item.innerHTML = `<span class="cp-action-dot"></span><div><strong>${escapeHtml(
        label
      )}</strong>${detail ? ` <span style="color:var(--ink-muted);">— ${escapeHtml(detail)}</span>` : ''}</div>`;
      tl.appendChild(item);
    },
    setStatus(text, chipClass = 'chip-teal') {
      const el = document.getElementById('cp-status-chip');
      if (el) {
        el.className = `chip ${chipClass}`;
        el.textContent = text;
      }
    },
    setModeBadge(text, isFallback = false) {
      const el = document.getElementById('cp-mode-chip');
      if (el) {
        el.className = `chip ${isFallback ? 'chip-warn' : ''}`;
        el.textContent = text;
      }
    },
    clearAll() {
      const tr = document.getElementById('cp-transcript');
      if (tr) tr.innerHTML = '';
      const tl = document.getElementById('cp-timeline');
      if (tl) {
        tl.innerHTML = `<div style="font-size:14px;color:var(--ink-muted);" id="cp-timeline-empty">Waiting for caller request...</div>`;
      }
    },
  };
}
