import {
  apiFetch,
  closeDrawer,
  closeModal,
  escapeHtml,
  openModal,
  refreshKpiStrip,
  renderTopBadges,
  showToast,
} from './shell.js';
import { updateNavOpenSlotCount } from './hub.js';

const SNAPSHOT_JUMPS = [
  {
    id: '',
    label: 'Reset to Demo Start State',
    desc: 'Hub · Clean start state, empty queue, Megan booked Fri Nov 20 9:00 AM',
    route: 'hub',
  },
  {
    id: 'after-cancel',
    label: 'Jump: After Cancel',
    desc: 'Hub · Megan rescheduled to Tue Nov 24 8:00 AM; Friday 9:00 AM slot open & ranked',
    route: 'hub',
  },
  {
    id: 'after-approval',
    label: 'Jump: After Approval & Outreach',
    desc: 'Hub · Coordinator Lead approved top 3; Jordan declined, Linda accepted, slot Filled',
    route: 'hub',
  },
  {
    id: 'after-preference',
    label: 'Jump: After Preference Saved',
    desc: 'Preferences · 15-min extraction gap rule saved; Thu 8:30 AM → 8:45 AM Before/After view',
    route: 'preferences',
    hydrateComparison: 'gap_15',
  },
  {
    id: 'after-feedback',
    label: 'Jump: After Feedback Rule',
    desc: 'Preferences · "No bone grafts on Fridays" rule saved from surgeon feedback',
    route: 'preferences',
    hydrateComparison: 'no_bg_fri',
  },
];

export function initPresenterMenu(appState, navigateToRoute) {
  async function applySnapshotJump(jump) {
    closeModal();
    closeDrawer();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const body = jump.id ? { snapshot: jump.id } : {};
    await apiFetch('/api/reset', { method: 'POST', body });

    appState.practiceId = 'PRAC_LINCOLN';
    appState.providerId = 'PROV_PILOT';
    appState.selectedSlotId = null;
    appState.activeApprovalId = null;
    appState.prefChatByProvider = {};
    appState.latestPrefComparison = null;

    const pracSelect = document.getElementById('practice-select');
    if (pracSelect) pracSelect.value = 'PRAC_LINCOLN';

    // Hydrate Before vs After comparison card when jumping directly to Preferences snapshots
    if (jump.hydrateComparison === 'gap_15') {
      const afterRes = await apiFetch('/api/slots/suggest', {
        method: 'POST',
        body: {
          provider_id: 'PROV_PILOT',
          production_code: 'EXT',
          preferred_days: ['Thu'],
          preferred_time: 'morning',
          urgency: 'soon',
        },
      });
      appState.latestPrefComparison = {
        sample_label: 'Simple extraction · Thursday morning',
        before_slots: [
          {
            date: '2026-11-19',
            start_12h: '8:30 AM',
            room_name: 'Room 2',
            why: 'Matches preferred Thu · Morning window · Cleanly abuts 8:00 AM extraction',
          },
          ...(afterRes.slots || []).slice(1),
        ],
        after_slots: afterRes.slots || [],
      };
      appState.lastFlashedPrefId = 'PREF_009';
    } else if (jump.hydrateComparison === 'no_bg_fri') {
      const afterRes = await apiFetch('/api/slots/suggest', {
        method: 'POST',
        body: {
          provider_id: 'PROV_PILOT',
          production_code: 'BG',
          preferred_days: ['Fri'],
          preferred_time: 'morning',
          urgency: 'routine',
        },
      });
      appState.latestPrefComparison = {
        sample_label: 'Extraction with bone graft · Fridays',
        before_slots: [
          {
            date: '2026-11-27',
            start_12h: '8:00 AM',
            room_name: 'Room 1',
            why: 'Matches preferred Fri · Morning surgery block',
          },
        ],
        after_slots: (afterRes.slots || []).filter((s) => s.weekday === 'Fri'),
      };
      appState.lastFlashedPrefId = 'PREF_010';
    }

    await updateNavOpenSlotCount(appState);
    await refreshKpiStrip(appState);
    navigateToRoute(jump.route);
    showToast(`Loaded state: ${jump.label}`);
  }

  function openPresenterDialog() {
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <div>
          <span class="chip chip-indigo">Presenter Safety Menu (shortcut: ?)</span>
          <h2 style="margin:6px 0 0;font-size:18px;">Instant Demo State Jumps &amp; Audio Controls</h2>
        </div>
        <button type="button" class="btn-icon" id="pres-close-btn">&times;</button>
      </div>

      <div class="presenter-jumps-list">
        ${SNAPSHOT_JUMPS.map(
          (j, idx) => `
          <button type="button" class="presenter-jump-btn" data-jump-idx="${idx}">
            <div style="font-weight:700;font-size:15px;">${escapeHtml(j.label)}</div>
            <div style="font-size:14px;color:var(--ink-muted);margin-top:2px;">${escapeHtml(
              j.desc
            )}</div>
          </button>
        `
        ).join('')}
      </div>

      <div class="presenter-toggles-row">
        <div class="presenter-toggle-box">
          <div style="font-weight:700;font-size:14px;">Voice Engine Mode</div>
          <div class="segmented" style="margin-top:6px;">
            <button type="button" class="segmented-btn ${
              appState.voiceMode === 'scripted' ? 'active' : ''
            }" data-pres-voice="scripted">Scripted</button>
            <button type="button" class="segmented-btn ${
              appState.voiceMode === 'live' ? 'active' : ''
            }" data-pres-voice="live">Grok Voice (Live)</button>
          </div>
        </div>

        <div class="presenter-toggle-box">
          <div style="font-weight:700;font-size:14px;">Browser Speech Audio</div>
          <div class="segmented" style="margin-top:6px;">
            <button type="button" class="segmented-btn ${
              appState.speechEnabled ? 'active' : ''
            }" data-pres-speech="on">Speech On</button>
            <button type="button" class="segmented-btn ${
              !appState.speechEnabled ? 'active' : ''
            }" data-pres-speech="off">Muted</button>
          </div>
        </div>
      </div>
    `);

    document.getElementById('pres-close-btn').onclick = closeModal;

    document.querySelectorAll('[data-jump-idx]').forEach((btn) => {
      btn.onclick = () => {
        const jump = SNAPSHOT_JUMPS[Number(btn.dataset.jumpIdx)];
        if (jump) applySnapshotJump(jump);
      };
    });

    document.querySelectorAll('[data-pres-voice]').forEach((btn) => {
      btn.onclick = async () => {
        const chosen = btn.dataset.presVoice;
        const res = await apiFetch('/api/voice/mode', {
          method: 'POST',
          body: { mode: chosen },
        });
        appState.voiceMode = res.mode;
        appState.voiceFallback = false;
        renderTopBadges(appState);
        openPresenterDialog();
      };
    });

    document.querySelectorAll('[data-pres-speech]').forEach((btn) => {
      btn.onclick = () => {
        appState.speechEnabled = btn.dataset.presSpeech === 'on';
        if (!appState.speechEnabled && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        openPresenterDialog();
      };
    });
  }

  window.addEventListener('keydown', (ev) => {
    const tag = (ev.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target?.isContentEditable) {
      return;
    }
    if (ev.key === '?' || (ev.shiftKey && ev.key === '/')) {
      ev.preventDefault();
      const backdrop = document.getElementById('modal-backdrop');
      if (backdrop && !backdrop.hidden) {
        closeModal();
      } else {
        openPresenterDialog();
      }
    } else if (ev.key === 'Escape') {
      closeModal();
      closeDrawer();
    }
  });
}
