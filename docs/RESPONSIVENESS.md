# Responsiveness, lag and staff controls (2026.12.02)

## Why there was a lag

Measured on the live demo on 02/12/2026, the same question took **6.2 s** for a complete reply the first time it was asked and **1.3 s** the second time, when it was answered from a kept answer. Approved knowledge was present and used both times (the answer was grounded and cited its source), so the lag was not caused by missing knowledge. It was the time needed to work out a new answer: one model call to write it, plus checks and database reads.

## What changed

- **Likely questions are answered in advance.** After knowledge is approved, withdrawn, archived, restored or deleted, or the enquiry setup or Conversation Web is published, the kept answers are cleared (as before) and Engage then works through up to 25 likely questions per channel in the background (`server/shared/answer-warm.ts`). The questions come only from what the business entered: example phrases on published Conversation Web steps, question lines in approved knowledge, then a short general list. Visitor messages are never used. Each warm-up runs the real chat handler in warm-up mode: every grounding, price and Conversation Web check runs, nothing is written except the kept answer, and an answer is kept only when a live turn would keep it, against unchanged evidence. `ANSWER_WARM=off` turns it off; `ANSWER_WARM_LIMIT` sets the number (0 to 60).
- **The knowledge search starts alongside the kept-answer check** instead of after it.
- Staff can trigger a refresh, or clear kept answers, per customer.

Kept answers match the same question after normalising case, punctuation and spacing. A differently worded question is still worked out afresh, so the cold path remains for unusual questions.

## Responsiveness table

`server/shared/responsiveness.ts`, returned by `getAgentTelemetry` as `responsiveness` and shown on the customer dashboard and the Command Centre overview.

| Area | Source |
|---|---|
| Typed chat: reply on screen | `Message.turn_trace.timings.client_displayed_ms`, reported by the widget (`recordDisplayTiming`) |
| Typed chat: answer ready / full reply | `turn_trace.timings.answer_ready_ms` / `total_ms`, channel text |
| Voice: first useful words / first holding reply | `AgentUsage.voice_timing.useful_samples` / `holding_samples` (new: individual timings, last 200 per session) |
| Voice: answer ready | `turn_trace.timings.answer_ready_ms`, channel voice |
| Voice: stops when interrupted | `AgentUsage.barge_in_detection_ms` |
| First checked sentence | `first_sentence_ms`, recorded only when a streamed answer released its first checked sentence (speed step 2, docs/STREAMING_ANSWERS.md) |
| Repeat questions (kept answers) | `answer_ready_ms` where `delivery` is `answer_cache` |
| Stages | `knowledge_fetch_ms`, `answer_generation_ms`, `answer_verification_ms`, generated answers only |

Test conversations are excluded. The median needs 5 samples and the 95th percentile 20. Messages are removed with conversations under retention (30 days at most), so a 90-day view only covers what is still retained.

## ChatGPT comparison

ChatGPT cannot be timed from inside Engage. Detent staff enter reference times (Command Centre, Overview, Responsiveness, "Detent only: ChatGPT reference times"), with the date and method: a stopwatch test of ChatGPT, or `scripts/measure-openai-baseline.mjs`, which times an OpenAI model answering similar questions with no knowledge lookup. Stored as one `PilotSettings` row (`speed_reference`), so no schema change. The speed index is reference ÷ Engage median × 100, capped at 200.

## Staff controls

`manageStaffControls` (admin only) and `src/components/admin/StaffControlsPanel.jsx` (customer, Settings, AI & voice) set the fields that previously had no screen: `capabilities` (conversation_web_v1, native_voice_v1, native_claims_v1, small_talk_v1), `realtime_voice_name`, `native_claims_verify`, `daily_message_limit`, `live_voice_session_limit`, `price_max_age_days`, `credit_tokens`, `voice_tuning` (per device class) and `conversation_web_separation`. Every value is validated and clamped to the same limits the server applies. `PlatformControlsPanel` on the Overview shows environment features, provider readiness, speed switches and the request queue.

## Fixes in the same release

- Saving Usage & data no longer switches `retention_enabled` back on.
- A failed readiness check is no longer remembered for the session (it hid the Conversation Web until a reload); the screen now says why the Conversation Web is not shown.
- A failed knowledge load now shows an error and Try again, instead of the empty "Start with what your customers ask most" page.
- The Guardrails link follows what the server reports, not the build label.
- Small talk shows a note when it is not switched on; imported transcripts can be deleted; customers see their upgrade and credit requests; Conversation quality is shown on the dashboard.

## v0.9: under two seconds

- **Instant replies for common questions.** Every example phrase in the customer's adopted conversations (uploaded
  example conversations, call transcripts or instant-reply sheets), FAQ lines in approved knowledge and the core list are
  answered in advance, up to `ANSWER_WARM_LIMIT` per channel (default 120, at most 300), four at a time. Pre-answered
  replies always get the full AI check, because they are prepared in the background. A visitor's differently worded
  question is matched to the pre-answered question that means the same (`server/shared/instant-match.ts`; strict: a
  figure, an @, a negation or an extra topic means no match). Switch off with `INSTANT_MATCH=off`.
- **Risk-based checking for new questions** (`server/shared/risk-check.ts`). Anything with a price, amount, figure,
  date or time, promise, offer, eligibility, condition or negation, and any "how much / how long" question, gets the full
  AI check (about 1.8 s). A plain answer of up to three sentences whose words closely match the selected approved
  evidence is checked locally instead. Switch off with `RISK_BASED_CHECKS=off`.
- **Holding line.** Typed chat shows "Let me just check that for you…" when a reply takes longer than half a second.
  Voice says "Let me just check that for you." after 0.8 s (`progress_delay_ms`).
- **Cost.** Each pre-answer is one answer call and one check call. 120 questions on text and voice is about 480 calls
  per publication; at gpt-4.1-mini rates this is a few pence. Lower `ANSWER_WARM_LIMIT` if the OpenAI usage tier is low.
- **Streaming: off by default from v0.12** (it was on in v0.9 to v0.11). See docs/STREAMING_ANSWERS.md for the two live
  defects it caused. `STREAM_ANSWERS=on` turns it on.
- **Instant replies and Detent Memory refresh on every host** (server/runtime/memory-and-warm.ts): a minute after the
  API starts, and daily, each active workspace's memory is relearned and its likely questions pre-answered, so a fresh
  deployment has instant replies without waiting for a publish. `MEMORY_AND_WARM=off` turns it off.
- **Replies to the assistant's own questions** skip the knowledge search and use the next question's approved wording,
  with no second AI call.
- **Detent Memory** (server/shared/detent-memory.ts): questions visitors ask in several conversations are added to the
  pre-answered list automatically (daily, or Refresh now on the dashboard), so instant replies grow with use; follow-up
  questions are re-ranked by how often visitors answer them and reach a request (after 20 asks, at most 15 priority
  points; required questions and the appointment offer are never changed).
- **Targets, to be confirmed on Dev with the dashboard.** Common and learned questions: under 1 s. New plain questions:
  first sentence about 1 to 1.5 s. New questions with a price, date, promise or condition: first checked sentence about
  2 to 2.5 s. Replies to the assistant's questions: about 1 to 1.5 s. These are estimates from the stage timings on the
  live dashboard; they have not been measured on Dev yet.

## RC2.1: stopping a spoken form question sooner (item 2)

On a Live voice call the assistant could start to speak a question the on-screen form asks before the correction
("You can add those details in the form on your screen.") landed, because the check ran only on the finished reply.

**Options looked at.**

- **Hold the first audio until the reply is checked, only while a form is open.** Not possible on the server: Live's
  audio goes from OpenAI straight to the visitor's browser over WebRTC; the server sees only the words. Holding it in
  the browser would either drop live audio or need a delay buffer, which adds that delay to every reply while a form is
  open (the time until the first sentence is finished and checked). Not shipped.
- **Ask Live for text first, then speak it.** Adds a full extra step to every reply. Not shipped.
- **Check the words as they stream, only while a form is open (shipped).** The server already receives Live's spoken
  transcript as it is generated, ahead of the audio. With a form open, each piece is checked
  (`formQuestionSoFar`, server/shared/live-form.ts, the same form logic as the end-of-reply check). A finished sentence
  that asks for a form field, or an unfinished one that already asks for a name, email or phone, stops the reply
  there (cancel, clear the audio still queued, say the correction once). The saved reply is the words before the
  question plus the correction. Nothing waits on the check, so no reply starts later.

**Measured (this container: Node 24.23, 4 vCPU Xeon 2.1 GHz; `formQuestionSoFar` over 6-character transcript pieces,
2,000 runs after warm-up).**

| Reply | Form open | Cost per piece | Cut at |
| --- | --- | --- | --- |
| Answer, then "What is the best email address for you?" (214 characters) | none | 0.09 µs | not checked |
| same | appointment form | 5.0 µs | 16 characters before the end ("...best email" heard at most) |
| same | callback form | 4.5 µs | 16 characters before the end |
| Answer that points to the form (187 characters) | appointment form | 5.2 µs | not cut |
| "Lovely. When is the big day?" | appointment form | 4.8 µs | at the end of the question's words |

The check costs about 5 µs per piece with a form open and under 0.1 µs without one, on the side connection, and never
delays audio. A finished field question ("When is the big day?") is caught when its words are complete, a contact
question while it is still being said. How much of the question the visitor hears depends on how far the words run
ahead of the audio on a real call, which these tests cannot reproduce; step 6 of docs/VOICE-MANUAL-TEST.md measures it.
The saved transcript was already clean and still is.

## RC2.1 speed: Live voice replies (08/12/2026)

Targets (product owner, 08/12/2026, p95, from the end of the visitor's speech to the first audio of the answer):
instant replies under 1 s, replies that need checking under 2 s. Quality and every check stay as they were.

### The server's part of a Live voice turn

Live's audio goes from OpenAI straight to the visitor's browser over WebRTC. The server holds a side connection
(server/runtime/live-voice.ts, server/runtime/live-brain-voice.ts) and is on the audio path only when Live asks it
for a lookup.

- **Instant replies** (approved Instant replies and the core knowledge pack, both in Live's instructions from the start
  of the call): Live answers on its own. No server round trip, no database read, nothing awaited. Server share: 0 ms.
  The whole budget is OpenAI: the end-of-speech silence (650 ms on loudspeakers, `liveTurnDetection`), the model's
  first audio and the network.
- **Replies to the assistant's own questions**: the same unless Live calls a tool.
- **Checked replies** (Live calls `search_knowledge`, `conversation_guidance`, `record_details` or `booking_options`).
  Before this change, on `response.done` the server did these in turn:
  1. waited for the visitor's transcript from OpenAI, at most 2 s (review F13: the guards must see the words before
     any lookup reaches Live, so a guarded turn gives Live nothing);
  2. waited for the visitor's words to be saved (`Message.create`);
  3. ran each lookup one after another (a knowledge search reads the knowledge revision, and on the first lookup of a
     call also loads every approved source and chunk and builds the index);
  4. sent the results and `response.create`; Live then writes and speaks the answer.
  Saving the reply, the claim and form checks after it, the usage count and the form watch run after the answer has
  started and are not on the audio path. The holding line in Live voice is said by Live itself in the same response as
  the lookup; "Let me just check that for you." after 0.8 s belongs to the older path (LIVE_ENGINE=off).

### What changed (LIVE_VOICE_PREFETCH, on unless off)

- **The knowledge search starts as soon as Live asks for it** (`response.function_call_arguments.done`, and again on
  `response.done`, shared through `createLookupMemo`: per call, so per workspace, cleared at the end of every turn
  and after 10 s at most, so a knowledge change reaches the next turn as before), in parallel with the transcript wait
  and the save. Only `search_knowledge` starts early: it is read-only. Its result is still given to Live only after the
  transcript has arrived and the guards have passed, through the same lookup as before, which reuses the search
  already found. A guarded turn still gives Live nothing.
- **A search-only response no longer waits for the visitor's words to be saved.** The search does not use the saved
  message. Details, guidance and booking lookups still wait for it, as before.
- **The knowledge index is loaded while the call opens**, so the first lookup of a call does not load it.
- **Measurement**: `turn_trace.timings.server_lookup_ms` on each spoken reply that needed a lookup records the server's
  time from Live's lookup request to letting Live answer, so the Dev dashboard can show the server's share directly.

Nothing Live is told or says changed. `LIVE_VOICE_PREFETCH=off` returns exactly to the earlier order.

### Measured (synthetic; `node --import tsx scripts/measure-live-voice.ts --runs 200`)

The real brain against a simulated side connection, Node 24.23, 4 vCPU. Each turn draws its delays from stated ranges:
Live's lookup request 250 to 500 ms after the end of speech, holding line 300 to 700 ms, visitor transcript 300 to
1,100 ms, saving the visitor's words 25 to 90 ms, revision read 8 to 30 ms, search 2 to 8 ms, cold index 250 to
600 ms. The OpenAI ranges are assumptions until Dev is measured. "Server's own" is the time from the later of the
lookup request and the transcript (both from OpenAI) to `response.create`; "after response.done" also includes the wait
for the transcript.

| Turn (p95, ms) | Server's own, before | Server's own, after | After response.done, before | After response.done, after | End of speech to Live may answer, before | after |
| --- | --- | --- | --- | --- | --- | --- |
| Warm index, no holding line | 109 | 0 | 759 | 606 | 1,126 | 1,058 |
| Warm index, holding line first | 98 | 0 | 298 | 226 | 1,157 | 1,106 |
| First lookup of the call (cold index) | 668 | 105 | 1,244 | 675 | 1,631 | 1,073 |

(Medians: server's own time 77 ms to 0 ms warm, 520 ms to 0 ms cold.)

### What remains for OpenAI

- **Instant replies (under 1 s)**: server 0 ms; all of the 1 s is OpenAI's end-of-speech detection (650 ms silence on
  loudspeakers, semantic detection on headsets), first audio and the network.
- **Checked replies (under 2 s)**: the server's own share is now about 0 to 105 ms p95. The rest is OpenAI: the lookup
  request (about 0.25 to 0.5 s), the visitor's transcript where it arrives later than that, and the answer's first audio
  after `response.create` (a second model response, assumed here to be 0.5 to 0.9 s), plus the network. On these assumptions a
  checked reply's first audio is about 1.6 to 2.0 s p95, so the target is reachable but has no slack. The transcript
  wait (gpt-4o-mini-transcribe) is now the largest single wait the server holds, and it is there for the guards.
- None of this is measured with the real key. Step 6 of docs/VOICE-MANUAL-TEST.md and the Latency budgets table
  (`voice_grounded`, now with `server_lookup_ms` on each reply) confirm it on Dev.

### Not shipped, and why

- **Giving Live the lookup result before the transcript arrives.** It would let Live speak before the guards have seen
  the visitor's words. Never.
- **Starting `conversation_guidance` early.** It applies the turn plan to the conversation's state (step memory, route
  changes), so it is not read-only. Running it twice or before the guard would change behaviour.
- **Putting pre-answered (warmed) answers into Live's voice instructions**, so more questions are answered without a
  lookup. It changes what the model is told; a decision for Paul (below).
- **The older voice path (converseWithAgent, LIVE_ENGINE=off)**: not the default, not changed.

### Decisions for Paul

1. **Warmed answers in voice.** Live voice gets only confirmed Instant replies and the core pack. Adding the top
   pre-answered questions (already checked) to its instructions would answer more questions in under 1 s with no
   lookup, at the cost of a longer prompt (about 30 to 60 tokens each) and a change to what the model is told. Needs a
   quality run before it ships.
2. **End-of-speech silence on loudspeakers (650 ms).** It is spent before the clock starts for the server but the
   visitor feels it. 500 ms would save 150 ms on every turn, with more risk of cutting in on a pause. Needs a test on
   the iPad and laptop speakers.
3. **Transcript wait.** The guards wait for OpenAI's transcript of the visitor (at most 2 s). A faster transcription
   setting would shorten checked replies; it is an OpenAI choice to test on Dev, not a code change here.

## RC2.1 speed: measuring against 1 s and 2 s

**Targets (product owner, 08/12/2026, clarified the same day), typed and voice, judged on p95.** The first response
counts. Instant replies: the answer itself starts within 1 s. A reply to the assistant's own question: a first response
within 1 s. Anything that needs a lookup or check (new questions, anything with a price, date, promise or condition):
within 2 s the visitor sees or hears the start of the answer or a holding line; the full answer may then take 5 to 7.5 s.
Typed is timed from pressing send to text on screen; voice from the end of the visitor's speech (the turn-detection
silence included) to audio.

**Benchmark (no OpenAI key needed).** `node --import tsx scripts/latency-bench.ts [--samples 20] [--profile file.json]`
runs the real API on a temporary SQLite copy with invented businesses and replays every OpenAI call from a timing
profile. For each path and reply type it reports, at p50 and p95: the first response (holding line or answer), the
first useful answer, the full answer (typed), how often a holding line was needed, the turns with nothing seen or heard
by 2 s, the server's p95 and Live model rounds per turn. Paths:

- `typed_browser`: the widget, served by Vite from src, in Chromium. A timer in the page runs from the Enter key to the
  animation frame in which assistant text (the widget's own holding line, Live's holding line or the answer) is drawn.
- `typed_browser_buffered`: the same behind a simulated buffering proxy (such as IIS ARR with response buffering): each
  response is read to its end before the page sees any of it, and an early reply is also held until the turn ends. In
  `typed_browser` responses are not intercepted, so a streamed or pushed reply reaches the page as it is sent.
- `typed`: the widget's requests without a browser, for comparison.
- `converse`: spoken turns through converseWithAgent (the earlier engine; its spoken holding line is modelled).
- `live_voice`: Live voice, the real voice brain and tools with the model's events replayed, including the server's
  time from Live's tool call to its `response.create`.

Reply types: instant, reply to the assistant's question, plain new question, checked question, and a slow first Live
round (over 2 s). The default profile is the doc estimates (Live 450 ms to first token, AI check about 1.8 s, voice
turn detection 650 ms of silence, Live's first audio 500 ms, slow first round 2.6 s); `--print-profile` writes it out,
and `--profile` takes a JSON file with any part replaced, for example real Dev timings. Engage's own time is real;
provider time is assumed.

**Release gate.** The last test in tests/server/responsiveness.test.ts runs `typed_browser`, `typed_browser_buffered`,
`converse` and `live_voice` with 20 samples per reply type (19 rows). It always checks the measurement is sound, the Live rounds
per reply type, and that no typed turn has nothing on screen by 2 s. The 1 s and 2 s thresholds are reported, not
enforced, while Live voice misses them: `LATENCY_GATE=enforce pnpm test` enforces them on every path, and a list such
as `LATENCY_GATE=typed_browser,typed_browser_buffered` on the paths listed. Changing `GATE_DEFAULT` to `'enforce'` in
that test makes it permanent.

**Procedure on Dev (Tony).** Use a test business with approved knowledge (including a price), published instant
replies and an assistant that asks a follow-up question. Use a normal widget session on the customer's page, not Try
assistant: test conversations are left out of the dashboard.

1. Typed: in the widget, ask about 20 of each: an instant reply question word for word; an answer to the assistant's
   own question ("Mostly as a home office."); a plain new question with no figures; a question about a price, date,
   time or condition. Use a new conversation for every plain and checked question, so the first question of a visit is
   included.
2. Voice: the same 20 of each, spoken, on Live voice (the default), at a normal pace with a short pause after each
   answer. Use the device class the customer will use (loudspeaker or headset), because turn detection differs.
3. Read the times. First response, typed: the dashboard does not record when the first text (a holding line) appears,
   so record the screen (60 frames a second) and count frames from the message appearing in the conversation to the
   first assistant text, holding line or answer. First useful answer, typed: `client_displayed_ms` in the turn trace
   ("Typed chat: reply on screen"). Voice: `voice_timing.holding_samples` (a holding line said with the lookup) and
   `voice_timing.useful_samples` (the answer), per turn, in the voice usage record. These start at OpenAI's
   end-of-speech event, which comes after the turn-detection silence (650 ms on a loudspeaker), so add that silence:
   the visitor's wait starts when they stop talking. Sort each set of 20: the 19th is the p95.
4. Judge on the first response. PASS when, at p95: the answer to an instant reply question starts within 1.00 s; the
   first response to an answer to the assistant's question is within 1.00 s; and the first response (holding line or
   answer) to a plain, checked or slow question is within 2.00 s. Note any turn with nothing seen or heard by 2 s, and
   the first useful answer and full answer for information. Record the date, device, browser and network.
5. Put the Dev stage timings into a profile (`live_text.ttft_ms`, `live_voice.ttfa_ms`, `responses.check`, ...), run the
   benchmark with `--profile`, and check it agrees with what was measured within about 10%. If it does, the benchmark
   can be trusted to judge the speed changes before they reach Dev.

## RC2.1 speed

### Reply on screen sooner: the rest of a typed turn is pushed (review F15, 08/12/2026)

**Problem.** A typed turn sends the checked answer early (`partial:true`), and the widget then resent the same `turnId` until the full reply was recorded (`collectTurn`: every 250 ms five times, then every 600 ms, then every 1.5 s). The full reply reached the screen only at the next resend after it was ready, and every resend cost a shared per-address `RateCounter` UPDATE (`server/app.ts`, the `/api` limit) plus a `Conversation` read and the turn checks (`server/functions/chatWithAgent/entry.ts`, the `conversationId` branch). For a checked question the early reply is Live's holding line, so the checked answer itself waited for a resend.

**Change.** The widget now also sends `push:true`. The rest of a turn always finishes in the process that sent the early answer (it is the same request; `server/shared/early-answer.ts`, `withEarlyAnswer`), so that process sends it down the same HTTP response the moment it is ready. The reply is two JSON lines (`application/x-ndjson`): the early answer, then `{final:true,status,body}` where `body` is exactly what the resend would have collected (including a `409` "replaced by a newer message"). `server/app.ts` writes each line as it is produced (`sendPushed`) instead of gathering the reply first.

- **Works across 4 serving processes.** No later request has to reach the process that holds the turn, so nothing depends on IIS ARR routing, cookies or shared state.
- **Falls back to today's polling.** If the second line never arrives (a proxy cut the response, a turn failed, or it took longer than 30 seconds, `PUSH_LIMIT_MS`), the widget resends the turn exactly as before (`collectTurn`, unchanged). An older server, or a server with pushing off, replies with the single early-answer JSON and the widget polls as before.
- **Off by default; deploy switches it on only once proved (audit H-RC21-2).** Behind a proxy that buffers whole responses (IIS ARR's default response buffer) both lines would arrive only when the turn ends, holding the early answer back: a regression. So the server pushes only when `ENGAGE_TURN_PUSH=on`. `scripts/Enable-PushedReplies.ps1`, run by `deploy/Install-Application-Backends.ps1` and `deploy/Update-Application-Backends.ps1` for Engage, sets ARR's server-level `responseBufferLimit` to 0, reads it back, then proves through this server's IIS site that the two lines of `/api/health/push-probe` arrive at least 600 ms apart (`scripts/check-push-iis.mjs`). Only then does it write `ENGAGE_TURN_PUSH=on` into the API `.env` (and restart the API once if the value changed); otherwise it writes `off`. Every update repeats the check, so a later IIS change that turns buffering back on switches pushing off again. `docs/GO-LIVE.md` section 8 has the same check from outside the server (`curl.exe -sN .../api/health/push-probe`).
- **Visitor side: a buffering proxy between the visitor and us.** Some corporate web proxies and antivirus "web shields" also hold a response until it ends. For those visitors the early answer would arrive with the full reply instead of first. What they still see: the widget's own rotating holding line ("Let me just check that for you…" and the other 49), which the browser draws after 0.5 s while nothing has arrived. It needs nothing from the server (`WidgetChat.jsx`, `slowReply`; a customer-ui check holds the reply back and confirms it appears). They then get the early answer and full reply together, at about the time the resend loop would have shown the full reply. Not solved here: detecting such a proxy in the browser and falling back to the resend loop for that visitor (it would need a second request or a per-visitor probe). Decision for Paul below.
- **Unchanged:** the client's holding line ("Let me just check that for you…" while the visitor waits), the early checked answer and streamed first checked sentence (still the first line), every check on the answer (the pushed reply is the recorded, checked reply; nothing unchecked is sent), and the rate limit: the one request a turn now makes is still counted per address in the shared counter, the same as before. A turn simply stops costing three or more extra counted requests.
- `chatWithAgent/entry.ts` is not touched.

### Measured (before and after, same settings)

`node scripts/load/scale-run.mjs --customers 25 --conversations 2 --turns 3 --instances 4 --widget-poll 0`, adding `--push` for "after". 150 typed turns each, 4 serving processes, local SQLite and the simulated model (about 1.1 s for a checked answer), so these are not SQL Server or provider times. **Screen gap** is the browser having the full reply minus the server having it (qualify's `full_ms` minus the reply's own `turn_trace.timings.answer_ready_ms`, both from the start of the request). It is the poll delay `client_displayed_ms - answer_ready_ms` was carrying, without the widget's drawing time. Statements are database statements counted by `/api/metrics` for the `chatWithAgent` route, all processes, divided by turns served.

| Run | Screen gap p50 / p95 | Checked reply on screen p50 / p95 | Instant reply, full, p50 / p95 | Requests per turn | Statements per turn |
|---|---|---|---|---|---|
| Before, resend every 150 ms (harness default) | 140 ms / 165 ms | 1,198 ms / 1,363 ms | 161 ms / 175 ms | 4.13 | 35.5 |
| Before, resend every 600 ms (the widget's interval after its first five resends) | 607 ms / 616 ms | 1,600 ms / 1,773 ms | 615 ms / 640 ms | 2.32 | 31.5 |
| **After, pushed** | **5 ms / 11 ms** | **1,089 ms / 1,263 ms** | **9 ms / 48 ms** | **1.00** | **28.7** |

All 150 turns were pushed in the "after" run (0 resends, 0 errors, 0 deadline misses in any run). Pushing removes 6.8 statements a turn against the 150 ms harness (19%) and 2.8 against the 600 ms widget schedule, and the per-address `RateCounter` UPDATE falls from 4.13 to 1 a turn. The widget's real schedule resends at 250 ms for the first 1.25 s and then 600 ms, so for a checked answer ready at about 1.1 to 1.5 s the visitor was waiting up to 600 ms more than they now do.

The shared latency harness (`claude/v07-rc21-lat-bench`) was not pushed when this was measured; rerun these with it once it is. `scripts/load/qualify.mjs --push` and `scale-run.mjs --push --poll MS` reproduce the table.

### Measured with the shared latency harness (lat-bench, 08/12/2026)

The product owner's target is the FIRST visible response (the answer starting, or a holding line): instant replies under 1 s, replies that need checking under 2 s, p95. The full reply may take 5 to 7.5 s. `scripts/latency-bench.ts` (branch `claude/v07-rc21-lat-bench`, c3d3ea0) runs the real API in process with every OpenAI and Live call replayed from its default timing profile, typed path only, 40 samples per reply type. For this measurement its typed path was extended (a patch handed to the harness owner, not committed here) to read the pushed reply (`BENCH_PUSH=1`, `ENGAGE_TURN_PUSH=on`) and to record three moments from send: **first visible text** (the earlier of the widget's own holding line at 500 ms and the first line from the server), **first useful answer** (the first non-holding answer) and **full reply**. Before is the same code with pushing off, which is exactly the previous resend loop. Seeds 2 and 3 at concurrency 1, mean of the two runs (milliseconds):

| Reply type | First visible p50 / p95 | First useful, before | First useful, after | Full reply, before | Full reply, after |
|---|---|---|---|---|---|
| Instant (pre-answered) | 116 / 148, after 117 / 152 | 116 / 148 | 117 / 152 | 116 / 148 | 117 / 153 |
| Reply to the assistant's question | 531 / 544, after 530 / 539 | 1,265 / 1,661 | 1,268 / 1,654 | 1,265 / 1,661 | 1,268 / 1,654 |
| Plain new question | 532 / 542, after 531 / 542 | 2,517 / 2,986 | **2,308 / 2,895** | 2,517 / 2,986 | **2,308 / 2,895** |
| Checked question (price, date, condition) | 532 / 541, after 530 / 542 | 2,442 / 2,896 | **2,372 / 2,770** | 2,442 / 2,896 | **2,372 / 2,768** |

At concurrency 4 (seed 1) the checked question went from 2,556 / 3,130 to 2,260 / 2,781 and the plain question from 2,383 / 3,103 to 2,393 / 2,699. Replies to the assistant's own question moved from 1,206 / 1,491 to 1,288 / 1,652, inside this harness's run-to-run spread for that row: seeds 2 and 3 show no change for it.

What this says:
- **First visible text is unchanged and already inside the target** (about 0.53 s p95 for every reply that is not instant). It is the widget's own rotating holding line, which pushing does not touch.
- **Pushing helps only turns that were collected by resending**: plain and checked questions, whose answer follows Live's holding line. It saves the wait for the next resend (up to 250 ms during the first 1.25 s, then up to 600 ms): 70 to 210 ms at p50 and 90 to 400 ms at p95 here. Instant replies and replies to the assistant's own question are answered in the first response, so they do not change.
- **The bigger cost in the full reply is the provider** (Live rounds), not Engage or the widget. Pushing removes the last delay on Engage's side between ready and on screen.
- These are harness figures with an assumed provider profile, not Chromium and not real keys. Real-key and Dev figures remain a human gate.

### IIS (production)

The pushed reply needs IIS to pass the two lines on as they arrive. Pushing is off until the deploy scripts have proved that (above), so an IIS that buffers never holds an early answer back.

- **ARR response buffering:** IIS Manager, server node, Application Request Routing Cache, Server Proxy Settings, **Response buffer threshold (KB) = 0** (`system.webServer/proxy` `responseBufferLimit="0"`, server level). `deploy/Update-Application-Backends.ps1` now sets and checks this itself on Dev and production (through `scripts/Enable-PushedReplies.ps1`). Tony: nothing to do by hand; read the line `Pushed chat replies: on` at the end of the update, and if it says `off`, run the GO-LIVE section 8 check and tell engineering. To set it by hand: `Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'responseBufferLimit' -Value 0`.
- **Dynamic compression:** leave `application/x-ndjson` out of `dynamicTypes` (it is not in the IIS default list). If dynamic compression has been set to `*/*`, add `application/x-ndjson` with `enabled="false"`.
- **Timeout:** the existing ARR proxy timeout (3 minutes, `deploy/Install-IIS.ps1`) is far above the 30 second push limit. No change.
- **Check:** in a browser's network tab on the widget, a typed question's `chatWithAgent` reply has `Content-Type: application/x-ndjson` and `X-Engage-Push: 1`, and the early answer is drawn before the reply has finished. Rollback without a release: `ENGAGE_TURN_PUSH=off` on the API services.

## RC2.1 speed

### More replies instant, without changing what they say (branch claude/v07-rc21-lat-instant, 08/12/2026)

**Where this runs (premise corrected the same day).** Production typed chat runs on the Live engine
(`chatWithAgent/entry.ts` hands every typed turn to `liveChatTurn` whenever an OpenAI key is set). Two instant paths
exist, and only one runs before Live:

- **The business's confirmed instant replies** (Instant replies page, imports, accepted suggestions; `answer-first.ts`
  `matchInstantReply`). Served before the Live handoff on typed chat, so a hit skips Live entirely. It uses the same
  matcher, so every matcher change below applies here, and this is where wrong matches reached visitors. On voice, Live
  is given these replies and still answers; the matcher only labels the turn instant or verified.
- **Pre-answered kept answers** (the warm-up's automatic answers, `answer-cache.ts`). Read only by the older engine,
  which runs when Live is off (no key, `LIVE_ENGINE=off`) and for warm-ups. On production typed chat and voice these are
  **not served**; the warm-up still runs and spends its calls (see decisions below).

**What a visitor gets.** A question is answered instantly when its wording, or a wording that means exactly the same,
was pre-answered (the warm-up gives every pre-answered question the full AI check before it is kept). Nothing about
the answer, the model's input or the checks has changed: only which pre-answered question a visitor's wording is matched
to, and how fast that lookup runs.

**Changes.**

- **Stricter match** (`server/shared/instant-match.ts`). The visitor's question and the pre-answered one must now have
  identical meaning words (was: a Dice score of at least 0.8, which let one extra word through). Measured before the
  change, 8 of 131 synthetic questions took a wrong answer, for example "How much are your bridesmaid dresses?" took the
  answer kept for "How much do dresses cost?", "Do you sell shoes?" took "Do you sell shoes and headpieces?" and "Is the
  shop wheelchair accessible?" took "Is the shop accessible?". The figure, @, negation and fact-word rules are unchanged.
- **"need" is a meaning word.** It was filler, so "Do I need an appointment?" and "Can I book an appointment?" were the
  same question to the matcher, and "do I need to book?" took the booking answer. "have to" and "must" now count as
  "need".
- **More same-meaning words**, each checked on the question sets below: text-speak (u, ur), greetings in front of a
  question ("hi what are your opening hours"), the business's own premises (shop, store, boutique, showroom, like
  "you"), stock and carry = sell (audit M-RC21-3: sell stays a meaning word, because selling is not having: "Do you sell sample
  dresses?" is not "Do you have sample dresses?"), the modal verbs (may,
  might, shall, should; the month May is still compared as a fact), brand or label = designer, guest or person = people,
  move, reschedule or rearrange = change.
- **Only the instant matcher changes.** The new words live in `matchWords`; the shared `meaningWords` (used by the
  Live turn plan, the Conversation Web, conversation threads, analysis and Detent Memory) and the shared `questionLike`
  (used to filter the warm-up list) are exactly as before, so nothing Live is given changes.
- **Every equivalent wording is tried** (`server/functions/chatWithAgent/entry.ts`). When two pre-answered questions mean
  the same (for example "Do you offer alterations?" and "Do you do alterations?") and the first has no kept answer, the
  next is used (up to three, read together).
- **A question the business disabled is never answered from kept answers**, exact or reworded. Before, an answer kept
  for that exact wording (from a fresh visitor conversation) could still be served.
- **Faster lookup.** The pre-answered list's meaning words are worked out once per list and indexed by word set, so a
  lookup reads one bucket instead of scoring every question: 0.18 ms to 0.009 ms per lookup over the 45 bridal
  questions, and it no longer grows with the list (up to 300 per channel).
- **Fewer waits on a hit.** The exact lookup and the pre-answered list are read together, and the background warm-up
  hands its list to the matcher as soon as it has collected it (`primeWarmCandidates`), so the first visitor after a
  publish no longer waits for the list to be read from the database.

**Hit rate** (`node --import tsx scripts/measure-instant-hits.ts`, add `--held-out` for the second set). Pre-answered list:
the 42 bridal preset instant-reply examples plus the core list, through the same `warmQuestions` the warm-up uses (45
questions). Each synthetic question names the pre-answered questions whose answer is right for it; a question that must
not be answered instantly (a different fact, an extra topic, a negation, a statement) names none. The hit rate assumes
every pre-answered question has a kept answer; in use, a warm-up whose answer fails the AI check keeps nothing and that
question is answered the normal way.

| Question set | Answerable | Before: instant | Before: wrong | After: instant | After: wrong |
| --- | --- | --- | --- | --- | --- |
| Tuning set (131 questions; the new words were chosen on it) | 84 | 68 (81.0%; 39 exact, 29 reworded) | 8 | 74 (88.1%) | 0 |
| Held-out set (56 questions; written after the changes, not used to tune them) | 31 | 22 (71.0%) | 5 | 27 (87.1%) | 0 |
| Buy, have, try on and hire pairs (15, all must not match; audit M-RC21-3) | 0 | | | | 0 |

After figures are with the audit M-RC21-3 fix. Before it (6de927a, where sell, stock and carry were filler) they were
92.9% and 96.8%, but "Do you sell sample dresses?" would have taken "Do you have sample dresses?". The fix turns a few
right answers into misses ("do you have veils" no longer takes "Do you sell veils?"); misses are answered the normal way.

The production path, the business's confirmed replies served before Live (`--confirmed`): each bridal preset reply is
confirmed with its first example as the question and the rest as other wordings, as an import stores it.

| Question set | Answerable | Before: instant | Before: wrong | After: instant | After: wrong |
| --- | --- | --- | --- | --- | --- |
| Tuning set | 81 | 66 (81.5%) | 6 | 70 (86.4%) | 0 |
| Held-out set | 30 | 22 (73.3%) | 4 | 26 (86.7%) | 0 |

Before, these wrong replies were shown at once on production typed chat: "How much are your bridesmaid dresses?" got the
wedding dress price reply, "Do you sell shoes?" got the shoes-and-headpieces reply, "How much is a wedding dress
alteration?" got the wedding dress price reply.

Seven held-out labels were corrected after the first run, where the match was right and the label too strict (for
example "Can I cancel my appointment?" answered by "How do I cancel my appointment?"). Every remaining miss is answered
the normal way (checked, under 2 s target), never wrongly.

**First response, shared harness** (`scripts/latency-bench.ts` from claude/v07-rc21-lat-bench at c3d3ea0, run unchanged
on 6ca4297 and on this branch at 6de927a: `--samples 40 --seed 1`, default provider stub profile, SQLite, this
container. Milliseconds from sending to the first reply on screen (typed) or first audio (voice), p50 / p95).

| Path, class | Before (6ca4297) | After (this branch) | Target | Served by |
| --- | --- | --- | --- | --- |
| Typed chat, instant | 134 / 198 | 131 / 190 | 1,000 | confirmed reply, before Live |
| Spoken turn (converseWithAgent), instant | 793 / 1,004 | 782 / 956 | 1,000 | confirmed reply |
| Live voice, instant | 1,253 / 1,482 | 1,221 / 1,542 | 1,000 | Live, given the confirmed replies |
| Typed chat, reply to the assistant's question | 1,273 / 1,596 | 1,200 / 1,623 | 1,000 | Live |

The first response time of a hit is unchanged within noise: this branch changes which questions hit and that no hit is
wrong, not how fast a hit is served. Live voice still answers confirmed questions itself, so it misses 1 s at p95; serving
them without Live on voice is a separate decision. Provider times are the stub's assumptions; real-key numbers are a
human gate on Dev.

**Server time of the kept-answer path** (older engine only, so not the production typed path; see above).
(`node --import tsx scripts/measure-instant-latency.ts 300`: the real chat handler
with the in-memory store and a stub model; this container, Node 24.22, 4 vCPU; 300 turns per row after 20 warm-up turns;
milliseconds from the request to the reply being released to the widget or voice layer, and to the end of the request).

| Path | Before: released p50 / p95 | After: released p50 / p95 | Before: whole request p95 | After: whole request p95 |
| --- | --- | --- | --- | --- |
| Exact wording, typed | 1.9 / 3.1 | 2.2 / 3.0 | 5.7 | 5.2 |
| Exact wording, voice | 3.4 / 5.9 | 3.8 / 5.9 | 8.6 | 8.4 |
| Reworded, typed | 4.4 / 6.7 | 4.9 / 6.6 | 8.8 | 8.9 |
| Reworded, voice | 5.2 / 8.4 | 4.8 / 7.8 | 10.8 | 10.0 |

In process the instant path is under 11 ms at p95 before and after; the differences are within run-to-run noise. What
these numbers leave out is the real cost on a host: the three evidence reads issued together before every lookup
(knowledge sources, the published setup and adopted guidance; needed so a kept answer can never be served against newer
evidence), the kept-answer file read, the network both ways and, on voice, the time to first audio. The first visitor
after a publish also saved the list read (several queries) that the warm-up now hands over. **On-screen and first-audio
times have not been measured here** (no Dev access or OpenAI key in this container); they need the shared latency
harness (claude/v07-rc21-lat-bench, not yet pushed when this was written) or the dashboard stage timings on Dev.

**Cost.** No change to warm-up calls: the same list, the same limit (`ANSWER_WARM_LIMIT`, default 120 per channel) and
the same two calls per question. Detent Memory is unchanged (it keeps the shared meaning words).

**Not shipped, and why.**

- Skipping the evidence reads on a hit (holding the fingerprint in memory). Saves a database round trip per instant
  reply, but a change on one API process would not reach the others until the held copy expired, so a withdrawn price
  could be served for that time. Needs a cross-process change signal first; decision for Paul.
- A faster path for replies to the assistant's own questions. It still makes one model call (extraction) before the
  reply, so it is not instant. Answering simple replies without the model (an exact option, yes or no) would change what
  is recorded, so it needs its own quality tests; not attempted today.
- Serving pre-answered kept answers before the Live handoff. They passed the full check, so this is the largest
  available default-on gain (every hit skips both Live model rounds), but the reply would be the older engine's checked
  wording instead of Live's, and the follow-up question and conversation state would need the older engine's handling in
  front of Live. Decision for Paul: build it behind a switch (default off) and A/B it on the eval set, or stop the
  warm-up spending calls on answers production never serves.
- Warming more questions at once (concurrency 4) or more questions (limit 120). Faster full coverage after a publish and
  more instant replies, at the cost of OpenAI rate limits and spend; decision for Paul.

## RC2.1 speed

### Proving the model input is unchanged (release criterion 3)

Criterion (3) says the model input (prompt, tools, knowledge selection, model choice) stays the same unless an A/B on
the eval set shows no quality loss. Without a provider key there is no A/B, so a speed change proves instead that it
sends exactly the same requests as before. `scripts/model-input-snapshot.ts` does that.

What it runs: a fixed corpus of 25 conversations through the real handlers on a scratch SQLite store. Typed turns go
through converseWithAgent, chatWithAgent and Live typed chat (server/shared/live-chat.ts, live-text.ts). Spoken turns
(inputMode voice) go through converseWithAgent and the checked-answer engine, including the extraction call, the answer
call and the AI check. Live voice calls go through startLiveVoice in server/runtime/live-voice.ts with the Live brain
tools. The bridal demo workspace (the e2e bridal seed with a pre-answered question and a second knowledge source) and a
synthetic garden rooms business are covered: a pre-answered question, a reply to the assistant's own question, plain new
questions, checked price, date, condition and promise questions, the AI check, a booking request, a callback form
opening, prompt injection, multi-turn context, and voice turns. No address in it is real (example.invalid only).

What it records: every request that would have gone to OpenAI, in send order. HTTP: method, path and the full body
(model, prompt, schema, max_output_tokens, stream, store and every other parameter). The Live voice session config sent
with the call (instructions, tools, voice, turn detection). Live sockets: the model in the URL and every event sent
(session.update with instructions and tools, conversation items, the search_knowledge results with their passages in
order, response.create). The provider replies are scripted, so later requests depend only on Engage's own code.

Deterministic: the clock starts at 2026-06-10 09:00 London and moves on one minute per visitor turn (1 ms per read
inside a turn), Math.random, randomUUID and randomBytes are seeded, and no other network is reachable. Normalised, and
nothing else: UUIDs, 16+ character hex strings and 24+ character tokens (record ids, session tokens, secrets, provider
call ids) become numbered placeholders in order of first appearance, so a changed id pattern still shows; the seconds
and milliseconds of ISO timestamps become `<ss>`, because the clock ticks inside a turn. Words, prices, dates to the
minute, passages, order, model names and parameters are compared byte for byte.

How a stream proves criterion (3), on its branch:

```
node --import tsx scripts/model-input-snapshot.ts
```

prints `PASS: model input identical for 25 cases, N model requests` (exit 0), or `DIFF <case> request <n>` with a
readable line diff for each request that changed (exit 1). To compare with any other commit rather than the committed
baseline (from 34c65e1, which includes the product owner's holding lines and their final rewording), add `--base <ref>`: the same corpus runs on that commit in a temporary worktree. The test
"model input is byte-for-byte identical" in tests/server/lean-prompt.test.ts runs the same check, so a speed change
cannot change answers silently. A change that does alter the model input is not a speed-only change: it needs the A/B
before it ships, and only then a new baseline (`--write`, run on the approved commit, committed with the A/B result).
Instant replies sent with no model call show as a case with no requests; a speed change that adds or removes a model
call shows as a different request count.

## RC2.1 speed: checked typed replies (08/12/2026)

**What a checked typed reply actually runs through.** Since v0.14 every typed turn goes to ChatGPT Live whenever an
OpenAI key is set (`chatWithAgent` hands it to `liveChatTurn`; `LIVE_ENGINE=off` is for diagnosis only and must not be
set in production, docs/GO-LIVE.md). The v0.9 figures above (an answer call, then an AI check of about 1.8 s, and
streamed answers) describe the previous engine, which now runs only with `LIVE_ENGINE=off`, for rehearsals and for
warm-ups that build the pre-answered list. On Live, a new question is:

1. admission (read the conversation, save the visitor's message, start the turn): 4 database calls;
2. behaviour and history reads, the enquiry configuration, guidance, calendar, core knowledge pack and Detent Actions;
3. Live round 1: the holding line and a `search_knowledge` call;
4. the lookup on the workspace's knowledge index;
5. Live round 2: the reply;
6. the checks, all local string checks that take microseconds: the figure audit (`auditReply`), unconfirmed actions
   (`gateClaims`), questions the visitor has settled, and form wording;
7. saves: the reply, then the conversation under its lock (3 database calls), then the reply is returned.

There is no AI check call on this path, so nothing here can be shortened by checking earlier. Live's two rounds are
over 90% of the turn.

**Shipped (no change to what Live is given or says).** In `chatWithAgent`, reads that depend only on records already
held now start together instead of one after another: the history read runs alongside the behaviour read, and on a
typed Live turn the enquiry configuration, guidance, calendar, core knowledge pack and knowledge index start as soon as
the behaviour is known, alongside the handover, content and instant reply checks. The index read at the start of the
turn serves every lookup Live makes in that turn, so no database read runs between Live's two rounds. Voice, rehearsals
and warm-ups are unchanged.

**Measured** with `node --import tsx scripts/bench-typed-path.ts 60`: the real chat handler on the in-memory test
store, each database call delayed by `DB_MS` to stand in for SQL Server, Live simulated as two rounds of 450 ms and
650 ms (the provider stub's defaults) with +/-20% jitter from a fixed seed. A typed price question asked as the second
message of a conversation, 60 runs. Server time to the completed turn; the widget's own time to draw it is not included.

| Stage | Before, 6 ms per call | After, 6 ms per call | Before, 15 ms per call | After, 15 ms per call |
| --- | --- | --- | --- | --- |
| Before Live starts (median / p95) | 52 / 59 ms | 46 / 52 ms | 125 / 128 ms | 109 / 125 ms |
| Lookup between Live's rounds | 6 ms | 0 ms | 15 ms | 0 ms |
| After Live: checks and saves | 20 ms | 20 ms | 47 ms | 47 ms |
| All time outside Live (median / p95) | 72 / 79 ms | 65 / 71 ms | 172 / 175 ms | 156 / 172 ms |
| Whole turn (median / p95) | 1,140 / 1,287 ms | 1,127 / 1,273 ms | 1,247 / 1,399 ms | 1,215 / 1,366 ms |

The saving is two to three database round trips (about 7 ms at 6 ms per call, 16 ms at 15 ms per call). Whether
checked typed replies are under 2 seconds at p95 is decided by Live's two rounds on Dev with the real key, which these
tests cannot measure: with the stub's 450 + 650 ms the turn is about 1.3 s at p95; each extra 100 ms per round adds
about 200 ms.

**Not shipped, and why.**

- *Checking the answer while it is still being written, and streaming the first checked sentence.* Both belong to the
  previous engine. Typed chat on Live never reaches them, so neither can make a typed reply faster. Streaming stays off
  (`STREAM_ANSWERS` unset, as docs/GO-LIVE.md requires).
- *Searching the visitor's message before Live starts and giving Live the results*, so it can answer in one round. This
  is the only change that would save a whole Live round (an estimated 0.4 to 0.9 s). It changes what Live is given, and
  a search on the visitor's own words is weaker than Live's own query when the message refers back ("how much is
  that?"). Decision for Paul, after an A/B on Dev.
- *Showing the checked reply before the saves.* This would save the 3 saving calls (20 to 47 ms) when Live sends no
  holding line. Once a holding line has gone out, the reply reaches the widget through its polling, which another
  speed stream owns.

**Found while mapping, for Paul.** On Live, a figure that no lookup returned is flagged by the figure audit (the turn is
recorded as not grounded) but the reply is still shown as written. The test "a reply that fails a check is corrected
before it is shown" records this. Holding or rewording such replies would change what visitors are told, so it is left
as a decision.

**On the shared bench (claude/v07-rc21-lat-bench c3d3ea0, `scripts/latency-bench.ts --paths typed --samples 40`,
default profile, seed 1)**, base 6ca4297 against this branch. The time to the first response (the first reply the
widget draws: the holding line, or the answer itself) was added locally for this run. Send to on screen, in
milliseconds, p50 / p95:

| Reply type | First response, before | First response, after | Full answer, before | Full answer, after |
| --- | --- | --- | --- | --- |
| Checked question (price, date, condition) | 1,202 / 1,561 | 1,249 / 1,485 | 2,437 / 3,119 | 2,482 / 2,961 |
| Plain new question | 1,180 / 1,390 | 1,170 / 1,457 | 2,429 / 2,988 | 2,444 / 2,828 |
| Reply to the assistant's question | 1,179 / 1,731 | 1,232 / 1,641 | 1,190 / 1,728 | 1,220 / 1,651 |
| Instant (pre-answered) | 121 / 204 | 126 / 202 | 122 / 199 | 131 / 196 |

Against the clarified target (a checked reply shows the start of the answer or a holding line within 2 s), checked
typed replies pass at p95 before and after this change. The differences are within the bench's provider spread: on
its local SQLite store each database call takes well under a millisecond, so the round trips saved here are too small to
show. They matter on SQL Server (the stub bench above). The holding line is released straight from Live's first round
to the reply (`runTurn` calls `onHolding`, which calls `onAnswerReady`, which ends the early-answer response), with no
server work in between. It cannot be released at Live's first text instead, because until that round ends a holding
line cannot be told apart from an unchecked direct answer. The model input is byte-identical to 6ca4297
(claude/v07-rc21-lat-equiv `model-input-snapshot.ts --base 6ca4297`: identical for 25 cases, 136 model requests).
Real-key Live round times on Dev remain a human gate.

### Re-measured on the shared harness (scripts/latency-bench.ts, claude/v07-rc21-lat-bench c3d3ea0)

Target as clarified by the product owner (08/12/2026): instant replies start within 1 s; for a checked reply the
caller hears the start of the answer or a holding line within 2 s, and the whole answer may take 5 to 7.5 s.

Live voice path, seed 1, concurrency 4, default profile (all OpenAI times assumed), 6ca4297 against this branch
(7bbc8fc, which includes the rotating holding lines). Unmodified harness, 40 samples per row, end of speech to the
answer's first audio, p50/p95 ms: instant 1,268/1,433 to 1,277/1,473; reply to the assistant's question 1,377/1,661 to
1,409/1,645; plain 1,957/2,457 to 1,959/2,460; checked 1,974/2,383 to 1,945/2,264. The same within noise.

A local variant of the harness (not committed to the harness branch) adds what the target needs: the visitor's
transcript arrives 450 ms after the commit, Live says a holding line in the same response as the lookup (its audio
starting with the tool call, `response.function_call_arguments.done` sent then), and the answer takes 4.5 s to say.
60 samples per row, p50/p95 ms, before to after:

| Reply | (a) first audio, holding or answer | (b) first useful audio | (c) answer finished | No audio by 2 s |
| --- | --- | --- | --- | --- |
| Instant | 1,198/1,453 to 1,182/1,429 | same as (a) | 5,795/7,502 to 5,719/7,419 | 0 to 0 |
| Reply to the assistant's question | 1,352/1,738 to 1,315/1,630 | same as (a) | 6,002/7,197 to 5,901/7,618 | 0 to 0 |
| Plain new question | 1,357/1,595 to 1,334/1,711 | 2,289/2,573 to 2,303/2,649 | 6,884/8,618 to 6,967/8,725 | 0 to 0 |
| Checked question | 1,339/1,597 to 1,315/1,596 | 2,265/2,622 to 2,266/2,638 | 6,722/8,255 to 6,670/7,801 | 0 to 0 |

The harness shows no gain, and no loss. Its database is an in-process SQLite file (saves and reads take well under a
millisecond), its knowledge index is warm after the first call, and its transcript arrives before Live's lookup
request. Those are exactly the waits this change overlaps, so on the harness the server's own time was already near
zero. The gains in the synthetic table above come from SQL Server latency (25 to 90 ms per save, 8 to 30 ms per
revision read), a late transcript and the first lookup of a call. Only Dev can show which of those happen in practice
(`server_lookup_ms`).

Under the clarified target every checked reply has audio (the holding line) by 2 s at p95 on these assumptions, and
no turn in either run went past 2 s without audio. Instant replies miss 1 s at p95 (about 1.43 s) on the harness's
assumed OpenAI times: 650 ms end-of-speech silence plus about 500 ms to Live's first audio. The server takes no part
in that path.

**After merging claude/v07-rc21 (34c65e1) and adding H-REL-2** (same bench, 40 samples, seed 1, p50 / p95 ms; before
is 6ca4297). On typed Live the first useful answer is the full reply: Live's answer arrives whole after its second round.

| Reply type | First response, before | First response, after | Full answer, before | Full answer, after |
| --- | --- | --- | --- | --- |
| Checked question | 1,202 / 1,561 | 1,236 / 1,490 | 2,437 / 3,119 | 2,490 / 2,963 |
| Plain new question | 1,180 / 1,390 | 1,158 / 1,446 | 2,429 / 2,988 | 2,468 / 2,856 |
| Reply to the assistant's question | 1,179 / 1,731 | 1,276 / 1,585 | 1,190 / 1,728 | 1,279 / 1,581 |
| Instant (pre-answered) | 121 / 204 | 122 / 218 | 122 / 199 | 124 / 215 |

## RC2.1 H-REL-2: unsourced figures in typed Live replies

A typed Live reply can state a figure (a price, duration or date) that no lookup, the core pack, an earlier reply, an
approved answer or the visitor's own message contains. Until now the audit (`auditReply`) only marked the reply as not
grounded and the visitor still saw the figure. `LIVE_UNSOURCED_FIGURES` now chooses what happens, in typed chat only:

- `hold` (RC2.2; not the default): each sentence holding an unsupported figure is removed
  and the visitor is told "I'll need to check that figure with the team. Would you like them to get back to you?". Every
  other sentence is kept. A holding line with an unsupported figure is replaced by a neutral one. This runs locally
  before anything is released, shown or saved, with no model call. The trace records `figures_held` and the removed
  sentences (`figures_held_text`); the audit itself is unchanged.
- `flag` (the RC2.1 default): the previous behaviour exactly (shown as written, marked not grounded).

**Why flag is the RC2.1 default.** The auditor's 12 probes (08/12/2026), run on hold: seven correct answers are cut ("9:30"
against "9.30am" both ways, "£1200" against "£1,200.00", "7 days a week" against "Open every day", "up to 3 guests" against "three guests",
"90 minutes" against "an hour and a half", "Book 2 weeks ahead" against "a fortnight"), and a made-up price confirmed
from the visitor's own question ("Is the Ava gown £500?" / "Yes, that one is £500") is missed, because the visitor's
words count as a source. Four are handled correctly. Hold is RC2.2, pending a shared figure normaliser (times, money with and
without pence, numbers in words, durations) and not trusting a price the visitor only asked about. The test "H-REL-2
auditor probes" records today's hold result for all 12 as known RC2.2 cases.

On the evaluation set (evaluation/model-cases.json and lean-prompt-cases.json, built from the approved facts in
scripts/build-journeys.mjs): 34 replies with approved figures kept, none held; 27 of 27 invented figures held. Another
product's real price is not caught by this check (it is a real figure); the product check is separate. Spoken replies
are unchanged (flag only). Live's input is byte-identical to 34c65e1 (lat-equiv: 25 cases, 136 requests).

## RC2.1: unsupported figures in Live voice (H-REL-2)

**Status (audit H-RC21-3, 08/12/2026): off by default (`LIVE_UNSOURCED_FIGURES=flag`).** The mechanism below is
accepted, but `hold` is not yet reliable and is planned for RC2.2. It cuts correct answers: "9:30" against "9.30am"
(both ways), "7 days a week" against "Open every day", "up to 3 guests" against "three guests", "90 minutes" against
"an hour and a half", and "Book 2 weeks ahead." against "two weeks". It misses a made-up price the visitor said first
("is the Ava gown £500?", "Yes, that one is £500"). Its correction always offers a callback, including on guarded
calls and calls with no callback route. These cases are kept as tests of today's `hold` behaviour, marked RC2.2.
RC2.2: normalise times, number words and units; stop counting currency figures from the visitor as support; use a
correction without an offer on guarded and no-callback calls; widen the corpus. With `flag` (default) the reply
audit flags the figure, as before. The rest of this section describes `hold`.

On a Live voice call a figure (price, duration, date, amount) that nothing supported could still be spoken: the reply
audit only flagged it afterwards. Live's audio streams from OpenAI to the browser, so the fix works like the form cut
above: on Live's spoken transcript as it streams, which runs ahead of the audio.

- **When it stops.** As soon as a figure's digits are complete (the next character cannot continue them) and the
  number is not supported, the reply is cancelled, the queued audio is cleared and Live says once: "Sorry, I'll need
  to check that figure with the team. Would you like them to get back to you?" The finished reply is checked once
  more, so a figure at its very end is also stopped (the rest of its audio is cleared). A reply the visitor talked
  over is saved without the figure, and no correction is said.
- **What is saved.** The words before the sentence with the figure, then the correction. Never the figure.
  `turn_trace.unsourced_figure_cut` marks the reply.
- **Support.** The same sources as the reply audit (`auditReply`): this call's knowledge lookups, the core pack,
  approved answers and the visitor's words. Also the call's other lookup results (conversation guidance and booking,
  which are server data), the visitor's earlier words in the call, the replayed conversation, the opening, the
  adopted guidance and the server's time-limit wording. Figures are compared by their number, so "£950", "950 pounds"
  and "£950.00" are one figure.
- **Switch.** `LIVE_UNSOURCED_FIGURES=flag` (default) or `hold`. With `flag` the brain is given no figure check and
  behaves exactly as before: the reply plays and the audit flags the figure.
- **Model input unchanged.** Nothing is added to Live's instructions or tools. lat-equiv against 34c65e1: identical
  for 25 cases and 136 model requests.
- **False positives.** Over evaluation/journeys.json (200 journeys), 2,400 supported replies (each approved figure
  sentence in three forms), each streamed in 1, 4 and 9 character pieces: 0 cut. 800 invented figures: 0 missed.
  Those 200 journeys share only 4 distinct facts with figures, so this corpus is narrow. The e2e voice, form and live
  tests and the 25 lat-equiv cases also ran with `hold` and nothing was cut. The auditor's probes above show the corpus
  missed real false cuts.
- **Limits.** A figure said in words ("nine hundred and fifty pounds") is not caught, as in the reply audit. Realtime
  transcripts often write numbers as words, so a real-key test on Dev should count how often that happens. How much of
  the sentence is heard before the stop depends on how far the transcript runs ahead of the audio (step 6 of
  docs/VOICE-MANUAL-TEST.md).

- **Check:** `curl.exe -sN https://YOUR-ADDRESS/api/health/push-probe` shows its two lines about 1.2 s apart (GO-LIVE section 8). In a browser's network tab on the widget, a typed question's `chatWithAgent` reply has `Content-Type: application/x-ndjson` and `X-Engage-Push: 1`. Rollback without a release: `ENGAGE_TURN_PUSH=off` in the API `.env`, then restart the API (the next update repeats the check and sets it again).

## Live voice on Dev: timing first audio against the real Realtime API

Build four (09/12/2026) adds a spoken holding line on slow Live voice turns: when Live has not begun its own reply
700 ms after the visitor stops speaking, the server asks Live to say one line from the existing rotation
(`server/shared/holding-lines.mjs`, `nextHoldingLine` over `VOICE_HOLDING_LINES`) as an out-of-band response
(`server/runtime/live-brain-voice.ts`). `LIVE_VOICE_HOLDING_MS` sets the wait; `off` switches it off. The bench proves
Engage's own share only, because every provider call there is replayed. This section is how Tom times the real thing.

User targets (09/12/2026), p95 from the end of the visitor's speech to the first audio heard: instant replies under 1 s,
replies that need validation (own_question) under 2 s, replies that need larger checks (slow_first) under 2.5 s with
something heard well before that. The end-to-end instant target is not yet met; follow-up **VOICE-INSTANT-E2E**
(pre-recorded audio for instant replies, plus semantic turn detection, tuned on Dev) is what closes it.

### Method (stopwatch from a recording, Engage and ChatGPT voice side by side)

1. Use one laptop with its built-in speakers and microphone, in a quiet room, on the same network for both products.
   Note the browser, the device class Engage detects and the time of day.
2. Record the screen with system audio and the microphone (for example macOS screen recording with a loopback audio
   device, or OBS). One recording per product per session.
3. Engage: open the Dev widget for the test business, start voice, and say each prompt below, then wait for the reply
   to finish. ChatGPT: open ChatGPT voice mode and say the same prompts (for instant replies, first paste the business's
   approved answer into the chat so ChatGPT is answering a known fact, as Engage does).
4. Open the recording in an audio editor (Audacity) and, for each turn, mark the end of the visitor's last word and the
   first sample of the assistant's voice. The gap is the time to first audio. Mark the start of the answer itself
   separately when a holding line came first.
5. Ten turns per reply type per product is the minimum for a median; twenty for a p95. Record the figures in Staff
   controls, ChatGPT speed reference (method: stopwatch, with the date).

Prompts, using the seeded garden-room business (change the wording to fit the Dev business):

| Reply type | Prompt | What should happen on Engage |
|---|---|---|
| instant | "What are your opening hours?" (an approved Instant reply) | The approved wording, word for word, no holding line |
| own_question | Ask "What happens at a design visit?", then answer the assistant's question, for example "Mostly as a home office." | The detail is saved and the next question is spoken in one reply |
| slow_first | A question that needs a lookup and a check, for example "Could you tell me how planning permission works?" | A holding line from the rotation, then the answer |

### Server-side figures to read alongside the stopwatch

- Responsiveness on the dashboard (Voice rows): `AgentUsage.voice_timing.instant_samples`, `holding_samples` and
  `useful_samples`. These run from the server seeing the speech stop, so they leave out the end-of-speech silence and
  the browser's playout; add about 650 ms (loudspeakers) to compare them with the stopwatch.
- Each spoken reply's `turn_trace.timings.speech_end_to_audio_ms` and `answer_ready_ms`; a forced instant reply has
  `delivery: instant_reply` and `answer_ready_ms` from speech stopped to the reply being released.

### What must be confirmed on Dev (the container that built this cannot reach the Realtime API)

1. **Out-of-band holding response accepted while Live's own response runs.** Check the server log and the call for
   an `error` event such as `conversation_already_has_active_response` after a slow turn. If it appears, the holding
   line never plays and the feature does nothing; set `LIVE_VOICE_HOLDING_MS=off` and report it.
2. **Audio order.** On slow_first turns, listen for the holding line followed by the answer, with no overlap, no
   clipped start of the answer and no silence between them longer than the lookup takes.
3. **Two holding lines in a row.** Live's own first response may also open with a holding line, so a slow turn can
   hear two. Count how often this happens in twenty slow turns; if it is frequent, raise `LIVE_VOICE_HOLDING_MS` or
   tell Live in its instructions that a holding line may already have been said.
4. **Real time to first audio.** Stopwatch figures for the holding line itself and for instant replies (the bench
   assumes about 500 ms from the model's start to first audio).
5. **End-of-speech silence.** Loudspeakers use `server_vad` with 650 ms of silence (`liveTurnDetection`). Try 500 ms
   (OpenAI's default) and semantic turn detection on loudspeakers, listening for visitors being cut off mid-sentence.
   This is part of VOICE-INSTANT-E2E.
6. **Holding delay on the earlier voice engine (converseWithAgent).** Its holding phrase waits at least 800 ms
   (`progress_delay_ms` in `server/shared/voice-tuning.ts`). Time it; lowering the floor to 700 ms needs the test in
   `tests/server/experience-improvements.test.ts` changed with the reason stated.

Report each as passed, failed (with the figure) or not attempted, and put Engage and ChatGPT figures in one table per
reply type: median and p95 time to first audio, and for slow_first also time to the start of the answer.

## Build six: Live voice speed and start-up (15/12/2026, claude/build6-speed)

Targets (p95, from the visitor's last word to the first audio they hear): an instant reply under 1 s; a holding line
heard within 1 s whenever the answer takes longer; a checked answer under 2 s. Voice start-up under 4 s from pressing
Start voice conversation. The bench profile's provider timings were not changed to reach them.

### What changed

- **Holding lines from the browser.** Twelve short holding lines (five words or fewer, `localHoldingLines()` in
  `server/shared/holding-lines.mjs`) are recorded in the call's own voice by the speech prewarm, in the workspace's own
  speech cache (approved platform wording only, per tenant, purged with the tenant). They are sent to the browser once
  per call on the status poll. 50 ms after the visitor stops talking, when Live has not begun, the server cues one
  (`holdingCue`) and the browser plays it at once. The rotation repeats none until all twelve are used.
- **Instant replies from their recordings.** A confirmed instant reply whose every segment is recorded in the call's
  voice is played from the recording, word for word, with Live's own reply cancelled; the words are added to Live's
  conversation so it knows what was said. Not recorded: forced through Live exactly as before.
- **Start-up.** The session reads its settings in parallel, the server's side connection to Live opens off the
  critical path (history and greeting wait for it), the browser describes the device while the offer is made, and the
  widget switches the conversation to voice alongside microphone and connection set-up.
- **Not changed:** the loudspeaker end-of-speech silence stays 650 ms. 500 ms (OpenAI's default) measured about 0.15 s
  faster on the bench and passed every first-heard target, but it can cut off a visitor who pauses mid-sentence on a
  loudspeaker. `LIVE_VOICE_SILENCE_MS` (400 to 1200) lets Dev trial it on real devices first.

### Every new path fails safe

| Failure | What the visitor hears |
|---|---|
| No holding clips recorded yet (before the first prewarm), switched off (`LIVE_VOICE_LOCAL_CLIPS=off`) or an old widget | Live says the holding line, as before (700 ms timer) |
| A holding clip cannot be decoded, is blocked or is missing in the browser | The browser reports `holdingFailed`; Live says this turn's line if nothing has been heard yet, and every later line; clips are not offered again in that call |
| An instant clip fails to play (load or decode error) | Live says the same approved words (out of band, not added twice to its conversation); no error is shown |
| The visitor talks over a clip | It stops at once in the browser; an instant reply is marked as not heard (not counted as a use) and never repeated |
| Live starts speaking, a reply clip arrives, a guard (stop, safeguarding, card number) fires, the kill switch or the call ends | The holding clip stops at once; guard wording is still forced through Live |

### Hooks for QA (browser-observable)

- Start-up: `performance.mark('detent:voice-start')` when Start voice conversation is pressed; `detent:voice-ready`
  when Live's session is created (the visitor can speak and be heard); `detent:voice-greeting` when the first
  assistant audio starts. Each fires a `detent:voice-startup` CustomEvent on `window` with `{name, ms}` (ms from the
  press). `data-voice-state` on `<html>` is `starting`, then `ready`, then `idle` after the call.
- Local clips: `data-voice-clip` on `<html>` is `holding` or `reply` while a local clip plays (removed when it stops),
  and a `detent:voice-clip` CustomEvent on `window` has `{kind: 'holding'|'reply', state: 'start'|'end'|'interrupted',
  reason: 'visitor'|'assistant'|'reply'|'server'|'failed'|..., at}`. Barge-in latency is `at` of `interrupted` with
  reason `visitor` minus the visitor's speech start.

### Measured on the bench (20 samples, default profile, `scripts/latency-bench.ts`)

The bench runs the real API, `manageLiveVoice` and `live-voice.ts` in process, with the provider's events replayed from
the default profile (lognormal jitter). The browser side is modelled: the status long-poll with half the round trip
each way, clip transfer at 8 Mbit/s and 80 ms to start a local clip. New profile entries, each with its reason in the
script: `network.downlink_kbps`, `live_voice.local_clip_start_ms`, the `voice_startup` stages (microphone, address
gathering, call creation, side connection, WebRTC connection, session created, greeting first audio), and
`live_voice.vad_silence_ms` now read from the product's own turn detection (a product setting, not a provider timing).
Before is the unchanged build six head (3863e8b) on the same bench.

| Live voice row | Before first heard p50 / p95 | After first heard p50 / p95 | Before useful p95 | After useful p95 |
|---|---|---|---|---|
| Instant reply | 1.25 / 1.43 s | 0.88 / 1.05 s | 1.43 s | 1.05 s |
| Reply to the assistant's question | 1.20 / 1.47 s | 0.89 / 1.18 s | 1.47 s | 1.55 s |
| Plain new question | 1.72 / 1.92 s | 0.90 / 1.11 s | 2.11 s | 2.33 s |
| Checked question | 1.74 / 2.01 s | 0.85 / 1.12 s | 2.31 s | 2.27 s |
| Slow first Live round | 2.01 / 2.12 s | 0.95 / 1.22 s | 4.54 s | 5.07 s |
| Start-up, press to ready | 2.15 / 2.62 s | 1.83 / 2.28 s | | |
| Start-up, press to greeting heard | 3.17 / 3.60 s | 2.85 / 3.29 s | | |

Useful-answer p95 moves by up to about 0.3 s between runs of the same code (jitter on two Live rounds); it is not
changed by this work. converseWithAgent (recorded voice) was not changed: instant 0.99 s, first response 0.99 to 1.03 s
p95, checked useful answer about 5 s (an answer and a separate check, in sequence).

**Still over target on the bench:** first heard p95 1.11 to 1.22 s (target 1 s) and instant 1.05 s, because the 650 ms
silence is kept; checked useful 2.27 s (two Live rounds, lookup then answer); converse checked useful about 5 s. These
need Dev measurement, not bench tuning.

### Browser-led holding (v0.21): built, measured, left off by default

The widget can start the holding line itself when OpenAI's data channel says the visitor has stopped
(`input_audio_buffer.speech_stopped`), with no trip through the server, after a short local delay. It uses the same
twelve lines in the server's rotation order (`holdingOrder`, every line once before any repeats, never the same line
twice running) and the same stop rules: nothing starts, or what has started stops, if the visitor speaks again, Live's
audio starts, a reply clip arrives or the server sends a stop (before an instant or safety reply). The server then sends
no cue and no model line, only stops; the widget tells it when a line started (`holdingPlayed`) so the holding sample
is kept, and a clip that fails is reported as before and Live says the line instead. It is switched on with
`LIVE_VOICE_BROWSER_HOLDING_MS` (0 to 2000 ms); unset, the server cues the line as in v0.17.

The bench (20 samples, 650 ms silence unchanged, same seed) models it as the widget does: the browser hears
speech_stopped half a round trip after OpenAI sends it. Two new stated profile entries: `live_voice.holding_clip_ms`
(1,200 ms, a typical recorded line, used only to report cuts) and `live_voice.transcript_ms` (0, the assumption the bench
always made; a 300 ms sensitivity run is shown). First heard p50 / p95:

| Live voice row | Server cue (default) | Browser, 50 ms | Browser, 150 ms | Browser, 250 ms |
|---|---|---|---|---|
| Instant reply | 0.88 / 1.23 s | 0.87 / 1.10 s | 0.86 / 1.03 s | 0.94 / 1.09 s |
| Reply to the assistant's question | 0.91 / 1.08 s | 0.82 / 1.14 s | 0.92 / 1.16 s | 0.97 / 1.18 s |
| Plain new question | 1.00 / 1.21 s | 0.84 / 1.00 s | 0.94 / 1.20 s | 1.04 / 1.30 s |
| Checked question | 0.84 / 0.97 s | 0.81 / 1.06 s | 0.93 / 1.18 s | 1.03 / 1.28 s |
| Slow first Live round | 0.90 / 1.12 s | 0.77 / 0.92 s | 0.95 / 1.22 s | 1.12 / 1.44 s |

Holding lines cut short by the answer (browser-led, of 20 turns; how much was heard before the cut, p50 / p95):

| Row | 50 ms | 150 ms | 150 ms with a 300 ms transcript |
|---|---|---|---|
| Instant reply | 7 cut after 0.06 / 0.08 s | none started | 20 cut after 0.24 / 0.36 s |
| Reply to the assistant's question | 20 cut after 0.37 / 0.50 s | 20 cut after 0.33 / 0.51 s | 20 cut after 0.30 / 0.47 s |
| Plain new question | 13 of 20 | 17 of 20 | 15 of 20 |
| Checked question | 12 of 20 | 17 of 20 | 11 of 20 |

Findings:

- No delay brings first heard p95 under 1.0 s on every row at the 650 ms silence. The bench draws the silence itself
  with the profile's spread (1.35), so the silence alone is about 0.88 s at p95, before the half round trip and the
  80 ms clip start. Any path that waits for the silence has a floor of about 1.0 s here. That spread on a fixed product
  setting is an assumption, left unchanged: Dev must measure it.
- At 150 ms the browser path is no faster than the server cue (the long-poll is already open, so the cue costs about
  one half round trip, the same as the data channel). At 50 ms it is faster by about 0.1 s but starts a line before 7
  of 20 instant replies and cuts it after 60 ms: an audible blip. That is not acceptable.
- A reply to the assistant's own question is answered by Live in about 1.2 s, so a holding line starts and is cut
  after about 0.3 to 0.5 s on every path, server cue included. This was already true in v0.17.
- If transcription takes about 300 ms (not yet measured), every instant reply is preceded by a holding line cut after
  about a quarter of a second, on the server cue too (the server-cue run with 300 ms gave instant first heard
  0.87 / 1.01 s with a holding line on all 20). The line is started before the words are known, so neither path can
  tell an instant reply is coming. Waiting for the transcript would remove this but adds the transcript time to every
  holding line. This needs the Dev transcription figure before deciding.
- An instant reply cued from the browser was not built. Guards (stop, safeguarding, card numbers) and the instant reply
  gating run on the server on the transcript; moving them to the browser would trade safety for speed. The only saving
  left is the clip transfer (about 24 KB, about 25 ms at 8 Mbit/s); preloading every instant clip would cost up to
  4 MB per call.

Decision: browser-led holding stays in the build, tested, but off by default. Turn it on on Dev with
`LIVE_VOICE_BROWSER_HOLDING_MS=150` only to compare against the server cue on a real phone network, where the long-poll
may be slower than the bench assumes.

### Must be measured on Dev and a real iPhone (20 turns or more of each type)

Transcription time (an instant reply waits for the visitor's words), real clip decode and start on iOS Safari, whether
a local clip played through the loudspeaker is heard by the microphone (echo cancellation of page audio varies by
browser; a self-triggered barge-in would stop the clip), 650 ms against 500 ms silence for cut-offs, the timbre match
between the recorded lines (gpt-4o-mini-tts in the call's voice) and Live's own voice, a quick answer cutting a holding
line short, and start-up on mobile networks.
