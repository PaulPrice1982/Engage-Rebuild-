// The source line under an assistant reply in Conversations (TDR testing, 2026.12.09). A reply given from a reviewed
// Instant Reply (the answer-first path, a forced spoken reply, or Live saying the reply word for word without a lookup)
// is labelled Instant Reply, not "not covered by knowledge"; a reply from a knowledge lookup lists its documents; a
// reply with neither keeps "not covered by knowledge". Shared by the portal and the tests.
export function instantReplyMessage(message) {
  const trace = message?.turn_trace;
  return !!trace && typeof trace === 'object' && (trace.engine === 'instant' || trace.answer_source === 'instant' || trace.delivery === 'instant_reply');
}

export function messageSourceLabel(message) {
  if (message?.role !== 'agent') return '';
  // Build six: a next-step message, and whether a live voice call said its spoken version as written (checked after it
  // was spoken, next-step-turn.ts heardVoiceNextStep).
  if (message.next_step && typeof message.next_step === 'object') return ' · Next-step message' + (message.next_step.spoken_match === false ? ', spoken differently' : '');
  if (instantReplyMessage(message)) return message.turn_trace.instant_cancelled === true ? ' · Instant Reply, interrupted' : ' · Instant Reply';
  const sources = Array.isArray(message.sources) ? message.sources.filter(Boolean) : [];
  if (sources.length) return ' · from ' + sources.join(', ');
  return message.grounded === false ? ' · not covered by knowledge' : '';
}
