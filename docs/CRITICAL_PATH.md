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

## Model comparison

`server/shared/model-comparison.ts` compares answer models on the same cases: required approved facts, forbidden claims and grounding, with median and (from 100 cases) p95 reasoning time. Ranking puts unsupported claims first, then accuracy, then speed, so speed never offsets a wrong answer. Speech models are compared separately through the voice timing above.

## Choosing the answer model

`scripts/compare-answer-models.mjs` turns the comparison into evidence from a real Dev endpoint. Set a Dev test workspace to the model under test in the Command Centre, then run `node --import tsx scripts/compare-answer-models.mjs run --url <chatWithAgent URL> --key <embed key> --origin <host origin> --label <model label>`. Each of the 24 synthetic cases in `evaluation/model-cases.json` (built from the Synthetic Garden Rooms facts: prices with VAT and exclusions, consultation details, coverage, guarantee, installation time, unknown services that must not be called unavailable, and an out-of-scope question) is posted as a new conversation, and the answer, grounded flag and wall-clock time are saved to `evaluation/model-runs/<label>.json`. The embed key is not saved. Repeat for each model, then run `report` to write `docs/MODEL_COMPARISON.md`, ranked by unsupported claims, then accuracy, then median time, with p95 only from 100 cases. A failed request is never counted as correct.

The answer model stays a per-workspace choice made by a Detent administrator. A faster model is acceptable only with zero unsupported claims and no accuracy loss against the current model. Wall-clock time includes network time, so compare runs made from the same machine and network.

## Not measured here

No live latency figures exist yet. The Phase 1 targets (p95 simple-answer onset of 2.5 seconds or less, median of 1 second where feasible) need real sessions on Dev with at least 100 turns per device profile.
