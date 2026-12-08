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

## RC2.1 speed

### Reply on screen sooner: the rest of a typed turn is pushed (review F15, 08/12/2026)

**Problem.** A typed turn sends the checked answer early (`partial:true`), and the widget then resent the same `turnId` until the full reply was recorded (`collectTurn`: every 250 ms five times, then every 600 ms, then every 1.5 s). The full reply reached the screen only at the next resend after it was ready, and every resend cost a shared per-address `RateCounter` UPDATE (`server/app.ts`, the `/api` limit) plus a `Conversation` read and the turn checks (`server/functions/chatWithAgent/entry.ts`, the `conversationId` branch). For a checked question the early reply is Live's holding line, so the checked answer itself waited for a resend.

**Change.** The widget now also sends `push:true`. The rest of a turn always finishes in the process that sent the early answer (it is the same request; `server/shared/early-answer.ts`, `withEarlyAnswer`), so that process sends it down the same HTTP response the moment it is ready. The reply is two JSON lines (`application/x-ndjson`): the early answer, then `{final:true,status,body}` where `body` is exactly what the resend would have collected (including a `409` "replaced by a newer message"). `server/app.ts` writes each line as it is produced (`sendPushed`) instead of gathering the reply first.

- **Works across 4 serving processes.** No later request has to reach the process that holds the turn, so nothing depends on IIS ARR routing, cookies or shared state.
- **Falls back to today's polling.** If the second line never arrives (a proxy cut the response, a turn failed, or it took longer than 30 seconds, `PUSH_LIMIT_MS`), the widget resends the turn exactly as before (`collectTurn`, unchanged). An older server, or `ENGAGE_TURN_PUSH=off`, replies with the single early-answer JSON and the widget polls as before.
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

### IIS (production)

The pushed reply needs IIS to pass the two lines on as they arrive. If IIS holds the response until it ends, nothing breaks: the visitor sees the client holding line, then the early answer and the full reply together, still sooner than the next resend would have brought them. To get the early line through at once:

- **ARR response buffering:** IIS Manager, server node, Application Request Routing Cache, Server Proxy Settings, **Response buffer threshold (KB) = 0** (`system.webServer/proxy` `responseBufferLimit="0"`, server level). Tony: change this on Dev and production. Command: `Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'responseBufferLimit' -Value 0`.
- **Dynamic compression:** leave `application/x-ndjson` out of `dynamicTypes` (it is not in the IIS default list). If dynamic compression has been set to `*/*`, add `application/x-ndjson` with `enabled="false"`.
- **Timeout:** the existing ARR proxy timeout (3 minutes, `deploy/Install-IIS.ps1`) is far above the 30 second push limit. No change.
- **Check:** in a browser's network tab on the widget, a typed question's `chatWithAgent` reply has `Content-Type: application/x-ndjson` and `X-Engage-Push: 1`, and the early answer is drawn before the reply has finished. Rollback without a release: `ENGAGE_TURN_PUSH=off` on the API services.
