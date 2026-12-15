// Build six: what a next-step message's voice line may say. A web address or email address is never read aloud: the
// full message, with its links, is shown on screen. Shared by the server (next-step-messages.ts, manageNextStepMessages,
// speakAgentReply, Live voice) and the console editor (src/lib/nextStepMessages.js), so both apply the same rule.
//
// An address is any of: a web address (https://..., www....), a bare domain with an optional path (tdrbridal.co.uk/book,
// bit.ly/tdr), an email address, or one spelled out ("tdrbridal dot co dot uk slash book").

// Spelled-out addresses only: a few common endings, so ordinary words ("polka dot dress") are never taken for one.
const SPOKEN_TLD = '(?:com|co|uk|org|net|io|ly|me|info|biz|shop|store|online|site|wedding|london|app|ie|eu|scot|wales|cymru|gov|ac|edu|tv|ai|dev|page|link|club|events|boutique|studio|design|bridal|travel|beauty)';
// Written addresses: any word.word ending of 2 to 24 letters, with an optional path ("thedressingrooms.bridal",
// "tdrbridal.co.uk/appointments", "bit.ly/tdr"). Decimals (9.30, £1.50) never match, as the ending must be letters.
const DOMAIN = /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,24}\b(?:\/[^\s<>"'()]*)?/gi;
const PATTERNS = [
  /\bhttps?:\/\/[^\s<>"'()]+/gi,
  /\bwww\.[^\s<>"'()]+/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi,
  DOMAIN,
  new RegExp('\\b(?:[a-z0-9._-]+\\s+at\\s+)?[a-z0-9-]+(?:\\s+dot\\s+[a-z0-9-]+)*\\s+dot\\s+' + SPOKEN_TLD + '\\b(?:\\s+(?:forward\\s+)?slash\\s+[a-z0-9-]+)*', 'gi'),
];

// Abbreviations that are written with a full stop and are never an address or the end of a sentence. Shared by the
// address rule and the sentence splitter, so "St.Albans", "e.g." or "a.m." are spoken as written.
export const ABBREVIATIONS = ['st', 'dr', 'mr', 'mrs', 'ms', 'prof', 'no', 'vs', 'e.g', 'eg', 'i.e', 'ie', 'etc', 'approx', 'incl', 'inc', 'a.m', 'p.m', 'am', 'pm', 'ft', 'mt', 'rd', 'ave', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun'];
const ABBREVIATION = new Set(ABBREVIATIONS);
// A bare-domain match that is really ordinary writing: it starts with an abbreviation ("St.Ives", "e.g.something",
// "Sat.Sun"), or it is two words run together after a full stop with no space ("dresses.You").
function ordinaryWriting(match) {
  if (/[/@]/.test(match)) return false;
  const parts = match.replace(/[.,!?;:]+$/, '').split('.');
  if (ABBREVIATION.has(parts[0].toLowerCase()) || ABBREVIATION.has(parts.slice(0, 2).join('.').toLowerCase())) return true;
  const last = parts.at(-1);
  return parts.length === 2 && /^[A-Z][a-z]+$/.test(last) && /[a-z]$/.test(parts[0]);
}
const addressMatches = (pattern, value) => { pattern.lastIndex = 0; return [...value.matchAll(pattern)].map(m => m[0]).filter(m => pattern !== DOMAIN || !ordinaryWriting(m)); };
// Replaces each real address (never an exempt one) using fn.
const replaceAddresses = (value, pattern, fn) => value.replace(pattern, match => pattern === DOMAIN && ordinaryWriting(match) ? match : fn(match));

export const ON_SCREEN_LINE = 'I\'ve put the details on screen.';

export function hasAddress(text) {
  const value = String(text || '');
  return PATTERNS.some(pattern => addressMatches(pattern, value).length > 0);
}

const keepPunctuation = match => match.match(/[.,!?;:]+$/)?.[0] || '';
const tidy = text => String(text || '').replace(/\s+([.,!?;:])/g, '$1').replace(/[ \t]+/g, ' ').trim();

// The text with every address taken out (its trailing punctuation kept), and a dangling colon made a full stop.
export function withoutAddresses(text) {
  let value = String(text || '');
  for (const pattern of PATTERNS) value = replaceAddresses(value, pattern, keepPunctuation);
  return tidy(value).replace(/:([.!?])/g, '$1').replace(/:\s*$/, '.');
}

// A sentence as it can be spoken: unchanged when it has no address; "Our guide is here." when its only address ends it
// after a colon ("Our guide is here: https://..."); otherwise null, because taking the address out would leave a hole
// ("Book your fitting at today.").
export function speakableSentence(sentence) {
  const value = String(sentence || '').trim();
  if (!value || !hasAddress(value)) return value || null;
  let marked = value;
  for (const pattern of PATTERNS) marked = replaceAddresses(marked, pattern, match => '\u0000' + keepPunctuation(match));
  const parts = marked.split('\u0000');
  if (parts.length !== 2 || /[\p{L}\p{N}]/u.test(parts[1])) return null;
  const before = parts[0].trim();
  if (!/:$/.test(before) || !/[\p{L}]/u.test(before)) return null;
  return before.replace(/:$/, '.');
}

// Sentences, split after . ! or ?, but not after an abbreviation ("St. Albans", "e.g. lace", "Dr. Patel").
const NO_SPLIT_AFTER = new Set(['st', 'dr', 'mr', 'mrs', 'ms', 'prof', 'no', 'vs', 'e.g', 'eg', 'i.e', 'ie', 'approx', 'incl', 'ft', 'mt', 'rd', 'ave']);
function splitSentences(line) {
  const out = [];let current = '';
  for (const piece of line.trim().split(/(?<=[.!?])\s+/)) {
    current = current ? current + ' ' + piece : piece;
    const last = (current.match(/(\S+)$/)?.[1] || '').toLowerCase().replace(/^[("'‘“]+/, '');
    if (last.endsWith('.') && NO_SPLIT_AFTER.has(last.slice(0, -1))) continue;
    out.push(current);current = '';
  }
  if (current) out.push(current);
  return out;
}
const sentences = text => String(text || '').split(/\n+/).flatMap(splitSentences).map(s => s.trim()).filter(Boolean);

// What voice says for a next-step message: the business's spoken version, or the first sentence of the message that
// can be spoken whole, then "I've put the details on screen." A sentence that would lose its address is left out.
export function spokenFor({ message = '', spoken = '' } = {}) {
  const own = String(spoken || '').replace(/\s+/g, ' ').trim();
  if (own && !hasAddress(own)) return own;
  if (own) {
    const kept = sentences(own).map(speakableSentence).filter(s => s && /[\p{L}]/u.test(s));
    return [...kept, ON_SCREEN_LINE].join(' ');
  }
  const first = sentences(message).map(speakableSentence).find(s => s && /[\p{L}]/u.test(s));
  return [first, ON_SCREEN_LINE].filter(Boolean).join(' ');
}

// Words only, for comparing what the voice said with what it was asked to say.
export const spokenWords = text => String(text || '').toLowerCase().replace(/[’‘]/g, '\'').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
export const spokenMatches = (expected, heard) => !!spokenWords(expected) && spokenWords(expected) === spokenWords(heard);
