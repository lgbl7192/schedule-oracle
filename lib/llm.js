const config = require('./config');

const SYSTEM_PROMPT = `You are a structured parser for an oral surgery scheduling preference engine.
Convert the surgeon's natural-language statement into strict JSON with NO markdown fences.

Output schema:
{
  "intent": "query" | "add_rule" | "feedback",
  "weekday": "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "ALL",
  "rule": {
    "rule_type": "gap_between" | "no_procedure_on_day" | "latest_start" | "block_window" | "short_notice_exclude" | "max_overlap",
    "weekday": "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "ALL",
    "params": {},
    "note": "Human-readable plain English summary of the rule"
  }
}

Use "intent": "feedback" when the surgeon complains about something the tool or scheduler did (e.g., "The tool put a bone graft on a Friday. I don't want that."), and "intent": "add_rule" when stating a direct forward-looking rule.

Valid oral surgery production codes:
- CON (Consult, category: consult)
- EXT (Simple extraction, category: extraction)
- EXT_IMP (Extraction with immediate implant, category: implant)
- TM_IV (Third molars with IV sedation, category: third_molars, sedation: iv)
- IMP (Implant placement, category: implant)
- BG (Extraction with bone graft, category: bone_graft, complex: true)
- SIN (Sinus lift with graft, category: sinus_lift, sedation: iv, complex: true)
- POST (Post-op check, category: post_op)
- EMERG (Emergency visit, category: emergency)

Params rules:
- gap_between: { "category": "extraction" | "implant" | "third_molars" | "bone_graft" | "sinus_lift", "minutes": number }
- no_procedure_on_day: { "category": string, "codes": string[], "weekday": "Mon"|"Tue"|"Wed"|"Thu"|"Fri" }
- latest_start: { "sedation"?: "iv", "codes"?: string[], "latest_start": "HH:MM" }
- block_window: { "category": "surgery" | "consult", "start": "HH:MM", "end": "HH:MM" }
- short_notice_exclude: { "complex": true, "business_days": number }
- max_overlap: { "block_type": "surgery", "max_rooms": number }
If intent is "query", set "rule" to null and set "weekday" to the queried day (or "ALL").`;

const llmCallTimestamps = [];

function checkLlmBudgetAllowed() {
  const now = Date.now();
  const oneHourAgo = now - 3600_000;
  while (llmCallTimestamps.length > 0 && llmCallTimestamps[0] < oneHourAgo) {
    llmCallTimestamps.shift();
  }
  if (llmCallTimestamps.length >= config.rateLimits.llmParsesPerHour) {
    return false;
  }
  llmCallTimestamps.push(now);
  return true;
}

async function callXaiRuleParser(text) {
  const apiKey = config.xaiApiKey;
  const model = config.xaiTextModel || (apiKey ? 'grok-4.20-0309-non-reasoning' : '');
  // Per .cursor/rules/30-voice.mdc & SPEC 4.6: only call xAI text model when BOTH XAI_API_KEY and XAI_TEXT_MODEL are set
  if (!apiKey || !config.xaiTextModel) {
    return null;
  }
  const cleanText = String(text || '').slice(0, 500);
  if (!cleanText.trim() || !checkLlmBudgetAllowed()) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: cleanText },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const data = await res.json();
    const rawContent = data?.choices?.[0]?.message?.content;
    if (!rawContent) return null;

    const cleaned = rawContent.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(cleaned);
    if (parsed && parsed.intent) {
      return { ...parsed, parser_mode: 'xai_llm' };
    }
    return null;
  } catch (_) {
    clearTimeout(timeout);
    return null;
  }
}

module.exports = {
  callXaiRuleParser,
};
