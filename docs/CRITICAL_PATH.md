# Turn critical path (P2-02)

What the visitor waits for, in order, and what was changed.

## Text and voice answer turn (`chatWithAgent`)

1. Admission, visitor message and input revision (one short locked write).
2. Guardrails, assistant behaviour and recent history, read together.
3. **In parallel:** approved-knowledge retrieval and answer generation, answer checking (`renderApprovedReply`), and, from this release, qualification extraction. Extraction reads only the visitor's message, history and known answers, so it no longer waits for the answer. Its result is used only if the turn reaches qualification; otherwise it is discarded, never recorded, and the trace says `qualification: discarded`. Turns that cannot reach qualification (small talk, clarification, handoff requests, declines) never start it.
4. Conversation Web step, qualification recording and next-question selection, then the reply is stored.

Each reply's `turn_trace` now carries `answer_ready_ms` (when the answer was decided) beside the existing stage timings, and `qualification` (`used`, `retried`, `discarded` or empty).

## Voice timing

`server/shared/voice-timing.ts` records, per voice turn: provider speech end (or transcript arrival where the provider gives no speech end), transcript, reply, and first audible output. Exact clips report their browser start time, converted with the clock offset measured on the status request that carried the receipt; those values include one-way network transit and are marked as estimates. Native replies use the provider's own playback start. Holding comments are measured separately and never count as the answer. The session's usage record gets a `voice_timing` summary; a p95 is reported only from 100 or more measured turns.

## Prefetch from partial speech

Once a partial transcript has three words, the tenant's approved-knowledge index is loaded so retrieval is warm when the visitor finishes. It is read-only: nothing is answered, recorded or committed from partial speech. The cache is keyed by tenant and checked against the approved-knowledge revision on every use, so stale results are not served. Each prefetch is logged with tenant, turn and a coarse intent; the words are not kept.

## Progress wording

Still one update per operation, only after 1.5 seconds of pending work (CH07). If the visitor had already waited three seconds or more by the time it would play, it acknowledges the wait ("Thanks for waiting, I'm still checking that.") rather than sounding newly started.

## Pre-recorded approved wording

Exact-wording speech is the slowest step before a visitor hears anything. Approved wording that recurs (the greeting, request-form questions, clarification and handoff phrases, progress updates, Conversation Web responses and approved price wording) is synthesised ahead of time in the workspace's voice, so those segments skip the speech provider call entirely and start as soon as the reply is ready. In native sessions a recorded conversational reply goes to the exact adapter for the same reason. Only approved wording is recorded; see `docs/VOICE_ADAPTER_CAPABILITIES.md`. The usage record counts `speech_cache_hits` and `speech_cache_misses` per voice session; no onset saving has been measured yet.

## Model comparison

`server/shared/model-comparison.ts` compares answer models on the same cases: required approved facts, forbidden claims and grounding, with median and (from 100 cases) p95 reasoning time. Ranking puts unsupported claims first, then accuracy, then speed, so speed never offsets a wrong answer. Speech models are compared separately through the voice timing above.

## Not measured here

No live latency figures exist yet. The Phase 1 targets (p95 simple-answer onset of 2.5 seconds or less, median of 1 second where feasible) need real sessions on Dev with at least 100 turns per device profile.
