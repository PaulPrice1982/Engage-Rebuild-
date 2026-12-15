// Build six: what a next-step message's voice line may say. A web address or email address is never read aloud: the
// full message, with its links, is shown on screen. Shared by the server (next-step-messages.ts, manageNextStepMessages,
// speakAgentReply, Live voice) and the console editor (src/lib/nextStepMessages.js), so both apply the same rule.
//
// An address is any of: a web address (https://..., www....), a bare domain with an optional path (tdrbridal.co.uk/book,
// bit.ly/tdr), an email address, or one spelled out ("tdrbridal dot co dot uk slash book").

const TLD = '(?:com|co|uk|org|net|io|ly|me|info|biz|shop|store|online|site|wedding|london|app|ie|eu|de|fr|es|it|nl|us|ca|au|nz|scot|wales|cymru|gov|ac|edu|tv|ai|dev|page|link|xyz|club|events|boutique|studio|design|uk\\.com)';
const PATTERNS = [
  /\bhttps?:\/\/[^\s<>"'()]+/gi,
  /\bwww\.[^\s<>"'()]+/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi,
  new RegExp('\\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9-]+)*\\.' + TLD + '\\b(?:\\/[^\\s<>"\'()]*)?', 'gi'),
  new RegExp('\\b(?:[a-z0-9._-]+\\s+at\\s+)?[a-z0-9-]+(?:\\s+dot\\s+[a-z0-9-]+)*\\s+dot\\s+' + TLD + '\\b(?:\\s+(?:forward\\s+)?slash\\s+[a-z0-9-]+)*', 'gi'),
];

export const ON_SCREEN_LINE = 'I\'ve put the details on screen.';

export function hasAddress(text) {
  const value = String(text || '');
  return PATTERNS.some(pattern => { pattern.lastIndex = 0; return pattern.test(value); });
}

const keepPunctuation = match => match.match(/[.,!?;:]+$/)?.[0] || '';
const tidy = text => String(text || '').replace(/\s+([.,!?;:])/g, '$1').replace(/[ \t]+/g, ' ').trim();

// The text with every address taken out (its trailing punctuation kept), and a dangling colon made a full stop.
export function withoutAddresses(text) {
  let value = String(text || '');
  for (const pattern of PATTERNS) value = value.replace(pattern, keepPunctuation);
  return tidy(value).replace(/:([.!?])/g, '$1').replace(/:\s*$/, '.');
}

// A sentence as it can be spoken: unchanged when it has no address; "Our guide is here." when its only address ends it
// after a colon ("Our guide is here: https://..."); otherwise null, because taking the address out would leave a hole
// ("Book your fitting at today.").
export function speakableSentence(sentence) {
  const value = String(sentence || '').trim();
  if (!value || !hasAddress(value)) return value || null;
  let marked = value;
  for (const pattern of PATTERNS) marked = marked.replace(pattern, match => '\u0000' + keepPunctuation(match));
  const parts = marked.split('\u0000');
  if (parts.length !== 2 || /[\p{L}\p{N}]/u.test(parts[1])) return null;
  const before = parts[0].trim();
  if (!/:$/.test(before) || !/[\p{L}]/u.test(before)) return null;
  return before.replace(/:$/, '.');
}

const sentences = text => String(text || '').split(/\n+/).flatMap(line => line.trim().split(/(?<=[.!?])\s+/)).map(s => s.trim()).filter(Boolean);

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
