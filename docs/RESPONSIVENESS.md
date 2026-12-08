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
