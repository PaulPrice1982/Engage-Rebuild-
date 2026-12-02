# Streaming answers (speed plan step 2)

Status: groundwork only. The modules below are built and tested with synthetic streams. Nothing in `chatWithAgent`, the voice path or the widget calls them yet. No visitor sees any change until an integrating change wires them in, so no Ask Detent help article changes are needed for this groundwork.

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

`tests/server/answer-streaming.test.ts` uses synthetic data and a fake `fetch` that serves scripted event streams in small byte chunks (so `£` is split mid-character). It covers field extraction across every two-way split and single-character chunks, escapes and unicode, nested keys, event framing, UK sentence boundaries, price and condition grouping, a failing sentence halting release, a throwing checker, diverging text, ordering with asynchronous checks, abort, deadline expiry, fallback for each failure type, providers without streaming, and usage recorded once for both providers.

## How to wire it (for the integrating session)

1. In `chatWithAgent`, for a new answer (not a cached or warm answer, not a rehearsal), call `streamEvidence` instead of `generateEvidence` for the main answer request only. Keep `generateTurn` for the verifier, extraction and small-talk calls. Keep the memo key behaviour: a memo hit has no stream and simply skips early release.
2. Build one `createSentenceRelease` per turn, with `signal` set to the turn's cancel signal:
   - `onField('draft_answer', text, done)` goes to `release.update(text)`, and to `release.finish(text)` when `done`.
   - `onFallback` calls `release.halt('fallback')`.
   - `onRelease(unit)` sends the unit to text (append to the visible reply) and to voice (feed the same unit to the speech queue that `speechSegments` feeds today, so `onAnswerReady` gets an early first unit).
3. The checker must be the existing checks, applied to one unit against the evidence already retrieved for this turn:
   - the `safeDraft` rules in `response-quality.ts` (every figure must appear in the approved passages, no copied passage, no question marks, links or markup, length limits). These are private today; export a `unitPassesDraftRules(unit, passages)` helper rather than copying them;
   - `checkPriceClaims(unit, facts)` from `commercial-facts.ts` with the turn's price facts;
   - the approved-scope and negative-prompt rules already applied to full answers;
   - a gate that returns `false` until `domain` is `related` (watch `domain` with `fields: ['domain', 'draft_answer']`).
4. When the stream resolves, run the full existing path exactly as today (`renderApprovedReply` and the rest) on the complete object. Then:
   - if the final approved answer is the draft and `remainderAfter(release.releasedText(), answer)` is a string, send only that remainder;
   - if it returns `null` (the renderer chose `brief_answer`, a recovered answer or nothing), send the final answer as a correction that replaces the visible early text, and stop speech that has not yet played. This must be designed carefully; see the risks.
5. Record `stats()` in the turn trace next to the existing first-answer timings, so the responsiveness dashboard can compare `first_release_ms` with the full-answer time.

Recommended prompt change for the integrator to consider: in the `SCHEMA` object in `chatWithAgent`, `draft_answer` comes after `domain` and the two excerpt ids, but before `supported`, `request_understood` and `evidence`. Moving `supported` and `request_understood` before `draft_answer` lets the checker gate on them; moving `draft_answer` earlier still would cut first-word time. This is a model output schema change, not a database change, and it needs its own answer-quality check.

## Risks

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
