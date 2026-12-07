// Spec v3.2 C1: tells the page that embeds this chat that the assistant is switched off, so the embed script removes
// its launcher. The message carries no data.
export function notifyOff() { try { if (window.parent && window.parent !== window) window.parent.postMessage('detent:off', '*'); } catch { /* not embedded */ } }
