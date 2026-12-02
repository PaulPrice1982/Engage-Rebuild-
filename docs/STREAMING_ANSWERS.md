# Streaming answers (speed plan step 2)

Status: on by default from 2026.12.02v0.9 (the two-second target). `STREAM_ANSWERS=off` turns it off for the environment, and `streaming_answers_off: true` on a workspace turns it off for that customer; with it off, every turn runs exactly as before. Typed chat receives the first checked sentence through the early-answer reply, so no proxy buffering change is needed for typed chat. From v0.9 a plain, low-risk sentence is checked locally (server/shared/risk-check.ts); a sentence with a price, figure, date, promise, condition or negation still gets the full AI check. The switch-on steps below describe the earlier pilot and are kept for history.

## Goal

Show and speak the first checked words of a new answer as soon as they exist, the way ChatGPT does, without ever showing or speaking a claim that has not passed a check.

Today `chatWithAgent` makes one non-streamed JSON call (`generateTurn` to `generateEvidence`), waits for the whole object, runs `renderApprovedReply` and the price and scope checks on the whole answer, and only then releases it (`onAnswerReady` for voice). The visitor waits for the model to finish writing every field, including `next_question` and `evidence`, before the first word appears.

## What was built

### `server/shared/ai-stream.ts`

- `streamEvidence(service, workspace, request, {onField, fields, signal, channel, onFallback})` sends the same request body as `generateEvidence` with `stream: true` (OpenAI Responses API or Anthropic Messages) and resolves to the same parsed object.
- While the model writes, `createFieldExtractor` reads the JSON incrementally and calls `onField(name, textSoFar, done)` whenever a watched top-level string field grows (default `draft_answer` and `brief_answer`; add `domain` to gate on it). It handles escapes, `\uXXXX` including surrogate pairs, keys and values split anywhere across chunks, and ignores nested objects that reuse a key name. A half-received surrogate pair is never reported.
- Usage: `recordModelUsage` is called once per provider response, when the terminal event arrives (`response.completed`, `response.incomplete` or `response.failed` for OpenAI; `message_stop` for Anthropic, with input tokens from `message_start` merged with output tokens from `message_delta`). A stream that breaks before a terminal event records nothing, exactly as `generateEvidence` records nothing when its connection fails.
- Timeout and abort: one deadline of `request.timeoutMs` (default 45 seconds) covers the connection and the whole stream. A cancelled turn rejects with the cancel reason; an expired deadline rejects with the timeout error. Neither falls back.
- Fallback: any other streaming failure (connection error, HTTP error, provider error event, incomplete answer, invalid JSON, stream ended early) calls `onFallback({reason, emitted})` and then the non-streamed `generateEvidence` with only the time that remains. `emitted` says whether text had already been reported. Providers other than OpenAI and Anthropic go straight to `generateEvidence`.
- `strictSchema` is now exported from `ai.ts` so both paths send an identical schema. Credentials stay inside the existing `openAI` and `anthropic` helpers and are never logged; the only log line is `answer_stream_fallback` with provider, workspace id and the `emitted` flag.

### `server/shared/sentence-release.ts`

- `createSentenceRelease({check, onRelease, onHalt, signal, holdPrices})` takes the growing text (`update(textSoFar)`, then `finish(finalText)`) and releases complete sentences only.
- Boundaries follow `speech-segments.ts` and are UK-aware: `£1,800.00`, `9.30am`, `9 a.m.`, `e.g.`, `Mr.`, `No. 5`, decimals, single initials and ellipses never end a sentence, and a full stop followed by a lower-case word is not a boundary. A boundary is only taken once the next non-space character has arrived, so `£1,800.` is never cut before `00` streams in.
- Every unit goes through the injected `check(unit, {index, released, text})`, which may be synchronous or asynchronous and returns `true`, `false` or `{ok, reason}`. Units are checked and released strictly in order.
- The first unit that fails, a checker that throws, text that stops extending what was seen before, `halt()` or an aborted `signal` stops all further release for that answer. Nothing after it is checked or released. The integrator then uses the full-answer path.
- A sentence with a price or percentage is held until the next sentence is known, and a qualifying sentence (VAT, exclusions, conditions, "subject to", short follow-ons) is joined to it using the shared `qualifiesPrevious` rule from `speech-segments.ts`. A price is never shown or spoken without its condition, matching the CH05 rule for voice segments.
- `stats()` returns `released`, `held` (units not released: in flight, failed, queued behind a failure, or a held price unit), `first_release_ms`, `halted` and `halt_reason`. `releasedText()` returns the words released so far, and `remainderAfter(released, finalText)` returns what is left of the final answer, or `null` when the final answer does not begin with the released words.

### Tests

`tests/server/streaming-wiring.test.ts` runs the real chat handler with a fake provider stream: switch off gives identical results, sentences are released in order and only after their checks, a failing sentence halts release and the final reply replaces the early words, a price is never released without its condition, voice hears nothing twice (coordinator and speech queue), typed chat gets the first sentence early, and warm-ups and rehearsals never stream.

`tests/server/answer-streaming.test.ts` uses synthetic data and a fake `fetch` that serves scripted event streams in small byte chunks (so `£` is split mid-character). It covers field extraction across every two-way split and single-character chunks, escapes and unicode, nested keys, event framing, UK sentence boundaries, price and condition grouping, a failing sentence halting release, a throwing checker, diverging text, ordering with asynchronous checks, abort, deadline expiry, fallback for each failure type, providers without streaming, and usage recorded once for both providers.

## How it is wired

### The switch

Streaming runs only when all three are true:

1. the API environment sets `STREAM_ANSWERS=on`;
2. the environment's `ENGAGE_CAPABILITIES` lists `streaming_answers_v1` (setting that variable replaces the built-in defaults, so list every feature the environment needs);
3. Detent staff have ticked **Streaming answers (pilot)** for the customer (Command Centre, the customer, Settings, AI & voice, Detent staff controls). This adds `streaming_answers_v1` to the workspace's capabilities.

`streamingAnswersEnabled(workspace)` in `server/shared/streamed-answer.ts` checks all three.

### Which turns stream

In `chatWithAgent`, only the main answer call of a new question that reached retrieval with passages, and only when the turn is not a booking, handoff, contact-only, declined-handoff, suspicious, accepted or declined offer, open request form or inherited-scope turn. Clarifications, small talk, repeat-question, hold and cached answers never reach this call. Warm-ups never stream. Rehearsals never stream or release, but they ask with the same streaming schema, so a live turn that follows a rehearsal reuses its result through the existing memo (and then simply does not stream). A live turn streams only when it has a release hook (`onAnswerReady`): voice always has one, and typed chat has one when the widget asks for an early answer (speed step 1).

### Schema order

When streaming applies, the answer schema is the same schema with `domain`, `request_understood`, `needs_clarification`, `clarification_kind`, `supported` and `evidence` moved ahead of `draft_answer` (`streamingSchema`). Structured output is written in schema order, so the gate fields are complete before the first sentence of the draft can be checked. Only the order changes: the same properties, the same `required` list and the same prompt. If a model ignores the order, the gate reads nothing and no sentence is released; the turn falls back to the full answer.

### Per-sentence checks

`streamEvidence` reports raw chunks (`onChunk`, new) and the growing `draft_answer`. `rootMembersBefore` reads the gate fields written before the draft. `createSentenceRelease` cuts complete sentences (holding a price until its condition is known) and passes each to `streamedUnitCheck`, which applies the checks the full answer gets, using the same functions:

- the gate: `domain` is `related`, `supported` is true, the request was understood, no clarification is needed, and evidence was selected;
- `validateEvidence` on the selected excerpts, exactly as the full path does;
- `renderApprovedReply` on everything released so far plus the new sentence, with the turn's guardrails, sentence limit, negative prompts and the same LLM verifier. This applies the draft rules (every figure must be in the selected passages, no copied passage, no questions, links or markup, length and sentence limits) and the "directly supported" verification. The sentence is released only if the verifier approves that exact text;
- the P2-05 price review (`priceReview`, now shared with the full path): every amount must belong to the product asked about and carry its price type, VAT, charging basis, exclusions and eligibility.

A check that needs the whole answer makes the sentence wait: the verifier sees the released text in full each time, and the gate waits for the fields that come before the draft.

### Release

- Typed chat: one sentence at most. The first released sentence goes out through the speed step 1 early answer (`withEarlyAnswer`), and the widget replaces it with the full reply when it collects the turn.
- Voice: up to three sentences (the voice sentence limit). The first is released as today's early answer (`coordinator.early` or `speech.release`); later ones carry `append: true` and are queued after the words already released (`coordinator.early(text, {append})`, `speech.release(text, {append})`). The released words accumulate, so the final reply speaks only what follows them.
- When the stream ends, no further sentence is released early (a check still running finishes first). The full answer path then runs exactly as today: `renderApprovedReply`, the price check and everything after it.
- If the final checked answer begins with the released words, only the rest is released (`append`), and the final reply adds only its follow-up question. If it does not (a sentence failed and the alternative or recovered answer was chosen, the price check replaced the answer, the stream fell back, or anything else differs), nothing more is released early and the final reply replaces the early words: voice stops the early audio and speaks the final reply, and the widget swaps the early text for the full reply. This is the recommendation 2 fallback already in place.
- A failing sentence, a checker error, a fallback to the non-streamed call, a cancelled turn or the unit cap halts release for the rest of that answer.

### Timings

`first_sentence_ms` (server time from the request to the first released sentence) is recorded in the turn trace timings, only for turns that released one. The responsiveness dashboard shows it as **First checked sentence**. It is server time, so it is not compared with the ChatGPT on-screen reference.

### Cost

Each released sentence costs one verifier call (at most one per typed turn and three per voice turn), on top of the full-answer verifier call that still runs. Those calls are recorded through the existing usage path.

## How to switch it on for one customer

1. On Dev, set `STREAM_ANSWERS=on` in the API environment and add `streaming_answers_v1` to `ENGAGE_CAPABILITIES` (keep every feature already listed). Restart the API.
2. In Command Centre, open the customer, then Settings, AI & voice, Detent staff controls. Tick **Streaming answers (pilot)** and choose Save staff controls.
3. To switch it off for that customer, untick it. To switch it off everywhere at once, remove `STREAM_ANSWERS` or set it to anything other than `on`.

## What Tom must verify on Dev

- **Provider streaming through the outbound proxy.** From the API host, a streamed OpenAI Responses call and a streamed Anthropic Messages call must arrive as a series of events, not one block at the end. Compare the time to the first delta with the time to the whole response. If they are equal, something between the API and the provider is buffering and streaming gains nothing.
- **Event shapes and schema order**, as listed under "What must be verified live" below, including that both providers write the properties in the streaming schema's order (gate fields before `draft_answer`). Check one streamed answer's raw output in a debugger, not in logs (answer text must not be logged).
- **Real first-sentence timings on the dashboard.** Enable the switch for one Dev customer, ask ten or more new questions in typed chat (with the widget's early answer) and ten or more in voice, then compare **First checked sentence** with **Answer ready** on the responsiveness table for the same period. Report the medians honestly; do not infer an improvement from a handful of turns.
- **No repeats and clean replacement in voice.** Ask a question with a three-sentence answer; each sentence must be heard once. Ask one whose answer changes after the first sentence (for example a price question where the approved wording replaces the draft) and confirm the early audio stops and the final reply is spoken.
- **Typed chat replacement.** The first sentence appears early, then the full reply replaces it without a duplicate bubble.
- **Verifier load.** Usage records for the extra verifier calls appear and the per-turn token figures are as expected.

## Risks

Risks as they stand with the wiring:

- **Spoken words cannot be unsaid.** A sentence released to voice passed the same checks as a full answer, but if the final answer is different, the visitor has already heard the early sentence before the replacement. Each such sentence was itself verified as directly supported, so it is never an unchecked claim.
- **Price exclusions are checked leniently.** `checkPriceClaims` treats an exclusion or eligibility condition as stated when any of its longer words appears in the answer. This is the existing full-answer behaviour, applied unchanged to each sentence; tightening it would change answers with the switch off, so it is left for a separate change.
- **Typed chat keeps only the first sentence if collection fails.** If the widget cannot collect the full reply (for example a newer message replaced it), the checked first sentence stays on screen, as with speed step 1.
- **Model ordering is assumed.** If a model writes `draft_answer` before the gate fields, nothing is released and the turn behaves as if the switch were off, apart from the reordered schema.

Original groundwork notes:

- **Weaker check than today for released units.** Today the whole answer also passes an LLM verifier (`verify` in `renderApprovedReply`) that confirms every claim is directly supported, including applicability and exclusions. The per-unit checks above are deterministic and cannot judge support on their own. Either accept deterministic checks for early units (figures, prices and scope are still enforced), or verify the first unit with a short `verify` call, which costs latency and tokens per turn. This is a product decision; until it is made, the safe default is to release only units that pass both the deterministic checks and a fast verifier.
- **Released words can be superseded.** The full path may reject the draft and pick `brief_answer` or a recovered answer. Text already shown can be replaced, but speech already played cannot be unsaid. Mitigations: release to text first and hold voice for one unit, or stream `brief_answer` instead of `draft_answer` when voice is active.
- **Fallback after early text.** If the stream breaks after units were released, `generateEvidence` produces a different answer. `onFallback` reports `emitted: true`; the integrator must treat the fallback answer as a replacement, as above.
- **Billing on fallback.** A stream that completed but returned invalid JSON records its usage, and the fallback records its own. Both calls were billed, so both rows are honest.
- **Held prices delay first words.** An answer that opens with a price waits for the next sentence. This is deliberate.
- **Conservative boundaries.** A full stop after a single letter or before a lower-case word is never treated as a boundary, so some sentences release later than they could.

## What must be verified live

None of this has run against a real provider. On Dev, before enabling for any tenant:

- OpenAI Responses streaming event names and shapes: `response.output_text.delta` with `delta`, and `response.completed`, `response.incomplete` and `response.failed` carrying `response.status`, `response.usage` and `response.output`.
- Anthropic Messages streaming with `output_config` JSON schema: `message_start` usage, `content_block_delta` with `text_delta`, `message_delta` with `stop_reason` and `usage.output_tokens`, then `message_stop`. Confirm structured output is supported when `stream: true`.
- That recorded token counts match the provider dashboards for streamed calls.
- Proxy buffering on the Dev host: IIS ARR or any reverse proxy in front of the Node API must not buffer the API's own streamed responses once the widget path streams (response buffering off, compression off for `text/event-stream`, `X-Accel-Buffering: no` where relevant). Outbound buffering by a corporate proxy between the API and the provider would also hide the gain; measure time to first delta from the API host.
- Time to first released unit against the current first-answer lag, on text and voice, using the responsiveness dashboard.
- Cancellation: a visitor interrupting mid-stream must stop the provider stream (check the provider closes the connection) and must not start a fallback call.
