import {
  apiFetch,
  closeModal,
  escapeHtml,
  formatDateHuman,
  openModal,
  showToast,
} from './shell.js';

const EXAMPLE_CHIPS = [
  'Moving forward I need 15 minutes between my extractions.',
  'What are my preferences on Tuesday?',
  "The tool put a bone graft on a Friday. I don't want that.",
  'Surgeries only before 11:30 AM',
];

export async function renderPreferencesScreen(container, state) {
  const practiceProviders = state.providers.filter((p) => p.practice_id === state.practiceId);
  if (!practiceProviders.some((p) => p.provider_id === state.providerId) && practiceProviders[0]) {
    state.providerId = practiceProviders[0].provider_id;
  }

  // Persist chat messages & latest comparison on state so jumping or interacting stays smooth
  if (!state.prefChatByProvider) state.prefChatByProvider = {};
  if (!state.prefChatByProvider[state.providerId]) {
    const provObj = state.providers.find((p) => p.provider_id === state.providerId);
    state.prefChatByProvider[state.providerId] = [
      {
        role: 'assistant',
        text: `Hi ${
          provObj?.display_name || 'Doctor'
        } — ask about your current schedule rules, state a new preference, or share feedback on a booking. Nothing changes until you confirm.`,
      },
    ];
  }

  let pendingProposal = null;

  async function loadRules() {
    const res = await apiFetch(`/api/prefs?provider=${encodeURIComponent(state.providerId)}`);
    return res.rules || [];
  }

  async function openImportModal() {
    const data = await apiFetch('/api/prefs/import', { method: 'POST', body: {} });
    const rows = data.mappings || [];
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;font-size:18px;">Legacy Preference Cheat-Sheet Import</h2>
          <div style="font-size:14px;color:var(--ink-muted);">12 unstructured Excel notes from <code>pref_excel_raw</code> mapped into live structured rules.</div>
        </div>
        <button type="button" class="btn-icon" id="import-modal-close">&times;</button>
      </div>
      <div class="pref-import-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Provider</th>
              <th>Legacy Raw Excel Note</th>
              <th>Structured Rule Type</th>
              <th>Parsed Rule Summary</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr>
                <td>${r.row}</td>
                <td><strong>${escapeHtml(r.provider_name)}</strong><div style="color:var(--ink-muted);font-size:14px;">${escapeHtml(
                  r.location
                )}</div></td>
                <td style="font-family:monospace;font-size:14px;background:#fffbeb;">${escapeHtml(
                  r.raw_text
                )}</td>
                <td><span class="chip chip-indigo">${escapeHtml(
                  r.mapped_rule_type
                )}</span> <span class="chip">${escapeHtml(r.mapped_weekday)}</span></td>
                <td>${escapeHtml(r.mapped_summary)}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:14px;">
        <button type="button" class="btn btn-primary" id="import-modal-done">Done</button>
      </div>
    `);

    const modalCard = document.getElementById('modal-card');
    modalCard.style.width = '880px';
    document.getElementById('import-modal-close').onclick = () => {
      modalCard.style.width = '';
      closeModal();
    };
    document.getElementById('import-modal-done').onclick = () => {
      modalCard.style.width = '';
      closeModal();
    };
  }

  async function handleUserMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;

    const history = state.prefChatByProvider[state.providerId];
    history.push({ role: 'user', text });
    pendingProposal = null;

    const parsed = await apiFetch('/api/prefs/parse', {
      method: 'POST',
      body: { provider_id: state.providerId, text },
    });

    if (parsed.intent === 'query') {
      const bullets = (parsed.rules || []).map((r) => `• ${r.sentence}`).join('\n');
      history.push({
        role: 'assistant',
        text: `${parsed.reply}\n${bullets}`,
      });
    } else if (parsed.rule) {
      pendingProposal = parsed;
      history.push({
        role: 'assistant',
        text:
          parsed.intent === 'feedback'
            ? `Got it — I turned that feedback into a structured scheduling rule. Review and confirm below to activate it immediately:`
            : `I parsed that into a structured rule for your schedule. Confirm below to save it to the reference table:`,
      });
    }

    await renderAll();
  }

  async function renderAll() {
    const rules = await loadRules();
    const history = state.prefChatByProvider[state.providerId] || [];
    const comparison = state.latestPrefComparison || null;

    const comparisonHtml = comparison
      ? `
        <div class="card pref-compare-card">
          <div class="pref-compare-head">
            <div>
              <span class="chip chip-good">Live Scheduler Impact</span>
              <strong style="margin-left:8px;font-size:15px;">Before vs. After · ${escapeHtml(
                comparison.sample_label
              )}</strong>
            </div>
          </div>
          <div class="pref-compare-cols">
            <div class="pref-compare-box">
              <div class="pref-compare-label">Before Rule</div>
              ${renderMiniSlotList(comparison.before_slots, false)}
            </div>
            <div class="pref-compare-box pref-compare-after">
              <div class="pref-compare-label">After Rule Saved (Live)</div>
              ${renderMiniSlotList(comparison.after_slots, true)}
            </div>
          </div>
        </div>
      `
      : '';

    const confirmCardHtml = pendingProposal?.rule
      ? `
        <div class="confirm-rule-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="chip ${
              pendingProposal.intent === 'feedback' ? 'chip-warn' : 'chip-teal'
            }">
              ${
                pendingProposal.intent === 'feedback'
                  ? 'Feedback → Rule Proposal'
                  : 'New Rule Confirmation'
              }
            </span>
            <span style="font-size:14px;color:var(--ink-muted);">Day: <strong>${escapeHtml(
              pendingProposal.rule.weekday || 'ALL'
            )}</strong> · Type: <code>${escapeHtml(pendingProposal.rule.rule_type)}</code></span>
          </div>
          <div style="font-size:16px;font-weight:700;margin-top:8px;">${escapeHtml(
            pendingProposal.rule.note
          )}</div>
          <div style="font-size:14px;color:var(--ink-muted);margin-top:4px;">
            Parameters: <code>${escapeHtml(JSON.stringify(pendingProposal.rule.params))}</code>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <button type="button" class="btn btn-secondary btn-compact" id="cancel-pref-btn">Cancel</button>
            <button type="button" class="btn btn-primary btn-compact" id="save-pref-btn">Save Rule</button>
          </div>
        </div>
      `
      : '';

    container.innerHTML = `
      <div class="prefs-header">
        <div style="display:flex;align-items:center;gap:12px;">
          <h1 class="schedule-heading">Surgeon Preferences</h1>
          <select id="pref-provider-select" class="control-select">
            ${practiceProviders
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.provider_id)}" ${
                    p.provider_id === state.providerId ? 'selected' : ''
                  }>${escapeHtml(p.display_name)}</option>`
              )
              .join('')}
          </select>
        </div>
        <button type="button" class="btn btn-secondary" id="pref-import-btn">
          Import Legacy Excel Cheat Sheet (12 rows)
        </button>
      </div>

      <div class="prefs-layout">
        <!-- Left: Teams-style Assistant Chat -->
        <section class="card prefs-chat-pane">
          <div class="pane-header">
            <h2 class="pane-title">Preference Assistant</h2>
            <span class="chip chip-teal">Confirm before save</span>
          </div>

          <div class="pref-chips-bar">
            ${EXAMPLE_CHIPS.map(
              (phrase) =>
                `<button type="button" class="example-phrase-chip" data-phrase="${escapeHtml(
                  phrase
                )}">${escapeHtml(phrase)}</button>`
            ).join('')}
          </div>

          <div class="pref-chat-messages" id="pref-chat-messages">
            ${history
              .map(
                (m) => `
              <div class="chat-bubble ${m.role === 'user' ? 'bubble-user' : 'bubble-assistant'}">
                <div class="bubble-author">${
                  m.role === 'user' ? 'Surgeon' : 'Scheduling Agent'
                }</div>
                <div class="bubble-text">${escapeHtml(m.text).replace(/\n/g, '<br/>')}</div>
              </div>
            `
              )
              .join('')}
            ${confirmCardHtml}
          </div>

          <form class="pref-chat-input-row" id="pref-chat-form">
            <input
              type="text"
              id="pref-chat-input"
              class="form-input"
              style="flex:1;"
              placeholder="State a rule, ask a question, or give booking feedback..."
              autocomplete="off"
            />
            <button type="button" class="btn btn-secondary" id="pref-mic-btn" title="Dictate preference using browser speech recognition">
              &#127908; Mic
            </button>
            <button type="submit" class="btn btn-primary">Send</button>
          </form>
        </section>

        <!-- Right: Reference Table + Before/After -->
        <section class="prefs-right-col">
          ${comparisonHtml}

          <div class="card prefs-table-card">
            <div class="pane-header">
              <h2 class="pane-title">Live Reference Table (<code>provider_preference</code>)</h2>
              <span class="chip">${rules.filter((r) => r.active).length} active rules</span>
            </div>
            <div class="prefs-table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Rule Summary</th>
                    <th>Type</th>
                    <th>Day</th>
                    <th>Source</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${rules
                    .map((r) => {
                      const flash = state.lastFlashedPrefId === r.pref_id ? 'flash-once' : '';
                      return `
                        <tr class="${flash}">
                          <td><strong>${escapeHtml(r.sentence)}</strong></td>
                          <td><code>${escapeHtml(r.rule_type)}</code></td>
                          <td><span class="chip">${escapeHtml(r.weekday)}</span></td>
                          <td><span class="chip ${
                            r.source === 'assistant' || r.source === 'feedback'
                              ? 'chip-teal'
                              : ''
                          }">${escapeHtml(r.source)}</span></td>
                          <td>
                            <button type="button" class="btn btn-ghost btn-compact" data-toggle-pref="${escapeHtml(
                              r.pref_id
                            )}" data-current-active="${r.active ? '1' : '0'}">
                              ${
                                r.active
                                  ? '<span class="chip chip-good">Active</span>'
                                  : '<span class="chip">Inactive</span>'
                              }
                            </button>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    `;

    if (state.lastFlashedPrefId) {
      setTimeout(() => {
        state.lastFlashedPrefId = null;
      }, 1700);
    }

    const msgBox = container.querySelector('#pref-chat-messages');
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    container.querySelector('#pref-provider-select').onchange = (e) => {
      state.providerId = e.target.value;
      pendingProposal = null;
      state.latestPrefComparison = null;
      renderPreferencesScreen(container, state);
    };

    container.querySelector('#pref-import-btn').onclick = openImportModal;

    container.querySelectorAll('[data-phrase]').forEach((btn) => {
      btn.onclick = () => {
        handleUserMessage(btn.dataset.phrase);
      };
    });

    container.querySelector('#pref-chat-form').onsubmit = (ev) => {
      ev.preventDefault();
      const input = container.querySelector('#pref-chat-input');
      const val = input.value;
      input.value = '';
      handleUserMessage(val);
    };

    // Optional browser SpeechRecognition dictation
    const micBtn = container.querySelector('#pref-mic-btn');
    if (micBtn) {
      micBtn.onclick = () => {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
          showToast('Browser dictation unavailable — click any quick phrase chip or type directly.');
          return;
        }
        const rec = new SpeechRec();
        rec.lang = 'en-US';
        rec.interimResults = false;
        micBtn.textContent = 'Listening...';
        rec.onresult = (e) => {
          const transcript = e.results?.[0]?.[0]?.transcript || '';
          const input = container.querySelector('#pref-chat-input');
          if (input) input.value = transcript;
          micBtn.textContent = '🎤 Mic';
        };
        rec.onerror = () => {
          micBtn.textContent = '🎤 Mic';
        };
        rec.onend = () => {
          micBtn.textContent = '🎤 Mic';
        };
        rec.start();
      };
    }

    const saveBtn = container.querySelector('#save-pref-btn');
    if (saveBtn && pendingProposal?.rule) {
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        const r = pendingProposal.rule;
        const source = pendingProposal.intent === 'feedback' ? 'feedback' : 'assistant';
        const saved = await apiFetch('/api/prefs', {
          method: 'POST',
          body: {
            provider_id: state.providerId,
            rule_type: r.rule_type,
            weekday: r.weekday,
            params: r.params,
            note: r.note,
            source,
          },
        });

        state.lastFlashedPrefId = saved.preference.pref_id;
        state.latestPrefComparison = saved.comparison;
        state.prefChatByProvider[state.providerId].push({
          role: 'assistant',
          text: `Saved "${saved.preference.sentence}" (${saved.preference.pref_id}). The Slot Finder updated immediately — see Before vs. After on the right.`,
        });
        pendingProposal = null;
        showToast(`Preference rule saved: ${saved.preference.sentence}`);
        await renderAll();
      };
    }

    const cancelBtn = container.querySelector('#cancel-pref-btn');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        pendingProposal = null;
        renderAll();
      };
    }

    container.querySelectorAll('[data-toggle-pref]').forEach((btn) => {
      btn.onclick = async () => {
        const prefId = btn.dataset.togglePref;
        const nextActive = btn.dataset.currentActive !== '1';
        await apiFetch(`/api/prefs/${encodeURIComponent(prefId)}`, {
          method: 'PATCH',
          body: { active: nextActive },
        });
        showToast(`Rule ${prefId} ${nextActive ? 'activated' : 'deactivated'}.`);
        await renderAll();
      };
    });
  }

  await renderAll();
}

function renderMiniSlotList(slots, isAfter) {
  if (!slots || slots.length === 0) {
    return `<div style="font-size:14px;color:var(--ink-muted);padding:8px 0;">No matching slots on requested day (blocked by rule).</div>`;
  }
  return slots
    .map(
      (s, i) => `
      <div class="compare-slot-item ${i === 0 && isAfter ? 'compare-slot-highlight' : ''}">
        <div style="font-weight:700;">#${i + 1} · ${escapeHtml(formatDateHuman(s.date))} at ${escapeHtml(
        s.start_12h
      )}</div>
        <div style="font-size:14px;color:var(--ink-muted);">${escapeHtml(s.room_name)} · ${escapeHtml(
        s.why
      )}</div>
      </div>
    `
    )
    .join('');
}
