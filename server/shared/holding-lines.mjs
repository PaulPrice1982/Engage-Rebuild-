// RC2.1 (product owner, 08/12/2026): when a reply cannot start within the speed target (1 s for instant replies, 2 s
// otherwise), the visitor gets a short holding line straight away so they know it is being checked. The full answer may
// then take longer. Shared by the API (Live's instructions) and the widget, so it has no imports.
// Rules for every line: short, neutral (no "good question": the line is chosen before the reply is known, and may
// come before a complaint or a sensitive reply), no promise of an answer, price or person, and never a hint that a
// member of staff is checking. "voice" marks the lines under eight words that suit speech; "checked" marks the ones that suit price,
// date and condition questions.
export const HOLDING_SET = [
  ['Let me check that for you.', 'voice'],
  ['One moment while I check.', 'voice'],
  ['Just checking that now.', 'voice'],
  ['Give me a second to look that up.', ''],
  ['Let me look into that.', 'voice'],
  ['Bear with me a moment.', 'voice'],
  ['Just a moment, I\'m checking.', 'voice'],
  ['Let me find that for you.', 'voice'],
  ['One moment while I look that up.', 'voice'],
  ['Let me check through the details.', 'checked'],
  ['I\'ll just double-check that.', 'voice checked'],
  ['Let me check that properly.', 'checked'],
  ['One second, I\'m looking that up.', 'voice'],
  ['Let me bring that up.', 'voice'],
  ['Just a second while I find that.', ''],
  ['Let me check the details.', 'voice checked'],
  ['I\'m checking that now.', 'voice'],
  ['Let me get that right for you.', 'checked'],
  ['Hold on a moment, I\'m checking.', ''],
  ['Let me have a quick look.', 'voice'],
  ['Just looking that up now.', 'voice'],
  ['I\'ll check that for you now.', 'voice'],
  ['Let me check the latest information.', 'checked'],
  ['Bear with me while I check.', 'voice'],
  ['Let me just make sure.', 'voice checked'],
  ['Let me look that up properly.', ''],
  ['A quick check and I\'ll be right with you.', ''],
  ['Just making sure I\'ve got this right.', 'checked'],
  ['Let me check what we have on that.', ''],
  ['Give me a moment to check.', 'voice'],
  ['Let me check that\'s still correct.', 'checked'],
  ['I want to get this right, one moment.', 'checked'],
  ['Let me check the specifics.', 'voice checked'],
  ['Checking that for you now.', 'voice'],
  ['Let me take a quick look.', 'voice'],
  ['One moment, please.', 'voice'],
  ['Let me check that first.', 'voice checked'],
  ['Checking the details now.', 'voice'],
  ['Let me check the exact details.', 'checked'],
  ['Just a moment while I look into that.', ''],
  ['Let me find the details for you.', ''],
  ['Let me check our information on that.', ''],
  ['Leave it with me for a second.', ''],
  ['Let me just look that up.', 'voice'],
  ['A moment while I check the details.', 'checked'],
  ['Let me double-check that for you.', 'checked'],
  ['I\'ll just find that for you.', 'voice'],
  ['Let me make sure that\'s accurate.', 'checked'],
  ['Bear with me, I\'m checking now.', 'voice'],
  ['Let me check, so I get this right.', 'checked'],
];
export const ALL_HOLDING_LINES = HOLDING_SET.map(([line]) => line);
export const VOICE_HOLDING_LINES = HOLDING_SET.filter(([, tags]) => tags.includes('voice')).map(([line]) => line);
// Build six speed (2026.12.15): the spoken lines a Live voice call plays from pre-recorded clips in the browser
// (server/shared/local-voice-clips.ts): five words or fewer, at most 12, so the set reaches the browser quickly and a line
// that Live's answer cuts short is cut early.
export const LOCAL_HOLDING_MAX = 12;
export const LOCAL_HOLDING_WORDS = 5;
export const localHoldingLines = (lines = VOICE_HOLDING_LINES) => lines.filter((line) => String(line).trim().split(/\s+/).length <= LOCAL_HOLDING_WORDS).slice(0, LOCAL_HOLDING_MAX);

const firstWord = (line) => String(line || '').trim().split(/\s+/)[0].replace(/[^A-Za-z']/g, '').toLowerCase();

// Picks the next line: never one already used in this conversation (until every line has been used once), and never
// one that starts with the same word as the line before. About 20 lines start with "Let", so the most common opening
// left is used whenever leaving it would make a repeat unavoidable later; otherwise openings are weighted by how many
// lines are left with each. `used` is the list of lines shown so far, oldest first.
export function nextHoldingLine(used = [], { lines = ALL_HOLDING_LINES, random = Math.random } = {}) {
  const round = used.length % lines.length;
  const fresh = new Set(round ? used.slice(-round) : []);
  const unused = lines.filter((line) => !fresh.has(line));
  const last = firstWord(used[used.length - 1]);
  const groups = new Map();
  for (const line of unused) groups.set(firstWord(line), [...(groups.get(firstWord(line)) || []), line]);
  const open = [...groups.entries()].filter(([word]) => word !== last);
  if (!open.length) return unused[Math.min(unused.length - 1, Math.floor(random() * unused.length))];
  const [biggest, members] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (biggest !== last && members.length > unused.length - members.length) return members[Math.min(members.length - 1, Math.floor(random() * members.length))];
  const pool = open.flatMap(([, group]) => group);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

// Build 6.1 sequencing (product owner, 16/12/2026): the answer is due within 2 s. Only when it will take longer do the
// holding lines start, at the 2 s mark, then rotate (no repeats, never two at once) until the answer starts, when they
// stop at once. Nothing ever talks or types over anything else.
// HOLD_START_MS: when the first holding line is seen or heard, from the visitor sending (text) or finishing speaking
// (voice). TEXT_HOLD_AFTER_MS: the chat draws its line this long after sending, so it is on screen by the 2 s mark.
// VOICE_HOLD_LEAD_MS: a spoken line is cued this much before the mark, for the cue to reach the browser and start.
// v0.8.1: 500 ms (was 250). Cue to first audio measures 350 to 400 ms, so 250 left a quarter to a third of slow turns
// with nothing heard by 2 s; 500 aims the first audio at about 1.75 s, p95 under 2 s.
// HOLD_ROTATE_MS: the next line in typed chat (start to start). HOLD_GAP_MS: the pause after a spoken line ends before
// the next one, while the answer is still not ready.
export const HOLD_START_MS = 2000;
export const TEXT_HOLD_AFTER_MS = 1800;
export const VOICE_HOLD_LEAD_MS = 500;
export const HOLD_ROTATE_MS = 3000;
export const HOLD_GAP_MS = 1200;
// The wait from the voice model's end-of-speech event (which comes `silenceMs` after the visitor stops) to the cue.
export const voiceHoldAfterMs = (silenceMs = 650) => Math.max(0, HOLD_START_MS - Math.max(0, Number(silenceMs) || 0) - VOICE_HOLD_LEAD_MS);
// v0.8.1: when the line is spoken by the voice model instead of played from a recording (the browser has no clips), the
// model's own time to first audio (about 500 ms, against about 80 ms for a clip) comes on top, so it is cued 300 ms earlier: still late enough
// that a reply Live starts at its usual pace is not talked over.
export const VOICE_MODEL_HOLD_EXTRA_MS = 300;
export const voiceModelHoldAfterMs = (silenceMs = 650) => Math.max(0, voiceHoldAfterMs(silenceMs) - VOICE_MODEL_HOLD_EXTRA_MS);
// Build 6.2 (Paul, 16/12/2026: time the holding cues per call, as on the POC): both cues come from the turn detection the
// call's session is opened with, so the owner's Silence duration (Conversation behaviour, 300 to 1500 ms),
// LIVE_VOICE_SILENCE_MS and semantic VAD all keep "heard by 2 s after the visitor's last word" where it can be kept.
// cue = max(HOLD_CUE_FLOOR_MS, HOLD_START_MS - end of turn - time to sound), where time to sound is 500 ms for a
// recorded clip (VOICE_HOLD_LEAD_MS) and 800 ms for a line the model speaks (that plus VOICE_MODEL_HOLD_EXTRA_MS).
// At Engage's default 650 ms silence that is 850 ms (clip) and 550 ms (model), exactly the build 6.1 values.
// HOLD_CUE_FLOOR_MS: never sooner than 50 ms after the end-of-speech event, so a reply that is already decided (an
// instant or guarded reply) stops the cue first (the same 50 ms build six used). With a long silence the 2 s mark cannot
// be met: a clip reaches the floor at 1450 ms silence and a model-spoken line at 1150 ms. The line is then cued at the
// floor and heard as soon as it can be (a clip at about silence + 550 ms, a model-spoken line at about silence + 850 ms;
// with 1500 ms, about 2.05 s and 2.35 s).
// Semantic VAD has no fixed silence: the model ends the turn when it judges the visitor has finished. OpenAI documents
// only its longest waits (low 8 s, medium and auto 4 s, high 2 s, when the visitor seems unfinished); a finished
// sentence ends far sooner. SEMANTIC_END_OF_TURN_MS is therefore an ESTIMATE, not a measurement: low 1500 ms, medium and
// auto 1000 ms, high 600 ms. If the real end of turn is shorter the line is heard before 2 s; if longer, after it. With
// Low eagerness the estimate is past both floors, so 2 s is not expected to be met.
export const HOLD_CUE_FLOOR_MS = 50;
export const VOICE_MODEL_TIME_TO_SOUND_MS = VOICE_HOLD_LEAD_MS + VOICE_MODEL_HOLD_EXTRA_MS;
export const SEMANTIC_END_OF_TURN_MS = Object.freeze({ low: 1500, medium: 1000, auto: 1000, high: 600 });
// The time from the visitor's last word to the voice model's end-of-speech event, for a Realtime turn_detection object.
// Server VAD with no usable silence_duration_ms falls back to Engage's default 650 ms.
export const endOfTurnMs = (turnDetection = {}) => turnDetection?.type === 'semantic_vad'
  ? (SEMANTIC_END_OF_TURN_MS[turnDetection.eagerness] ?? SEMANTIC_END_OF_TURN_MS.medium)
  : Math.max(0, Number(turnDetection?.silence_duration_ms) || 650);
// The two cues for one call, in ms after the end-of-speech event: clipMs (recorded clip), modelMs (spoken by the model).
export const voiceHoldTiming = (turnDetection = {}) => {
  const endOfTurn = endOfTurnMs(turnDetection);
  return { endOfTurnMs: endOfTurn, clipMs: Math.max(HOLD_CUE_FLOOR_MS, voiceHoldAfterMs(endOfTurn)), modelMs: Math.max(HOLD_CUE_FLOOR_MS, voiceModelHoldAfterMs(endOfTurn)) };
};
