import { configuredRequestType } from './request-type.mjs';

export const ASSISTANT_GOALS = [
  { value: 'qualify_and_book', label: 'Qualify enquiries and arrange follow-up' },
  { value: 'qualify_only', label: 'Qualify enquiries and pass them to the team' },
  { value: 'answer_only', label: 'Answer questions and respond to contact requests' },
];

const disclosure = 'I am an AI assistant.';
const opening = 'Hello. What can I help you with today?';
const unsupported = 'I don’t have that information.';
const tones = ['friendly', 'formal', 'concise'];
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const aiMention = /\b(?:AI|artificial intelligence)\b/i;

export function normaliseAssistantBehaviour(raw = {}) {
  const notice = clean(raw.disclosure, 400);
  return {
    opening: clean(raw.opening, 800) || opening,
    disclosure: notice ? (aiMention.test(notice) ? notice : disclosure + ' ' + notice) : disclosure,
    unsupported: clean(raw.unsupported, 800) || unsupported,
    goal: ASSISTANT_GOALS.some(item => item.value === raw.goal) ? raw.goal : ASSISTANT_GOALS[0].value,
    tone: tones.includes(raw.tone) ? raw.tone : 'friendly',
    requestType: raw.requestType === 'appointment' ? 'appointment' : 'callback',
    offer: clean(raw.offer, 300),
    confirmation: clean(raw.confirmation, 400),
    // v0.7 threads: offer once to go back to an earlier, unfinished topic (default on).
    returnToTopics: raw.returnToTopics !== false,
  };
}

export function assistantBehaviour(workspace = {}, legacy = {}) {
  if (workspace.assistant_behaviour) return normaliseAssistantBehaviour(workspace.assistant_behaviour);
  return normaliseAssistantBehaviour({
    opening: legacy.greeting || workspace.greeting,
    disclosure: legacy.disclosure,
    unsupported: workspace.fallback_message || legacy.unsupported_text,
    goal: legacy.goal,
    // v0.7 (auditor): the published configuration's tone wins; the workspace record's tone is used only when nothing
    // published sets one.
    tone: legacy.tone || workspace.tone,
    requestType: configuredRequestType(legacy),
    offer: legacy.handoff_offer === 'Would you like a specialist to talk this through with you?' ? '' : legacy.handoff_offer,
    confirmation: legacy.confirmation_text === 'Your callback request has been saved. The team will confirm a time.' ? '' : legacy.confirmation_text,
  });
}

export async function readAssistantBehaviour(service, workspace) {
  if (workspace.assistant_behaviour) return assistantBehaviour(workspace);
  const result = await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, status: 'published' }, '-version', 1);
  return assistantBehaviour(workspace, (Array.isArray(result) ? result : result?.items || [])[0]);
}

export async function materialiseAssistantBehaviour(service, workspace) {
  const behaviour = await readAssistantBehaviour(service, workspace);
  if (!workspace.assistant_behaviour) await service.entities.Workspace.update(workspace.id, { assistant_behaviour: behaviour });
  return behaviour;
}

// UX-06 (Master Requirements v1.0): the first thing said in voice always discloses that this is an AI assistant, even
// when voice starts part-way through a conversation or on a request-form question.
export function withVoiceDisclosure(line, behaviour) {
  const text = String(line || '').trim();
  if (aiMention.test(text)) return text;
  return [behaviour?.disclosure || disclosure, text].filter(Boolean).join(' ');
}

export function assistantOpening(behaviour) {
  const alreadyDisclosed = aiMention.test(behaviour.opening);
  const notice = alreadyDisclosed && behaviour.disclosure === disclosure ? '' : behaviour.disclosure;
  return [notice, behaviour.opening].filter(Boolean).join(' ');
}
