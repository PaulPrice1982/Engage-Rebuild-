// v0.7 Proactive messages: the chat frame's side. The frame already loads the widget configuration on every page view,
// so it hands the proactive configuration to the embed script on the business's page (which evaluates it) and records
// impressions, opens, replies and leads. Only messages from the embedding page's own origin are accepted.
import { base44 } from '@/api/base44Client';

const framedWindow = () => typeof window !== 'undefined' && window.self !== window.top;

// The kill-switch guard on the frame side: a configuration that says the assistant is off never reaches the page.
// (The kill stream adds the real field; enabled/off are checked here if present.)
export const assistantOff = config => !config || config.enabled === false || config.off === true || config.assistantOff === true;

export function announceProactive(config, hostOrigin) {
  if (!framedWindow()) return;
  const proactive = assistantOff(config) ? null : config?.proactive || null;
  try { window.parent.postMessage({ type: 'detent:proactive-config', config: proactive }, hostOrigin || window.location.origin); } catch { /* the page has gone */ }
}

export function recordProactive(workspaceKey, hostOrigin, event, info) {
  if (!info?.id) return;
  try {
    Promise.resolve(base44.functions.invoke('recordProactiveEvent', { key: workspaceKey, hostOrigin, event, messageId: info.id, variant: info.variant === 'b' ? 'b' : 'a' })).catch(() => {});
  } catch { /* counts are optional */ }
}

// Listens for the page's proactive events and opens. Returns a cleanup function.
export function listenProactive({ hostOrigin, onOpen, onEvent }) {
  if (!framedWindow()) return () => {};
  const origin = hostOrigin || window.location.origin;
  const handle = event => {
    if (event.source !== window.parent || event.origin !== origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || typeof data.id !== 'string' || data.id.length > 80) return;
    if (data.type === 'detent:proactive-event' && ['impression', 'open'].includes(data.event)) onEvent?.(data.event, data);
    if (data.type === 'detent:proactive-open') onOpen?.({
      id: data.id, variant: data.variant === 'b' ? 'b' : 'a', text: String(data.text || '').slice(0, 400),
      reply: typeof data.reply === 'string' ? data.reply.slice(0, 60) : '', route: typeof data.route === 'string' ? data.route.slice(0, 80) : '', voice: data.voice === true,
    });
  };
  window.addEventListener('message', handle);
  return () => window.removeEventListener('message', handle);
}

// A lead from this conversation: a request was saved, a form finished, or an appointment exists.
export const leadSaved = bd => !!bd && (bd.state === 'requested' || bd.requestSaved === true || bd.voiceForm?.phase === 'complete' || !!bd.booking);
