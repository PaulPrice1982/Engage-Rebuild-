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
