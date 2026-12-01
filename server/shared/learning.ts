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
