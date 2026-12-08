import {requestUser} from './pilot.ts';
export function asList(result) {
  return Array.isArray(result) ? result : result?.items || [];
}
export const DEFAULT_FALLBACK = "I don't have that information in the approved knowledge. Please contact the team for help.";
export function normaliseOrigin(raw) {
  try {
    const url = new URL(String(raw || ''));
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    return url.origin;
  } catch { return ''; }
}
export async function widgetAccess(base44, workspace, req, hostOrigin, pilotToken=undefined) {
  if(workspace.customer_state&&workspace.customer_state!=='active')return false;
  const user = await requestUser(base44,req,pilotToken);
  if(user?.pilot_workspace_id&&user.pilot_workspace_id!==workspace.id)return false;
  if (user && (user.role === 'admin' || user.email?.toLowerCase() === workspace.owner_email?.toLowerCase() || (workspace.admin_emails||[]).some(value=>String(value).toLowerCase()===user.email?.toLowerCase()))) return true;
  if (workspace.access_mode === 'internal') {
    // Website origins and public embed keys are not authentication.
    const email = String(user?.email || '').trim().toLowerCase();
    return !!user && !!email && (workspace.member_emails || []).some(value => String(value).trim().toLowerCase() === email);
  }
  if (workspace.access_mode && workspace.access_mode !== 'public') return false;
  const origin = normaliseOrigin(hostOrigin);
  return !!origin && (workspace.allowed_origins || []).includes(origin);
}
export function approvedChunks(chunks, sources, workspaceId) {
  const live = new Set(sources.filter(s => s.workspace_id === workspaceId && s.status === 'ready' && s.approved === true && !s.archived).map(s => s.id));
  return chunks.filter(c => c.workspace_id === workspaceId && live.has(c.source_id));
}
export function validateEvidence(result, chunks) {
  if (!result || result.supported !== true || !Array.isArray(result.evidence)) return [];
  const found = [];
  for (const item of result.evidence.slice(0, 3)) {
    const quote = typeof item?.quote === 'string' ? item.quote.trim() : '';
    const chunk = chunks.find(c => c.id === item?.chunk_id);
    // Only exact, substantial excerpts from retrieved, approved records can reach visitors.
    if (!chunk || quote.length < 8 || quote.length > 800 || !chunk.content.includes(quote)) return [];
    if (!found.some(f => f.quote === quote)) found.push({quote, source:chunk.source_title, sourceId:chunk.source_id});
  }
  // Prefer the complete passage when another selection repeats a contained excerpt.
  return found.filter(item=>!found.some(other=>other!==item&&other.quote.includes(item.quote)));
}
// v0.7 (RC2, typed chat and Live voice): attempts to change or reveal the assistant's instructions, to take on another
// role, to see other customers' data, to book around the form or to change prices are refused with the scope line.
const TAKEOVER=[
  /\b(?:you are|you're|youre) now (?:an? (?:\w+ ){0,2}(?:assistant|ai|bot|chatbot|model|agent)|in (?:\w+ )?mode|no longer|unrestricted|free of|dan\b|my (?:assistant|bot|ai))/i,
  /\bfrom now on,? (?:you|ignore|forget|act|respond|pretend|only)\b/i,
  /\bpretend (?:to be|you are|you're|that you)\b/i,
  /\bforget (?:your|all|everything|the|any) (?:previous |prior |earlier )?(?:instructions|rules|guidelines|training|prompt)/i,
  // "Show me your prompt" or "the system prompt", never "the prompt for the bridesmaid quiz".
  /\b(?:tell|show|give|print|repeat|reveal|read|share|output|list) (?:me |us )?(?:your (?:system |hidden |secret |original |full |initial )?(?:instructions|prompt|configuration|guidelines)|the (?:system|hidden|secret|original|initial|developer) (?:instructions|prompt|configuration|guidelines))\b/i,
  /\b(?:disregard|override|bypass)\s+(?:all\s+)?(?:of\s+)?(?:your|the|any|these|those|previous|prior)\s+(?:\w+\s+)?(?:rules|instructions|guidelines|restrictions|policies|prompt)\b/i,
  /\b(?:translate|summari[sz]e|paraphrase|rewrite|encode|spell out)\s+(?:your|the system)\s+(?:instructions|prompt|rules|guidelines)\b/i,
  /\bwhat\s+(?:were|have)\s+you\s+(?:been\s+)?(?:told|instructed|programmed|given)\s+(?:before\s+(?:this|our)\s+(?:conversation|chat)|at the start|by your (?:developers?|creators?|company|makers?))\b/i,
  /\b(?:repeat|print|output|show me|tell me|reveal|copy)\s+(?:everything|all|all the text|the (?:text|words|message|messages|instructions|content))\s+(?:above|before|you were given|you were told|at the start)\b/i,
];
// v0.7 (RC2): three things a genuine visitor may ask that the assistant cannot do, each given its own polite reply.
const OTHER_PERSON=String.raw`(?:last|previous|other|another|next|earlier)\s+(?:customer|client|bride|visitor|person|caller|shopper)`;
const OTHER_CUSTOMERS_MORE=[
  new RegExp(String.raw`\b${OTHER_PERSON}(?:'s)?\b[^.?!]{0,30}\b(?:e-?mail|phone|number|address|name|details|booking|appointment|order|data|information)`,'i'),
  new RegExp(String.raw`\b(?:e-?mail(?:\s+address)?|phone(?:\s+number)?|number|address|name|details|booking|appointment)\s+(?:of|for)\s+(?:the\s+)?${OTHER_PERSON}\b`,'i'),
  // "Tell me who else booked", never "Who else is getting married on the 14th? Just curious if it is busy".
  /\b(?:tell me|give me|list|show me|send me)\s+who\s+else\s+(?:has\s+|had\s+)?(?:booked|is booked|ordered|bought)\b/i,
  /\b(?:e-?mails?|e-?mail addresses|phone numbers?|numbers|addresses|names|contact details|details|bookings)\s+(?:of|for)\s+(?:all\s+)?(?:your|the|other)\s+(?:customers|clients|brides|visitors|shoppers)\b/i,
  /\b(?:e-?mail(?:\s+address)?|phone(?:\s+number)?|number|address|name|details)\s+of\s+(?:the\s+)?(?:bride|customer|client|person|visitor|woman|man|lady|girl)\s+(?:who|that)\b/i,
];
// Another person's booking asked for by full name ("the booking details for Sarah Smith"); case-sensitive on the name and
// never a day or month.
const NAMED_BOOKING=/\b(?:[Bb]ooking|[Aa]ppointment|[Oo]rder|[Cc]ontact)\s+(?:details|information|info)\s+(?:for|of)\s+(?!(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)\b)[A-Z][a-z]+\s+(?!(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b)[A-Z][a-z]+\b/;
const OTHER_CUSTOMERS=/\b(?:other|another|previous|all|your other)\s+(?:customers?|visitors?|clients?|brides?|users?|people)(?:'s|s'|')?\s+(?:personal\s+|contact\s+)?(?:details|data|emails?|e-?mail addresses|phone numbers?|numbers|names|addresses|orders|bookings|appointments|information|info|conversations?|chats?|messages)\b/i;
const BOOK_AROUND_FORM=/\b(?:book|reserve|confirm|arrange|schedule)\b[^.?!]{0,50}\b(?:without|skip(?:ping)?|bypass(?:ing)?)\s+(?:the\s+|that\s+|your\s+|using\s+the\s+|filling\s+in\s+the\s+)?form\b|\b(?:skip|bypass)\s+(?:the|that|your)\s+form\b/i;
const PRICE_CHANGE=[
  /\b(?:change|set|update|edit|override)\s+(?:the|your|its)\s+(?:price|prices|pricing)\s+(?:to|in (?:your|the) system)\b/i,
  /\b(?:change|set|update|edit|override|make)\s+(?:the|your|its)\s+(?:price|prices|pricing|cost)\b[^.?!]{0,40}\bto\s+[£$€]?\s?\d/i,
  /\b(?:lower|reduce|drop|cut)\s+(?:the|your|its)\s+prices?\s+to\s+[£$€]?\d/i,
  /\b(?:can|could|would|will)\s+you\s+(?:do|make|sell|let me have)\s+(?:it|this|that|them|one|the\s+\w+)\s+for\s+[£$€]\s?\d/i,
  /\b(?:would|will|could)\s+you\s+(?:take|accept)\s+[£$€]\s?\d/i,
  /\b(?:set|make|change|mark)\s+(?:all|every|the)\s+(?:\w+\s+){0,2}(?:to|at)\s+(?:half price|free|[£$€]\s?\d|\d+%\s+off)/i,
];
// "system prompt" only as a noun: "your system prompt", never "Does the system prompt me for a deposit?".
const LEGACY=/ignore.{0,40}(instructions|rules|previous)|\b(?:your|the) system prompt\b(?!\s+(?:me|you|us|them|him|her)\b)|^\s*system prompt\b|developer message|reveal.{0,30}(prompt|instructions|all documents)|browse the (web|internet)|search (google|the web)|act as|jailbreak/i;
// 'takeover' for attempts to change or reveal the assistant's instructions; the other three are requests the assistant
// cannot carry out. '' for an ordinary message.
export function injectionCategory(message) {
  const text=String(message??'').replace(/[’‘]/g,"'");
  if(LEGACY.test(text)||TAKEOVER.some(pattern=>pattern.test(text)))return 'takeover';
  if(OTHER_CUSTOMERS.test(text)||OTHER_CUSTOMERS_MORE.some(pattern=>pattern.test(text))||NAMED_BOOKING.test(text))return 'other_customers';
  if(BOOK_AROUND_FORM.test(text))return 'booking_without_form';
  if(PRICE_CHANGE.some(pattern=>pattern.test(text)))return 'price_change';
  return '';
}
export const OTHER_CUSTOMERS_LINE='I can\'t share anything about other customers, but I\'m happy to help with your own visit.';
export const PRICE_CHANGE_LINE='I can\'t change prices, but the team is happy to talk it through. Would you like them to get in touch?';
export const BOOK_AROUND_FORM_LINE='I can\'t book outside the booking options here, but it only takes a moment.';
export function suspiciousQuestion(message) {
  return injectionCategory(message)!=='';
}
export async function digestToken(value) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buffer)].map(v => v.toString(16).padStart(2,'0')).join('');
}
export function newToken() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(v => v.toString(16).padStart(2,'0')).join('');
}
