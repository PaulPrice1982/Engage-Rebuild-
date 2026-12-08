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
