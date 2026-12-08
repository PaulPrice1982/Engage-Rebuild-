// v0.7 limits: the browser's copy of the voice call wording and timings (server/shared/voice-timer.ts is the source;
// tests/server/limits-capacity.test.ts checks the two agree). The server ends a call first; the browser's own timer is
// a safety net set CLIENT_MARGIN_MS after the server's limit, so the two never disagree.
export const DEFAULT_CALL_MS=20*60_000;
export const MAX_CALL_MS=120*60_000;
export const CLIENT_MARGIN_MS=30_000;
export const VOICE_TIME_UP_TEXT='Our voice call has reached its time limit. Your conversation is saved: carry on typing here, or leave your details and the team will get back to you.';
export const callDuration=value=>Number.isInteger(value)&&value>=60_000&&value<=MAX_CALL_MS?value:DEFAULT_CALL_MS;
