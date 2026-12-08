/**
 * Scripted & placeholder-parameterized call scripts matching SPEC.md section 6.3.
 * Used in scripted mode AND for "Next patient line" injection during live Grok Voice mode.
 */

const INBOUND_PATIENT_LINES = [
  "Hi, this is Megan Alvarez. I can't make my appointment Friday anymore. I need to cancel.",
  'Yes, Tuesday morning would be great.',
  'Tuesday at 8 works.',
  'No, thank you.',
];

function fillTemplate(str, ctx = {}) {
  return String(str || '').replace(/\{(\w+)\}/g, (_m, key) =>
    ctx[key] !== undefined && ctx[key] !== null ? String(ctx[key]) : `{${key}}`
  );
}

const INBOUND_SCRIPT_STEPS = [
  {
    speaker: 'Scheduling agent',
    template:
      'Thank you for calling {practiceShort}. This is the scheduling assistant. How can I help?',
  },
  {
    speaker: 'Patient',
    template:
      "Hi, this is Megan Alvarez. I can't make my appointment Friday anymore. I need to cancel.",
    afterStepTool: 'lookup_and_cancel',
  },
  {
    speaker: 'Scheduling agent',
    template:
      "No problem, Megan. I see your implant placement with {provider} this Friday at 9:00 AM. I've cancelled it. Would you like to reschedule? You usually prefer Tuesday or Thursday mornings.",
  },
  {
    speaker: 'Patient',
    template: 'Yes, Tuesday morning would be great.',
    afterStepTool: 'find_slots',
  },
  {
    speaker: 'Scheduling agent',
    template: 'I have {slot1}, {slot2}, or {slot3}.',
  },
  {
    speaker: 'Patient',
    template: 'Tuesday at 8 works.',
    afterStepTool: 'book_slot',
  },
  {
    speaker: 'Scheduling agent',
    template:
      "You're booked for {slot1} with {provider}. You'll get a reminder. Anything else?",
  },
  {
    speaker: 'Patient',
    template: 'No, thank you.',
  },
];

function getOutboundPatientReply(candidate, dayWord = 'Friday') {
  const resp = String(candidate?.demo_response || 'accept').toLowerCase();
  if (resp === 'decline' || resp === 'declined') {
    return `Ah, I can't get off work ${dayWord}. Can you keep me on the list?`;
  }
  if (resp === 'no_answer') {
    return `(No answer — reached voicemail.)`;
  }
  return `Yes! ${dayWord} works.`;
}

module.exports = {
  INBOUND_PATIENT_LINES,
  INBOUND_SCRIPT_STEPS,
  fillTemplate,
  getOutboundPatientReply,
};
