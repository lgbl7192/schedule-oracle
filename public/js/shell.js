export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTime12(hhmm) {
  if (!hhmm) return '';
  const [h, m] = String(hhmm).split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${period}`;
}

export function formatDateHuman(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatCurrency(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(amount || 0));
}

export function stepBusinessDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const step = deltaDays >= 0 ? 1 : -1;
  let remaining = Math.abs(deltaDays);
  while (remaining > 0) {
    dt.setUTCDate(dt.getUTCDate() + step);
    const wd = dt.getUTCDay();
    if (wd !== 0 && wd !== 6) {
      remaining -= 1;
    }
  }
  return dt.toISOString().slice(0, 10);
}

export async function apiFetch(url, options = {}) {
  const opts = { ...options };
  opts.headers = { 'X-Requested-With': 'ScheduleOracle', ...(opts.headers || {}) };
  if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
    opts.headers = { 'Content-Type': 'application/json', ...opts.headers };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export function showToast(message, durationMs = 4500) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, durationMs);
}

export function openDrawer(html) {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('slide-drawer');
  drawer.innerHTML = html;
  backdrop.hidden = false;
  drawer.hidden = false;
  backdrop.onclick = () => closeDrawer();
}

export function closeDrawer() {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('slide-drawer');
  if (backdrop) backdrop.hidden = true;
  if (drawer) {
    drawer.hidden = true;
    drawer.innerHTML = '';
  }
}

export function openModal(html) {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  card.innerHTML = html;
  backdrop.hidden = false;
  backdrop.onclick = (ev) => {
    if (ev.target === backdrop) closeModal();
  };
}

export function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  if (backdrop) backdrop.hidden = true;
  if (card) card.innerHTML = '';
}

export function initShellControls(state, onStateChange) {
  const practiceSelect = document.getElementById('practice-select');
  const datePicker = document.getElementById('date-picker');
  const prevBtn = document.getElementById('date-prev-btn');
  const nextBtn = document.getElementById('date-next-btn');
  const todayBtn = document.getElementById('date-today-btn');
  const dataBadgeBtn = document.getElementById('data-source-badge');

  practiceSelect.innerHTML = state.practices
    .map(
      (p) =>
        `<option value="${escapeHtml(p.practice_id)}" ${
          p.practice_id === state.practiceId ? 'selected' : ''
        }>${escapeHtml(p.name)}</option>`
    )
    .join('');

  practiceSelect.onchange = () => {
    state.practiceId = practiceSelect.value;
    const pracProviders = state.providers.filter((p) => p.practice_id === state.practiceId);
    if (pracProviders.length > 0) {
      state.providerId = pracProviders[0].provider_id;
    }
    onStateChange('practice');
  };

  datePicker.value = state.date;
  datePicker.onchange = () => {
    if (datePicker.value) {
      state.date = datePicker.value;
      onStateChange('date');
    }
  };

  prevBtn.onclick = () => {
    state.date = stepBusinessDate(state.date, -1);
    datePicker.value = state.date;
    onStateChange('date');
  };

  nextBtn.onclick = () => {
    state.date = stepBusinessDate(state.date, 1);
    datePicker.value = state.date;
    onStateChange('date');
  };

  todayBtn.onclick = () => {
    state.date = state.demoToday;
    datePicker.value = state.date;
    onStateChange('date');
  };

  dataBadgeBtn.onclick = () => {
    state.liveApiBadge = !state.liveApiBadge;
    renderTopBadges(state);
  };
}

export function renderTopBadges(state) {
  const dataDot = document.getElementById('data-source-dot');
  const dataText = document.getElementById('data-source-text');
  if (state.liveApiBadge) {
    dataDot.className = 'status-dot dot-live';
    dataText.textContent = 'Live API';
  } else {
    dataDot.className = 'status-dot dot-teal';
    dataText.textContent = `Nightly drop: ${state.dataAsOf}`;
  }

  const voiceDot = document.getElementById('voice-status-dot');
  const voiceText = document.getElementById('voice-status-text');
  if (state.voiceFallback) {
    voiceDot.className = 'status-dot dot-warn';
    voiceText.textContent = 'Voice: fallback: scripted';
  } else if (state.voiceMode === 'live') {
    voiceDot.className = 'status-dot dot-live';
    voiceText.textContent = 'Voice: Grok Voice (live)';
  } else {
    voiceDot.className = 'status-dot dot-teal';
    voiceText.textContent = 'Voice: scripted';
  }
}

export function renderKpiStrip(kpis) {
  if (!kpis) return;
  const fillEl = document.getElementById('kpi-fill-rate');
  const openEl = document.getElementById('kpi-open-hours');
  const slotsEl = document.getElementById('kpi-slots-recovered');
  const prodEl = document.getElementById('kpi-prod-recovered');

  if (fillEl) fillEl.textContent = `${kpis.fill_rate}%`;
  if (openEl) openEl.textContent = `${kpis.open_hours_week} hrs`;
  if (slotsEl) slotsEl.textContent = `${kpis.slots_recovered}`;
  if (prodEl) prodEl.textContent = formatCurrency(kpis.production_recovered);
}

export async function refreshKpiStrip(state) {
  try {
    const data = await apiFetch(`/api/practices`);
    const match = (data.practices || []).find((p) => p.practice_id === state.practiceId);
    if (match && match.summary_kpis) {
      renderKpiStrip(match.summary_kpis);
    }
  } catch (err) {
    console.error('Failed to refresh KPI strip:', err);
  }
}
