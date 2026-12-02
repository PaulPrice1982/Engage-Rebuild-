// Conversation signals for client and sector learning.
// Only aggregated signals and the client's own unanswered questions ever leave this module.
import { keywords } from './knowledge.ts';

export function listValue(value) {
  return Array.isArray(value) ? value : value?.items || [];
}

// One read for the workspace, then grouped locally so a scan stays a bounded operation.
export async function scanConversations(service, workspaceId, { maxMessages = 500, sample = 20 } = {}) {
  const messages = listValue(await service.entities.Message.filter(
    { workspace_id: workspaceId },
    { sort: '-created_date', limit: maxMessages }
  )).reverse();

  const threads = new Map();
  for (const message of messages) {
    const id = String(message.conversation_id || '');
    if (!id) continue;
    if (!threads.has(id)) threads.set(id, []);
    threads.get(id).push(message);
  }

  const unanswered = [];
  const visitorTexts = [];
  let unsuccessful = 0;

  for (const thread of threads.values()) {
    let grounded = false;
    thread.forEach((message, index) => {
      if (message.role !== 'visitor') return;
      const question = String(message.content || '').replace(/\s+/g, ' ').trim();
      if (question) visitorTexts.push(question);
      const reply = thread.slice(index + 1).find((item) => item.role === 'agent');
      if (reply?.grounded === true) grounded = true;
      else if (question.length > 3) unanswered.push({ question: question.slice(0, 240), created_date: message.created_date });
    });
    if (!grounded && thread.some((message) => message.role === 'visitor')) unsuccessful += 1;
  }

  return {
    conversations: threads.size,
    unsuccessful,
    unansweredCount: unanswered.length,
    unanswered: unanswered.slice(0, sample),
    visitorTexts,
  };
}

export function topicCounts(texts, limit = 12) {
  const counts = new Map();
  for (const text of Array.isArray(texts) ? texts : []) {
    for (const term of keywords(text, 6)) counts.set(term, (counts.get(term) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([term, count]) => ({ term, count }));
}

// Topic names only: a client's raw wording never takes part in sector aggregation.
export function clientTopics(scan, limit = 10) {
  // A closed vocabulary prevents names, matter details, prices or attacker text leaving a tenant.
  const categories = {
    pricing: /\b(price|prices|pricing|cost|costs|fee|fees|quote)\b/i,
    booking: /\b(book|booking|appointment|consultation|schedule)\b/i,
    availability: /\b(available|availability|stock|opening|hours)\b/i,
    services: /\b(service|services|product|products|practice|treatment|course)\b/i,
    contact: /\b(contact|email|phone|call|callback|follow.up)\b/i,
    process: /\b(process|steps|application|enrol|delivery|returns|refund)\b/i,
    urgency: /\b(urgent|urgency|deadline|emergency)\b/i,
  };
  return Object.entries(categories).filter(([, pattern]) =>
    scan.visitorTexts.some(text => pattern.test(text))).map(([category]) => category).slice(0,limit);
}

export function aggregateTopics(perClientTopics, minClients = 1) {
  const clients = new Map();
  for (const topics of perClientTopics) {
    for (const term of new Set(topics)) clients.set(term, (clients.get(term) || 0) + 1);
  }
  return [...clients.entries()]
    .filter(([, count]) => count >= minClients)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([term, count]) => ({ term, clients: count }));
}

// A compact view of the business's approved knowledge for client learning: source titles with a short excerpt each,
// chosen by how many words they share with the topics visitors raised and the questions left unanswered. With no
// signals yet (no conversations), the opening of each source is used, so suggestions can be drafted from knowledge
// alone. Only approved, current sources are ever passed in (see approvedWorkspaceSources).
export function knowledgeDigest(sources, chunks, signals = [], { limit = 8, excerptChars = 240 } = {}) {
  const titles = new Map((Array.isArray(sources) ? sources : []).map((source) => [source.id, String(source.title || '').replace(/\s+/g, ' ').trim().slice(0, 120)]));
  const wanted = new Set((Array.isArray(signals) ? signals : []).flatMap((text) => keywords(text, 8)));
  const best = new Map();
  for (const chunk of Array.isArray(chunks) ? chunks : []) {
    if (!titles.has(chunk?.source_id)) continue;
    const content = String(chunk.content || '').replace(/\s+/g, ' ').trim();
    if (!content) continue;
    const words = new Set(String(content).toLowerCase().match(/[a-z0-9]{3,}/g) || []);
    let score = 0;
    for (const word of wanted) if (words.has(word)) score += 1;
    const position = Number(chunk.position) || 0;
    const current = best.get(chunk.source_id);
    if (!current || score > current.score || (score === current.score && position < current.position)) best.set(chunk.source_id, { score, position, content });
  }
  return [...best.entries()]
    .filter(([, item]) => !wanted.size || item.score > 0)
    .sort((a, b) => b[1].score - a[1].score || (titles.get(a[0]) < titles.get(b[0]) ? -1 : 1))
    .slice(0, limit)
    .map(([sourceId, item], index) => ({ index: index + 1, title: titles.get(sourceId), excerpt: item.content.slice(0, excerptChars) }));
}
