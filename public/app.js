import {
  apiFetch,
  escapeHtml,
  initShellControls,
  refreshKpiStrip,
  renderKpiStrip,
  renderTopBadges,
} from './js/shell.js';
import { renderScheduleScreen } from './js/schedule.js';
import { renderSlotFinderScreen } from './js/slotfinder.js';
import { renderHubScreen, updateNavOpenSlotCount } from './js/hub.js';
import { initOutreachModule } from './js/outreach.js';
import { renderPreferencesScreen } from './js/prefs.js';
import { initVoiceModule } from './js/voice.js';
import { renderInsightsScreen } from './js/insights.js';
import { initPresenterMenu } from './js/presenter.js';
import { renderPatientBookingScreen } from './js/patientbooking.js';

export const appState = {
  demoToday: '2026-11-18',
  date: '2026-11-18',
  dataAsOf: 'Nov 17, 11:40 PM',
  practiceId: 'PRAC_LINCOLN',
  providerId: 'PROV_PILOT',
  practices: [],
  providers: [],
  operatories: [],
  productionTypes: [],
  liveApiBadge: false,
  voiceMode: 'scripted',
  voiceFallback: false,
  speechEnabled: true,
  scheduleView: 'day',
  selectedSlotId: null,
  tierOrder: 'A_FIRST',
  lastFlashedAppointmentId: null,
  lastFlashedSlotId: null,
  lastFlashedPrefId: null,
  slotFinderPrefill: null,
  refreshOpenSlotBadge: null,
};

function renderHubShellPlaceholder(container) {
  container.innerHTML = `
    <div class="hub-grid">
      <section class="hub-pane">
        <div class="pane-header">
          <h2 class="pane-title">Cancellation Queue</h2>
          <span class="chip">0 open</span>
        </div>
        <div class="pane-body">
          <div class="empty-state">
            <div class="empty-state-title">No open slots yet</div>
            <div>When a patient cancels or moves up, open surgical slots appear here automatically.</div>
          </div>
        </div>
      </section>

      <section class="hub-pane">
        <div class="pane-header">
          <h2 class="pane-title">Ranked Candidates</h2>
          <span class="chip chip-teal">Unscheduled first</span>
        </div>
        <div class="pane-body">
          <div class="empty-state">
            <div class="empty-state-title">Select a slot</div>
            <div>Pick an open slot on the left to review ranked Tier A &amp; Tier B patients, reasons, and Coordinator Lead approval.</div>
          </div>
        </div>
      </section>

      <section class="hub-pane">
        <div class="pane-header">
          <h2 class="pane-title">Context &amp; Outreach</h2>
        </div>
        <div class="pane-body">
          <div class="empty-state">
            <div class="empty-state-title">Coordinator Copilot Ready</div>
            <div>Live call activity, outreach logs, and day context appear here.</div>
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderComingScreenPlaceholder(container, title, copy) {
  container.innerHTML = `
    <div class="card" style="padding:32px;max-width:680px;margin:24px auto;">
      <div class="empty-state-title">${escapeHtml(title)}</div>
      <p style="color:var(--ink-muted);margin:8px 0 0;">${escapeHtml(copy)}</p>
    </div>
  `;
}

const routeHandlers = {
  hub: async (host) => renderHubScreen(host, appState),
  schedule: async (host) => renderScheduleScreen(host, appState),
  'slot-finder': async (host) => renderSlotFinderScreen(host, appState),
  preferences: async (host) => renderPreferencesScreen(host, appState),
  insights: async (host) => renderInsightsScreen(host, appState),
  'patient-booking': async (host) => renderPatientBookingScreen(host, appState),
};

export function registerRoute(name, handler) {
  routeHandlers[name] = handler;
}

export function navigateTo(route) {
  const target = `#/${route}`;
  if (window.location.hash === target) {
    renderActiveRoute().catch((err) => console.error('Route error:', err));
  } else {
    window.location.hash = target;
  }
}

export function getCurrentRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  return routeHandlers[raw] ? raw : 'hub';
}

export async function renderActiveRoute() {
  const route = getCurrentRoute();
  document.querySelectorAll('.nav-link').forEach((link) => {
    link.classList.toggle('active', link.dataset.route === route);
  });
  const host = document.getElementById('screen-host');
  const handler = routeHandlers[route] || routeHandlers.hub;
  await handler(host, appState);
}

async function boot() {
  const [meta, pracRes, voiceRes] = await Promise.all([
    apiFetch('/api/meta'),
    apiFetch('/api/practices'),
    apiFetch('/api/voice/mode'),
  ]);

  appState.demoToday = meta.demo_today || '2026-11-18';
  appState.date = appState.demoToday;
  appState.dataAsOf = meta.data_as_of || 'Nov 17, 11:40 PM';
  appState.practices = pracRes.practices || meta.practices || [];
  appState.providers = meta.providers || [];
  appState.operatories = meta.operatories || [];
  appState.productionTypes = meta.production_types || [];
  appState.practiceId = meta.pilot_practice?.practice_id || 'PRAC_LINCOLN';
  appState.providerId = meta.pilot_provider?.provider_id || 'PROV_PILOT';
  appState.voiceMode = voiceRes.mode || 'scripted';

  initShellControls(appState, async () => {
    await refreshKpiStrip(appState);
    await updateNavOpenSlotCount(appState);
    await renderActiveRoute();
  });

  appState.refreshOpenSlotBadge = () => updateNavOpenSlotCount(appState);
  initOutreachModule(appState);
  initVoiceModule(appState, navigateTo);
  initPresenterMenu(appState, navigateTo);
  await updateNavOpenSlotCount(appState);

  renderTopBadges(appState);
  const initialPrac = appState.practices.find((p) => p.practice_id === appState.practiceId);
  if (initialPrac?.summary_kpis) {
    renderKpiStrip(initialPrac.summary_kpis);
  } else {
    await refreshKpiStrip(appState);
  }

  window.addEventListener('hashchange', () => {
    renderActiveRoute().catch((err) => console.error('Route error:', err));
  });

  if (!window.location.hash) {
    window.location.hash = '#/hub';
  } else {
    await renderActiveRoute();
  }
}

boot().catch((err) => {
  console.error('Failed to boot Schedule Oracle:', err);
});
