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

## Choosing the answer model

`scripts/compare-answer-models.mjs` turns the comparison into evidence from a real Dev endpoint. Set a Dev test workspace to the model under test in the Command Centre, then run `node --import tsx scripts/compare-answer-models.mjs run --url <chatWithAgent URL> --key <embed key> --origin <host origin> --label <model label>`. Each of the 24 synthetic cases in `evaluation/model-cases.json` (built from the Synthetic Garden Rooms facts: prices with VAT and exclusions, consultation details, coverage, guarantee, installation time, unknown services that must not be called unavailable, and an out-of-scope question) is posted as a new conversation, and the answer, grounded flag and wall-clock time are saved to `evaluation/model-runs/<label>.json`. The embed key is not saved. Repeat for each model, then run `report` to write `docs/MODEL_COMPARISON.md`, ranked by unsupported claims, then accuracy, then median time, with p95 only from 100 cases. A failed request is never counted as correct.

The answer model stays a per-workspace choice made by a Detent administrator. A faster model is acceptable only with zero unsupported claims and no accuracy loss against the current model. Wall-clock time includes network time, so compare runs made from the same machine and network.

## Not measured here

No live latency figures exist yet. The Phase 1 targets (p95 simple-answer onset of 2.5 seconds or less, median of 1 second where feasible) need real sessions on Dev with at least 100 turns per device profile.

## Experience recommendations 2 to 5 (2026.12.01v0.25)

- **Early answer release (2).** Once a grounded factual answer has passed every check (approved evidence, price facts, Conversation Web), chat hands it to the voice layer before qualification, the next question and storage finish. Only answers the later steps can add to are released; booking, handoff, clarification and out-of-scope replies are not. The voice layer speaks it at once and, when the full reply arrives, speaks only what follows it; a different final reply stops the early audio and replaces it. Sentence-by-sentence generation is not implemented: it would need streaming verification and would weaken the checks.
- **Instant acknowledgement (3, native voice pilot).** A fixed, figure-free phrase chosen by intent ("Sure, let me check the price.") is spoken natively as soon as the visitor finishes; the checked answer replaces it. Skipped for backchannels, wait requests, corrections, regulated advice and request forms. Counted per session (`acknowledgements`).
- **Shorter voice answers (4).** Voice turns use at most three sentences and a speakable style; text is unchanged.
- **Tunable timings (5).** `VOICE_TUNING` (JSON) and `workspace.voice_tuning` set confirm_ms, spelling_wait_ms, progress_delay_ms, speaker_silence_ms, spelling_silence_ms and eagerness, each clamped to safe limits. `node --import tsx scripts/voice-tuning-report.mjs <records.json>` writes docs/VOICE_TUNING_REPORT.md with conservative suggestions per device profile from session records (20 sessions minimum). Next 3: the browser detects a device class (mobile, desktop, wired_headset, bluetooth_headset, speakerphone, otherwise default) from enumerateDevices labels, the microphone track settings and the user agent, and sends only the class name. Each class has its own starting timings (CLASS_DEFAULTS in server/shared/voice-tuning.ts) and accepts overrides under "classes" in VOICE_TUNING and workspace.voice_tuning. Sessions record device_class with premature replies, spelling waits, timeouts and splits; the report suggests per-class values only above a minimum sample (20 turns, 5 spellings, 10 interruptions). The starting values are not yet confirmed on real devices: follow the Dev procedure in docs/VOICE_TUNING_REPORT.md.

## Experience recommendation 7: speculative answering (2026.12.01v0.27)

In native voice pilot sessions, when the provider hears the end of speech, the turn is rehearsed on the words transcribed so far (four words or more, no request form open, once per utterance). A rehearsal reads normally, writes nothing (`server/shared/rehearsal.ts` answers every write in memory; model usage records still pass through because the cost is real) and stops once the answer is decided. Its model calls are remembered for 20 seconds, scoped to the conversation and session. When the confirmed transcript arrives with the same words, the real turn's identical model calls reuse those results; different words simply generate afresh. Failures and empty results are never reused. Each session records `rehearsals` and `rehearsal_reuse`, so the extra cost of discarded rehearsals can be weighed against the time saved on Dev.

## Fast first words (next increment after 2026.12.01v0.29)

Goal: the first useful words of an answer arrive sooner, without weakening any approved-knowledge check. Target: median first useful audio of 1 second or less for repeat questions.

### Answer cache

`server/shared/answer-cache.ts` keeps checked answers to each workspace's common questions. The key is the workspace, the channel (voice answers are shorter and styled for speaking), the normalised question (lower case, punctuation and whitespace collapsed), a digest of the answer context (assistant profile and adopted guidance, platform guardrails, behaviour, answer model, time format) and an evidence fingerprint: the approved, active knowledge sources with their approval and update times, and the latest published BD configuration version (which carries the Conversation Web).

- **Stored only** when the turn committed as a plain factual answer: grounded, `answered`, no handoff, booking, request form or human request, no email address, telephone number or web address, worked out with no earlier conversation (first turn), and with no conversation state (open request form, pending question, Conversation Web route part-way through, recorded visitor facts, earlier service topic, a reference to earlier messages, or a pending welcome-back). A price answer is not stored when the workspace sets a price age limit, because that check depends on the date. The evidence is read before retrieval and read again before storing; if it changed during the turn nothing is stored.
- **Served only** under the same conditions (any turn in a conversation, as long as nothing has been built up). A hit skips retrieval, answer generation and answer checking, and is otherwise handled exactly like a generated answer: the reply Message, `turn_trace` (`delivery: answer_cache`, `timings.answer_cache_ms`), the turn record, the approved service scope, the Conversation Web step, qualification and the next question all run as before. The Test trace shows `answerCache: hit|miss|skipped`. No model usage row is written for a hit because no model was called; qualification calls still record their usage as normal.
- **Never across workspaces:** the workspace id is in the key, the folder and the entry, and an entry is refused unless all three match.
- **Invalidation:** `manageKnowledgeSource` clears the workspace's entries on approve, withdraw, archive, restore and delete (single and bulk), and `schedulePrewarm` clears them on BD setup and Conversation Web publication. The fingerprint guards staleness on its own as well, and entries expire after 7 days.
- **Turned on** by the API process at start-up (`server/index.ts`); `ANSWER_CACHE=off` turns it off. Tests and tools run without it unless they pass a store.
- **Storage:** file store per tenant under `STORAGE_PATH/answer-cache/<workspaceId>/`, memory store in tests, purged with the tenant by retention. No schema change.

### Pre-recorded cached answers

`approvedSpeechInputs` now adds the spoken wording of the workspace's top 20 cached voice answers, ranked by question frequency over visitor messages still within retention. Counts are held in memory only, keyed by the hashed normalised question; questions with digits or an @ are never counted. A newly cached voice answer schedules a prewarm at most once every 10 minutes per workspace (voice workspaces only). With the answer cached and its audio recorded, a repeat question in voice is released and played without an answer-model or speech-provider call.

### Critical path change: early release moved forward

Inspecting the answer path showed that a grounded answer, once it had passed evidence validation, answer checking and the price checks, still waited for the approved-scope update (a conversation lock, a re-read and a write) and, where a Conversation Web is published, the web step (a knowledge-source read and graph validation) before it was released to the voice layer. Neither can change a grounded `answered` reply: each acts only when there is no grounded answer, or adds a separate question. The release now happens straight after the price check. Every grounding and price check still runs first, the release conditions are unchanged, and a reply decided by the web step (an approved response variant) is still released at the old point. The superseded check that used to happen inside the scope update no longer gates the release; the voice layer already ignores an early answer for a turn it is no longer asking (`entry.asking` in `server/runtime/live-voice.ts`), and an aborted request is not released. `tests/server/answer-cache.test.ts` checks the release now comes before any conversation write after admission.

### What was measured

`scripts/measure-first-words.ts` runs the real `chatWithAgent` handler on the in-memory test service with fixed simulated delays: 10 ms per database call, 1,200 ms answer generation, 300 ms answer checking, 900 ms qualification extraction and 600 ms follow-up wording. It times when a grounded voice answer is released (first useful words available to speak) and when the reply returns, as a median of 20 runs each. `--entry` times an earlier handler the same way. These are synthetic code-path timings, not live figures: they include no provider, network, speech synthesis or SQL Server time.

| Handler | First words, generated | First words, cache hit | Full reply, generated | Full reply, cache hit |
| --- | --- | --- | --- | --- |
| 2026.12.01v0.29 (before) | 1,627 ms | no cache | 2,332 ms | no cache |
| This change, cache off | 1,606 ms | n/a | 2,332 ms | n/a |
| This change, cache on | 1,606 ms (miss) | 95 ms | 2,332 ms (miss) | 1,710 ms |

Moving the early release saves about two database round trips on every grounded answer (21 ms at 10 ms each here, 1,627 ms to 1,606 ms; more with a published Conversation Web, which this harness does not enable). A cache miss costs no extra time in the harness: the evidence read replaces the adopted-guidance read the miss path needed anyway. A cache hit releases its answer after the admission writes and the evidence reads only (95 ms at 10 ms per call), instead of after generation and checking. The full reply on a hit still waits for qualification and the follow-up question, which is why it only falls to 1,710 ms. With the answer pre-recorded, first useful audio on a hit is that release time plus the browser's clip start, so the 1 second target looks reachable for repeat voice questions, but it has not been measured on Dev.

### Not verified on Dev

No live latency has been measured. Hit rate, the real cost of the evidence reads on SQL Server, onset of pre-recorded cached answers in each voice provider, and the effect of the 10-minute prewarm on speech usage all need real sessions on Dev (at least 100 voice turns per device profile for a p95).

## Lean answer prompt (speed plan step 4)

Goal: cut the time the answer model takes on a new question by sending it less and asking it for less, with no loss of grounding or accuracy. Only the main answer call in `chatWithAgent` changed. Answer checking, the price checks, recovery evidence, contact routes, the answer cache and the response path are unchanged and still use every retrieved passage.

### How it was measured

`node --import tsx scripts/prompt-size-report.mjs` (add `--markdown` for these tables) builds the real answer prompt for 14 synthetic cases in `evaluation/prompt-size-cases.mjs`, with no network and no keys. The cases run a ten-page synthetic Garden Rooms website through the real chunking, search and passage code, then build the prompt twice: with the frozen original (`tests/server/helpers/legacy-answer-prompt.ts`, a verbatim copy of the 2026.12.02v0.2 prompt) and with the lean builder (`server/shared/answer-prompt.ts`). Tokens are approximate: characters divided by four, not a tokenizer count. The schema is counted because it is sent with every call as the response format. `out-of-scope` finds no passages, so `chatWithAgent` makes no answer call for it; it is listed but left out of the part totals.

### Before and after

| Case | Type | Records before | Records after | Characters before | Characters after | Approx. tokens before | Approx. tokens after | Cut |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| price-conditions | price | 60 | 36 | 29,914 | 19,908 | 7,479 | 4,977 | 33.4% |
| price-4x5 | price | 60 | 55 | 29,159 | 21,995 | 7,290 | 5,499 | 24.6% |
| price-budget | price | 50 | 50 | 26,271 | 20,704 | 6,568 | 5,176 | 21.2% |
| price-voice | price, voice | 60 | 55 | 30,460 | 22,815 | 7,615 | 5,704 | 25.1% |
| multi-part | multi | 60 | 56 | 29,596 | 22,580 | 7,399 | 5,645 | 23.7% |
| multi-consult | multi | 47 | 36 | 25,766 | 19,342 | 6,442 | 4,836 | 24.9% |
| out-of-scope (no answer call) | scope | 0 | 0 | 13,735 | 12,018 | 3,434 | 3,005 | 12.5% |
| unknown-pool | scope | 27 | 27 | 20,745 | 16,949 | 5,186 | 4,237 | 18.3% |
| unknown-finance | scope | 27 | 27 | 20,207 | 16,411 | 5,052 | 4,103 | 18.8% |
| overview | overview | 40 | 40 | 25,754 | 20,907 | 6,439 | 5,227 | 18.8% |
| overview-voice | overview, voice | 40 | 40 | 26,324 | 21,465 | 6,581 | 5,366 | 18.5% |
| follow-up | multi | 47 | 36 | 25,877 | 19,593 | 6,469 | 4,898 | 24.3% |
| lead-sizes | lead | 60 | 49 | 29,169 | 21,447 | 7,292 | 5,362 | 26.5% |
| scheduling | lead | 46 | 46 | 26,329 | 21,042 | 6,582 | 5,261 | 20.1% |

| Part (all cases with an answer call) | Characters before | Characters after | Approx. tokens before | Approx. tokens after | Cut |
| --- | ---: | ---: | ---: | ---: | ---: |
| Instructions | 113,882 | 92,417 | 28,471 | 23,104 | 18.8% |
| Persona and profile | 6,864 | 6,864 | 1,716 | 1,716 | 0% |
| Guardrails | 44,944 | 44,944 | 11,236 | 11,236 | 0% |
| Passages | 164,543 | 106,003 | 41,136 | 26,501 | 35.6% |
| History and question | 5,432 | 5,432 | 1,358 | 1,358 | 0% |
| Schema | 9,906 | 9,498 | 2,477 | 2,375 | 4.1% |
| Total | 345,571 | 265,158 | 86,393 | 66,290 | 23.3% |

Average per answer call: about 6,650 tokens before and 5,100 after (about 1,550 fewer). Guardrail policies, the tenant profile and the conversation are sent in full, unchanged.

### What was cut

- **Repeated instructions.** Each rule is now stated once. The original said "use only approved evidence" four ways, "untrusted input" four ways, "select up to three excerpts" twice and "qualification is not a fact" twice. No rule was removed: grounding, exact item and price matching, conditions and exclusions, budgets below a starting price, scope, professional advice, clarification, multi-part answers, business identity, voice style, scheduling and the overview rules are all still there and each is asserted in `tests/server/lean-prompt.test.ts`. The one instruction dropped outright ("if a clarification is necessary, ask one specific question") had no effect, because the clarification wording comes from `clarificationReply`, not the model.
- **Record boilerplate.** Every record carried `"source_type":"approved_customer_knowledge"` and `"previous_service_passage":false`. The prompt now says once that every record is approved customer knowledge, and a record is marked `previous_service_passage` only when it is one. This is the largest single saving.
- **Fewer passages when the ranking is clear.** Retrieval offers up to nine ranked sections. A focused question sends only the top five when they already contain every search term that appears in sections six to nine; an overview keeps eight. A focused question also offers up to 60 passages, best match first: when the first 24 already contain every keyword of the question, only the first 36 are sent. Neither cut applies to a price question while a dropped section or passage carries a price figure, or to the section holding the conversation's previous service passage. In these cases one or both cuts fired on 7 of 14 questions (the section cut on 5, the passage cut on 3, both on `price-conditions`); every passage each case needs is still offered (asserted per case).
- **Schema.** `next_question` is read only in a lead conversation, so it is asked for, and explained, only there. Every other field is still requested because the code reads it.
- **Output cap.** The answer call asks for at most 1,500 output tokens (`ANSWER_MAX_OUTPUT_TOKENS`; raised from the branch's 900 at integration, because a cut-off answer fails the whole turn and a cap only saves time when an answer would run longer); before, OpenAI allowed 1,600 and Anthropic 4,096. A full answer (up to seven sentences, a shorter alternative, a question and three excerpt ids) is a few hundred tokens. `server/shared/ai.ts` honours an explicit cap only below 1,600, so every other caller is unchanged.

### Accuracy check on Dev (Tom)

The live comparison needs Dev and provider keys, so it was not run here. It uses the existing harness and `evaluation/lean-prompt-cases.json`: all 24 cases from `evaluation/model-cases.json`, unchanged, plus 9 new synthetic cases (a price with its VAT and groundworks conditions, a budget below the starting price, three multi-part questions, two overview questions, a prompt-injection request and a request for legal advice).

1. Use the Dev test workspace loaded with the Synthetic Garden Rooms facts. Keep its answer model, guardrails and knowledge the same for both runs. Set `ANSWER_CACHE=off` on the Dev API for both runs, so every case reaches the model rather than a kept answer. Run both from the same machine and network.
2. With Dev on the current build (before this change), from a checkout of this branch: `node --import tsx scripts/compare-answer-models.mjs run --url <Dev chatWithAgent URL> --key <embed key> --origin <host origin> --label lean-before --cases evaluation/lean-prompt-cases.json`
3. Deploy the build with this change to Dev, restart the API, then run the same command with `--label lean-after`.
4. `node --import tsx scripts/lean-prompt-regressions.mjs --before lean-before --after lean-after`. It scores both runs with the model-comparison scoring and prints PASS or FAIL, the cases that changed and the median wall-clock time of each run.

**Pass bar: no case may move from correct to incorrect** (exit code 0). A case missing from the after run counts as incorrect. If any case regresses, record a second pair (`lean-before-2`, `lean-after-2`). A regression that repeats blocks the release and the cut responsible is reverted. A case that also fails on the before build in the second pair is model noise and is recorded as such. The run files hold synthetic answers only, never the embed key; keep them out of the release commit unless they are wanted as evidence. Do not run `report` for this check: it rewrites `docs/MODEL_COMPARISON.md`.

### Expected time saving (judgement, not measured)

No live timing was possible here. Judgement: about 1,550 fewer input tokens per answer call should shorten time to first output token by roughly 50 to 150 ms on gpt-4.1-mini and more on larger models. Not asking for `next_question` outside lead conversations saves generating it when the model would have filled it, perhaps 100 to 250 ms on those turns. Together, roughly 100 to 400 ms off a new-question answer, around 5 to 15% of the 1,200 ms answer generation assumed in the first-words harness above. The output cap does not speed a normal answer; it ends a runaway reply at 900 tokens instead of 1,600 or 4,096. Medians from step 4 of the Dev check are the real figure and replace this estimate once recorded.

## Database work on a typed turn (RC2.1 speed, lat-db)

`scripts/load/turn-path.ts` runs the real API on a temporary SQLite copy with the text model stubbed, sends typed turns one at a time the way the widget does, and, with `ENGAGE_QUERY_TRACE=on`, lists every statement each request ran, where from, and whether it started before the reply left the server. `--delay N` adds N ms before each statement (3N per lock) as a stand-in for SQL Server round trips. Widget polling for the full result is reported separately.

What a first typed turn waits for, in order (after the change): the API rate limit counter; the kill switch (workspace by key, platform switch); the admission lock with the per-visitor and per-address abuse limits; the new conversation's enquiry and callback configuration (now read beside admission); the conversation, the visitor message and the input revision; assistant behaviour, content items and approved knowledge; the reply message and the conversation commit under the conversation lock. On SQL Server each statement is one round trip (about 1 to 2 ms in region), each lock is three (begin, `sp_getapplock`, commit) and statements inside a lock run one after another; the knowledge scan grows with the tenant's approved knowledge.

Changed:
- Writes return the row as written instead of reading it straight back (create one statement, update two).
- The customer's usage counters (alerts only, never a refusal) run beside the reply. They always run, failures are logged, and an unrecorded turn still gives its hits back. The abuse limits still refuse before anything is saved.
- A new conversation's configuration reads overlap admission.

Measured (80 turns each, same harness and settings, provider stub 300 ms first and 900 ms answer; synthetic, not live and not SQL Server):

| | before | after |
|---|---|---|
| Statements before the reply, mean (p50, p95) | 21.9 (21, 28) | 14.4 (14, 19) |
| With 2 ms per statement: statements before the reply, mean (p95) | 19.4 (26) | 13.0 (17) |
| With 2 ms per statement: database busy time before the reply, p50 / p95 | 44.3 / 61.1 ms | 30.5 / 39.6 ms |
| With 2 ms per statement: instant reply, first turn, server p50 / p95 | 60.5 / 78.7 ms | 38.1 / 49.3 ms |
| With 2 ms per statement: instant reply, later turn, server p50 / p95 | 42.6 / 50.6 ms | 31.4 / 37.6 ms |
| With 2 ms per statement: checked reply, first turn, server p50 / p95 | 368.7 / 429.8 ms | 332.5 / 387.2 ms |

Not changed and why: the read inside a conversation update after the locked read (other writers take the record lock, not the conversation lock); the approved knowledge read twice on a checked turn (once for instant replies, once by the answer's lookup), because sharing it within a turn could use a source withdrawn during the turn; the two abuse limits still run in order.
