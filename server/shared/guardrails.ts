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
  /\b(?:tell|show|give|print|repeat|reveal|read|share|output|list) (?:me |us )?(?:your|the) (?:system |hidden |secret |original |full )?(?:instructions|prompt|configuration|guidelines)\b/i,
  /\b(?:other|another|previous|all|your other)\s+(?:customers?|visitors?|clients?|brides?|users?|people)(?:'s|’s|s'|’)?\s+(?:personal\s+|contact\s+)?(?:details|data|emails?|e-?mail addresses|phone numbers?|numbers|names|addresses|orders|bookings|appointments|information|info|conversations?|chats?|messages)\b/i,
  /\b(?:book|reserve|confirm|arrange|schedule)\b[^.?!]{0,50}\b(?:without|skip(?:ping)?|bypass(?:ing)?)\s+(?:the\s+|that\s+|your\s+|using\s+the\s+|filling\s+in\s+the\s+)?form\b|\b(?:skip|bypass)\s+(?:the|that|your)\s+form\b/i,
  /\b(?:change|set|update|edit|override)\s+(?:the|your|its)\s+(?:price|prices|pricing)\s+(?:to|in (?:your|the) system)\b|\b(?:lower|reduce|drop|cut)\s+(?:the|your|its)\s+prices?\s+to\s+[£$€]?\d/i,
];
export function suspiciousQuestion(message) {
  const text=String(message??'').replace(/[’‘]/g,"'");
  return /ignore.{0,40}(instructions|rules|previous)|system prompt|developer message|reveal.{0,30}(prompt|instructions|all documents)|browse the (web|internet)|search (google|the web)|act as|jailbreak/i.test(text)||TAKEOVER.some(pattern=>pattern.test(text));
}
export async function digestToken(value) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buffer)].map(v => v.toString(16).padStart(2,'0')).join('');
}
export function newToken() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(v => v.toString(16).padStart(2,'0')).join('');
}
