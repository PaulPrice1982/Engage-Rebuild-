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
