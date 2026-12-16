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
  // Build 6.1: a reply given from the Conversation Web (the business's preferred response) says so.
  if (message.turn_trace && typeof message.turn_trace === 'object' && message.turn_trace.answer_source === 'conversation_web') return ' · Conversation Web';
  const sources = Array.isArray(message.sources) ? message.sources.filter(Boolean) : [];
  if (sources.length) return ' · from ' + sources.join(', ');
  return message.grounded === false ? ' · not covered by knowledge' : '';
}

// Build 6.1 (2026.12.16): where each reply came from, for the business's own Conversations view only. Build six took
// sources out of every visitor payload (visitor-safe.ts); the stored reply kept only knowledge titles, an Instant Reply
// kept only a digest of its question, and a reply from the Conversation Web, a booking step, cards or the model's own
// words kept nothing, so the portal could not say where most replies came from. Each reply is now stored with
// reply_source {area, record, at}. reply_source is never sent to a visitor: visitor-safe.ts removes it at any depth, and
// resumeConversation copies only named fields.
export const REPLY_SOURCE_AREAS = Object.freeze({
  instant: 'Instant Replies',
  web: 'Conversation Web',
  knowledge: 'Knowledge',
  catalogue: 'Catalogue',
  pages: 'Website pages',
  booking: 'Booking',
  shop: 'Shop',
  next_step: 'Next-step messages',
  question: 'Qualification questions',
  handover: 'Handover',
  guard: 'Safety and scope',
  memory: 'Visitor memory',
  general: 'General answer',
});
export const NO_SINGLE_RECORD = 'General answer, no single record';
export const SOURCE_NOT_RECORDED = 'Source not recorded';
const RECORD_LIMIT = 300;
const clip = (text) => { const flat = String(text ?? '').replace(/\s+/g, ' ').trim(); return flat.length > RECORD_LIMIT ? flat.slice(0, RECORD_LIMIT - 1).trimEnd() + '…' : flat; };
const uniqueList = (items) => [...new Set((Array.isArray(items) ? items : []).map(clip).filter(Boolean))];

// The stored value. area is one of REPLY_SOURCE_AREAS' keys; record names the reply, question, document, step or item
// (several are joined with "; "); at is when the reply was given.
/** @param {string} area @param {string|string[]} [record] @param {Date|string} [at] */
export function replySource(area, record = '', at = new Date()) {
  const key = Object.prototype.hasOwnProperty.call(REPLY_SOURCE_AREAS, area) ? area : 'general';
  const when = at instanceof Date ? at : new Date(at);
  return { area: key, record: Array.isArray(record) ? clip(uniqueList(record).join('; ')) : clip(record), at: (Number.isFinite(when.getTime()) ? when : new Date()).toISOString() };
}

// The Conversation Web step a reply was on: the route's name and the step's own name (its purpose when it has none).
// Internal IDs are never shown: a step with no name or purpose, or one that cannot be found, is "Unnamed step", and a
// route with no name is "Unnamed route".
export function webStepRecord(graph, position) {
  if (!graph || !position?.route) return '';
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const route = (graph.routes || []).find((item) => item?.id === position.route);
  const routeName = String(route?.label || '').trim() || 'Unnamed route';
  const node = position.node ? nodes.find((item) => item?.id === position.node) : null;
  const named = node ? String(node.label || node.title || node.purpose || '').trim() : '';
  const step = named || 'Unnamed step';
  return clip(routeName + ': ' + step);
}

const BOOKING_RECORDS = { link_offered: 'Booking link', finding_time: 'Calendar times', details_required: 'Enquiry form' };
// A Live reply (typed or spoken), in order of what decided its words: the approved Instant Reply it said word for word,
// the knowledge documents it looked up this turn, the cards it showed, a booking step it opened, the Conversation Web
// step it was on, and otherwise the model's own words with nothing specific behind them.
export function liveReplySource({ instantQuestion = '', knowledge = [], cards = [], booking = null, web = '', at = new Date() } = {}) {
  if (instantQuestion) return replySource('instant', instantQuestion, at);
  const titles = uniqueList(knowledge);
  if (titles.length) return replySource('knowledge', titles, at);
  const shown = (Array.isArray(cards) ? cards : []).filter((card) => card?.title);
  if (shown.length) return replySource(shown.every((card) => card.type === 'page') ? 'pages' : 'catalogue', shown.map((card) => card.title), at);
  if (booking && typeof booking === 'object' && !booking.kept && booking.state) return replySource('booking', BOOKING_RECORDS[booking.state] || 'Booking options', at);
  if (web) return replySource('web', web, at);
  return replySource('general', '', at);
}

// UK form, DD/MM/YYYY HH:MM, on the UK clock.
export function ukDateTime(value, timeZone = 'Europe/London') {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return '';
  let parts;
  try { parts = new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date); }
  catch { parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date); }
  const part = (type) => parts.find((item) => item.type === type)?.value || '';
  return part('day') + '/' + part('month') + '/' + part('year') + ' ' + part('hour') + ':' + part('minute');
}

// What the portal shows under an assistant reply: {area, record, when} or {recorded:false}. A reply stored before
// build 6.1 has no reply_source; where its stored trace still says plainly what it was (a fixed safety reply, a
// next-step message, a handover line, a shop reply, knowledge titles) that is shown, and otherwise "Source not recorded".
export function replySourceView(message, timeZone) {
  if (message?.role !== 'agent') return null;
  const stored = message.reply_source && typeof message.reply_source === 'object' ? message.reply_source : null;
  const when = ukDateTime(stored?.at || message.created_date, timeZone);
  const view = (area, record) => ({ recorded: true, area: REPLY_SOURCE_AREAS[area] || REPLY_SOURCE_AREAS.general, record: clip(record) || (area === 'general' ? NO_SINGLE_RECORD : 'No single record'), when });
  if (stored) return view(stored.area, stored.record);
  const trace = message.turn_trace && typeof message.turn_trace === 'object' ? message.turn_trace : {};
  if (message.next_step && typeof message.next_step === 'object') return view('next_step', message.next_step.name || '');
  if (trace.engine === 'guard' || trace.delivery === 'guard') return view('guard', '');
  if (trace.engine === 'handoff' || message.live_handover_id || ['person', 'handover_notice'].includes(String(message.author_kind || ''))) return view('handover', message.author_kind === 'person' ? 'A member of the team' : '');
  if (message.callback_request_id || message.booking_id) return view('booking', message.booking_id ? 'Booking' : 'Callback request');
  if (trace.engine === 'commerce') return view('shop', '');
  if (instantReplyMessage(message)) return view('instant', 'Question not recorded');
  const sources = Array.isArray(message.sources) ? message.sources.filter(Boolean) : [];
  if (sources.length) return view('knowledge', uniqueList(sources).join('; '));
  return { recorded: false, area: '', record: SOURCE_NOT_RECORDED, when };
}
