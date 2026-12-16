// Build 6.1 (2026.12.16v0.16): the visitor's microphone prompt, shared by both voice hooks. WidgetChat.jsx keeps its own
// copy of MIC_PROMPT (its imports are stripped by the UI test harness); tests/customer-ui.mjs checks the two match.
export const MIC_PROMPT='To get started, enable microphone access.';
// Shown when the browser refuses the microphone (blocked now or earlier). Plain steps that work in every browser.
export const MIC_BLOCKED=MIC_PROMPT+' Your browser has blocked the microphone for this site. Select the padlock or site settings icon beside the web address, allow the microphone, then press Start voice conversation again. You can keep typing here.';
