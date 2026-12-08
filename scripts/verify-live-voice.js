#!/usr/bin/env node
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const BASE_URL = 'http://127.0.0.1:3000';
const MEDIA_OUT = '/cursor/stores/bc-e09dcb79-78ea-479c-9f7e-28f41220cf85/media/live-grok-voice.png';

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchChrome(debugPort = 9226) {
  const userDataDir = `/tmp/chrome-live-voice-${Date.now()}`;
  const proc = spawn(
    '/usr/local/bin/google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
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
  throw new Error('Failed to launch headless Chrome');
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 1;
    this.pending = new Map();
    this.consoleLogs = [];
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    await new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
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
      if (msg.method === 'Runtime.consoleAPICalled') {
        const txt = (msg.params?.args || []).map((a) => a.value || a.description || '').join(' ');
        this.consoleLogs.push(`[${msg.params.type}] ${txt}`);
        if (msg.params?.type === 'error') this.consoleErrors.push(txt);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });
    await this.send('Page.enable');
    await this.send('Runtime.enable');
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
      throw new Error(`Eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async waitFor(predicateExpr, timeoutMs = 18000, label = 'condition') {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const val = await this.eval(predicateExpr);
      if (val) return val;
      await delay(250);
    }
    throw new Error(`Timeout waiting for ${label}`);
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

(async () => {
  await fetch(`${BASE_URL}/api/reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

  const { proc, wsUrl } = await launchChrome(9226);
  const cdp = new CdpSession(wsUrl);

  try {
    await cdp.connect();
    await cdp.send('Page.navigate', { url: `${BASE_URL}/#/hub` });
    await cdp.waitFor(`Boolean(document.getElementById('simulate-inbound-btn'))`, 8000, 'Hub load');
    await delay(400);

    // 1. Verify top-bar voice badge reads "Voice: Grok Voice (live)"
    const topVoiceBadge = await cdp.eval(`document.getElementById('voice-status-text').innerText`);
    console.log('Top voice badge:', topVoiceBadge);
    assert.strictEqual(topVoiceBadge, 'Voice: Grok Voice (live)', 'Must display live Grok Voice badge');

    // 2. Click "Simulate inbound call" -> connects browser WebSocket directly to wss://api.x.ai/v1/realtime
    await cdp.eval(`document.getElementById('simulate-inbound-btn').click()`);
    await cdp.waitFor(`Boolean(document.getElementById('cp-mode-chip'))`, 6000, 'Call panel open');

    // Wait for first live Grok Voice greeting transcript to stream in (<5s, zero fallback!)
    await cdp.waitFor(
      `document.querySelectorAll('#cp-transcript .cp-line-agent').length >= 1 && document.querySelector('#cp-transcript .cp-line-agent .cp-text').innerText.length > 20`,
      12000,
      'Live Grok Voice greeting'
    );
    await delay(1200);

    const panelMode1 = await cdp.eval(`document.getElementById('cp-mode-chip').innerText`);
    assert.strictEqual(panelMode1, 'Grok Voice (live)', 'Must stay in Grok Voice (live) without fallback');
    console.log('Greeting streamed! Panel mode:', panelMode1);

    // 3. Click "Next line" #1 ("Hi, this is Megan Alvarez. I can't make my appointment Friday anymore. I need to cancel.")
    await cdp.eval(`document.getElementById('cp-next-btn').click()`);
    // Wait for live Grok Voice to invoke lookup_appointment AND cancel_appointment against our local API!
    await cdp.waitFor(
      `document.getElementById('cp-timeline').innerText.includes('Cancelled appointment')`,
      20000,
      'lookup_appointment + cancel_appointment tool roundtrip'
    );
    await delay(2200);
    console.log('Step 1 tool roundtrip complete (lookup + cancel)!');

    // 4. Click "Next line" #2 ("Yes, Tuesday morning would be great.")
    await cdp.eval(`document.getElementById('cp-next-btn').click()`);
    await cdp.waitFor(
      `document.getElementById('cp-timeline').innerText.includes('Found 3 slots')`,
      20000,
      'find_slots tool roundtrip'
    );
    await delay(2500);
    console.log('Step 2 tool roundtrip complete (find_slots)!');

    // 5. Click "Next line" #3 ("Tuesday at 8 works.")
    await cdp.eval(`document.getElementById('cp-next-btn').click()`);
    await cdp.waitFor(
      `document.getElementById('cp-timeline').innerText.includes('Booked reschedule')`,
      20000,
      'book_slot tool roundtrip'
    );
    await delay(2500);
    console.log('Step 3 tool roundtrip complete (book_slot)!');

    // Assert STILL in live mode (never fell back!)
    const finalTopBadge = await cdp.eval(`document.getElementById('voice-status-text').innerText`);
    const finalPanelMode = await cdp.eval(`document.getElementById('cp-mode-chip').innerText`);
    assert.strictEqual(finalTopBadge, 'Voice: Grok Voice (live)');
    assert.strictEqual(finalPanelMode, 'Grok Voice (live)');

    // Capture screenshot while live Call Copilot panel shows live transcript + understood fields + all 4 live tool actions + Ranked Candidates behind it!
    await cdp.screenshot(MEDIA_OUT);
    console.log('Saved screenshot:', MEDIA_OUT);

    // Print full live transcript & action timeline for verification log
    const liveSummary = await cdp.eval(`({
      transcript: Array.from(document.querySelectorAll('#cp-transcript .cp-line')).map(el => el.innerText.replace(/\\n+/g, ': ')),
      understood: document.querySelector('.cp-understood-grid').innerText.replace(/\\n+/g, ' | '),
      actions: Array.from(document.querySelectorAll('#cp-timeline .cp-action-item')).map(el => el.innerText),
    })`);
    console.log('Live Call Copilot state:', JSON.stringify(liveSummary, null, 2));

    // Verify backend workbook state: Megan's Friday Nov 20 open slot is in queue AND Megan is rebooked on Tue Nov 24 08:00!
    const openSlotsRes = await (await fetch(`${BASE_URL}/api/open-slots?practice=PRAC_LINCOLN`)).json();
    assert(openSlotsRes.slots.some((s) => s.date === '2026-11-20' && s.start === '09:00'), 'Fri Nov 20 09:00 slot opened');

    const tueSched = await (await fetch(`${BASE_URL}/api/schedule?practice=PRAC_LINCOLN&date=2026-11-24&view=day`)).json();
    const allTueAppts = tueSched.columns.flatMap((c) => c.appointments);
    assert(
      allTueAppts.some((a) => a.patient_name === 'Megan Alvarez' && a.start === '08:00'),
      'Megan Alvarez booked on Tue Nov 24 at 08:00 AM via live Grok Voice tool call!'
    );

    assert.strictEqual(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join('; ')}`);
    assert.strictEqual(cdp.pageErrors.length, 0, `Page errors: ${cdp.pageErrors.join('; ')}`);
    console.log('LIVE GROK VOICE END-TO-END BROWSER SCENARIO 1 VERIFIED!');
  } finally {
    cdp.close();
    proc.kill();
  }
})().catch((err) => {
  console.error('Live Grok Voice browser test failed:', err);
  process.exit(1);
});
