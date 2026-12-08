#!/usr/bin/env node
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const BASE_URL = 'http://127.0.0.1:3000';
const MEDIA_DIR = '/cursor/stores/bc-e09dcb79-78ea-479c-9f7e-28f41220cf85/media';

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchChrome(debugPort = 9222) {
  const userDataDir = `/tmp/chrome-e2e-${Date.now()}`;
  const proc = spawn(
    '/usr/local/bin/google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--window-size=1280,720',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json`);
      if (res.ok) {
        const pages = await res.json();
        const page = pages.find((p) => p.type === 'page');
        if (page && page.webSocketDebuggerUrl) {
          return { proc, wsUrl: page.webSocketDebuggerUrl };
        }
      }
    } catch (_) {}
    await delay(200);
  }
  proc.kill();
  throw new Error('Failed to connect to headless Chrome CDP');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });

    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value || a.description || '').join(' ');
        this.consoleErrors.push(text);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('DOM.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async waitForSelector(selector, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const exists = await this.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (exists) return true;
      await delay(120);
    }
    throw new Error(`Timeout waiting for selector: ${selector}`);
  }

  async screenshot(outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
    });
    fs.writeFileSync(outFile, Buffer.from(data, 'base64'));
  }

  close() {
    this.ws.close();
  }
}

async function auditScreenLayout(cdp, screenName) {
  const metrics = await cdp.eval(`(() => {
    const scrollW = document.documentElement.scrollWidth;
    const clientW = document.documentElement.clientWidth;
    let minFont = 999;
    let minEl = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const txt = walker.currentNode.nodeValue.trim();
      if (!txt) continue;
      const el = walker.currentNode.parentElement;
      if (!el) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const px = parseFloat(style.fontSize);
      if (px < minFont) {
        minFont = px;
        minEl = el.tagName + '.' + el.className + ':' + txt.slice(0, 24);
      }
    }
    return { scrollW, clientW, minFont, minEl };
  })()`);

  assert(
    metrics.scrollW <= 1280,
    `[${screenName}] Horizontal overflow: scrollWidth=${metrics.scrollW} > 1280`
  );
  assert(
    metrics.minFont >= 14,
    `[${screenName}] Font below 14px: ${metrics.minFont}px on ${metrics.minEl}`
  );
  console.log(`[audit:${screenName}] OK — width=${metrics.scrollW}/${metrics.clientW}px, minFont=${metrics.minFont}px`);
}

async function runFullDemoRun(cdp, runNumber, saveScreenshots = false) {
  console.log(`\n--- Starting Full End-to-End Demo Run #${runNumber} ---`);

  // Reset server state cleanly
  await fetch(`${BASE_URL}/api/reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

  await cdp.send('Page.navigate', { url: `${BASE_URL}/#/hub` });
  await cdp.waitForSelector('#simulate-inbound-btn');
  await delay(350);
  // Mute browser speechSynthesis during headless automation for crisp speed
  await cdp.eval(`window.speechSynthesis && window.speechSynthesis.cancel()`);
  await auditScreenLayout(cdp, 'Hub (Start)');

  // Step 1: Schedule View — Friday Nov 20 (Megan Alvarez 9:00 AM Room 1)
  await cdp.eval(`(() => {
    const picker = document.getElementById('date-picker');
    picker.value = '2026-11-20';
    picker.dispatchEvent(new Event('change'));
    window.location.hash = '#/schedule';
  })()`);
  await cdp.waitForSelector('.day-grid-body');
  await delay(400);
  await auditScreenLayout(cdp, 'Schedule (Fri Nov 20)');

  const hasMeganCard = await cdp.eval(
    `document.body.innerText.includes('Megan Alvarez') && document.querySelectorAll('.op-track').length === 6`
  );
  assert(hasMeganCard, 'Megan Alvarez card and 6 operatory columns visible on Fri Nov 20');

  if (saveScreenshots) {
    await cdp.screenshot(path.join(MEDIA_DIR, 'schedule-grid.png'));
  }

  // Step 2: Hub — Simulate Inbound Call (Scenario 1)
  await cdp.eval(`window.location.hash = '#/hub'`);
  await cdp.waitForSelector('#simulate-inbound-btn');
  await delay(250);
  await cdp.eval(`document.getElementById('simulate-inbound-btn').click()`);
  await cdp.waitForSelector('#cp-next-btn');

  // Advance through scripted call quickly using "Next line" button
  for (let step = 0; step < 9; step += 1) {
    await delay(220);
    await cdp.eval(`(() => {
      const btn = document.getElementById('cp-next-btn');
      if (btn) btn.click();
    })()`);
  }

  // Wait for Hub ranked candidates to render for Friday Nov 20 slot
  await cdp.waitForSelector('.cand-row');
  await delay(400);

  // Close call slide-over drawer so full 3-pane Hub is clearly visible, and expand Excluded list!
  await cdp.eval(`(() => {
    const closeBtn = document.getElementById('cp-close-btn');
    if (closeBtn) closeBtn.click();
    const exclBtn = document.getElementById('excluded-toggle-btn');
    if (exclBtn) exclBtn.click();
  })()`);
  await delay(300);
  await auditScreenLayout(cdp, 'Hub (After Cancel + Ranked Candidates + Exclusions)');

  const hubText = await cdp.eval(`document.getElementById('screen-host').innerText`);
  assert(hubText.includes('Jordan Price') && hubText.includes('Linda Haversham') && hubText.includes('Samuel Ortiz'), 'Ranked candidates shown');
  assert(hubText.includes('Thomas Greer') && hubText.includes('Rachel Kim') && hubText.includes('Dev Patel'), 'Excluded story patients shown');

  if (saveScreenshots) {
    await cdp.screenshot(path.join(MEDIA_DIR, 'backfill-hub.png'));
  }

  // Step 3: Approve Outreach & Skip Ahead to verify slot fills + KPIs rise
  await cdp.eval(`document.getElementById('approve-outreach-btn').click()`);
  await cdp.waitForSelector('#outreach-skip-btn');
  await cdp.eval(`document.getElementById('outreach-skip-btn').click()`);
  // Poll up to 4s for Hub re-render showing Filled status
  for (let w = 0; w < 25; w += 1) {
    const txt = await cdp.eval(`document.getElementById('screen-host').innerText`);
    if (txt.includes('Filled') && txt.includes('Accepted')) break;
    await delay(180);
  }

  const afterOutreachText = await cdp.eval(`document.getElementById('screen-host').innerText`);
  assert(afterOutreachText.includes('Filled') && afterOutreachText.includes('Accepted'), 'Outreach filled slot with Linda');

  if (saveScreenshots) {
    await cdp.screenshot(path.join(MEDIA_DIR, 'outreach-approved-filled.png'));
  }

  // Step 4: Slot Finder & In-Room Consult Mode
  await cdp.eval(`window.location.hash = '#/slot-finder'`);
  await cdp.waitForSelector('#enter-inroom-btn');
  await delay(300);
  await auditScreenLayout(cdp, 'Slot Finder');

  await cdp.eval(`document.getElementById('enter-inroom-btn').click()`);
  await cdp.waitForSelector('.inroom-card');
  await delay(300);
  await auditScreenLayout(cdp, 'Slot Finder (In-Room Overlay)');
  await cdp.eval(`document.getElementById('exit-inroom-btn').click()`);
  await delay(200);

  // Step 5: Surgeon Preferences (Scenario 2: 15-min extraction gap + Before/After + Feedback rule)
  await cdp.eval(`window.location.hash = '#/preferences'`);
  await cdp.waitForSelector('#pref-chat-input');
  await delay(300);

  // Click quick chip 0 ("Moving forward I need 15 minutes between my extractions.")
  await cdp.eval(`document.querySelectorAll('[data-phrase]')[0].click()`);
  await cdp.waitForSelector('#save-pref-btn');
  await delay(200);
  await cdp.eval(`document.getElementById('save-pref-btn').click()`);
  await cdp.waitForSelector('.pref-compare-card');
  await delay(350);
  await auditScreenLayout(cdp, 'Preferences (15m Gap Rule Saved + Before/After)');

  const prefCompareText = await cdp.eval(`document.querySelector('.pref-compare-card').innerText`);
  assert(prefCompareText.includes('8:30 AM') && prefCompareText.includes('8:45 AM'), 'Before 8:30 AM -> After 8:45 AM displayed');

  if (saveScreenshots) {
    await cdp.screenshot(path.join(MEDIA_DIR, 'surgeon-preferences.png'));
  }

  // Also test Tuesday query & Friday bone graft feedback rule
  await cdp.eval(`document.querySelectorAll('[data-phrase]')[1].click()`);
  await delay(250);
  await cdp.eval(`document.querySelectorAll('[data-phrase]')[2].click()`);
  await cdp.waitForSelector('#save-pref-btn');
  await cdp.eval(`document.getElementById('save-pref-btn').click()`);
  await delay(300);

  // Step 6: Insights Screen
  await cdp.eval(`window.location.hash = '#/insights'`);
  await cdp.waitForSelector('.insights-kpi-grid');
  await delay(350);
  await auditScreenLayout(cdp, 'Insights');

  if (saveScreenshots) {
    await cdp.screenshot(path.join(MEDIA_DIR, 'insights-view.png'));
  }

  // Step 7: Patient Booking Stretch Screen + '?' Presenter Menu
  await cdp.eval(`window.location.hash = '#/patient-booking'`);
  await cdp.waitForSelector('#pb-proc');
  await delay(250);
  await auditScreenLayout(cdp, 'Patient Booking');

  // Press '?' to open Presenter Jump Menu
  await cdp.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
  await cdp.waitForSelector('.presenter-jumps-list');
  await delay(200);
  await auditScreenLayout(cdp, 'Presenter Jump Menu');

  // Click Reset (index 0) in Presenter Menu
  await cdp.eval(`document.querySelector('[data-jump-idx="0"]').click()`);
  await delay(350);

  assert.strictEqual(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join('; ')}`);
  assert.strictEqual(cdp.pageErrors.length, 0, `Page errors: ${cdp.pageErrors.join('; ')}`);
  console.log(`--- Demo Run #${runNumber} Cleanly Verified (0 console/page errors) ---`);
}

(async () => {
  const { proc, wsUrl } = await launchChrome(9224);
  const cdp = new CdpClient(wsUrl);
  try {
    await cdp.connect();
    await runFullDemoRun(cdp, 1, true);
    await runFullDemoRun(cdp, 2, false);
    console.log('\nALL BROWSER E2E RUNS & WALKTHROUGH SCREENSHOTS SUCCEEDED!');
  } finally {
    cdp.close();
    proc.kill();
  }
})().catch((err) => {
  console.error('E2E Browser Verification Failed:', err);
  process.exit(1);
});
