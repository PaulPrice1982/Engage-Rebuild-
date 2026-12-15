# Build six QA: Detent Engage

QA for build six on `claude/build6-int`, for TDR Bridal going live on 17/12/2026. Written by the QA agent for the coordinator and the auditor.

**Status: DRAFT.** The final verdict is added when the full run on the release candidate finishes.

| | Commit |
|---|---|
| Baseline (before build six) | `3e6eab9` (2026.12.11v0.1) |
| First merged build | `18bbfbb` (2026.12.15v0.5), with test harness fix `4732b3e` (v0.7) |
| Fix candidate | `bd93c41` (v0.10 merged) |
| Release candidate | `3863e8b` (v0.12) |

Environment: cloud container, 4 CPU, Node 24.22.3, pnpm 11.25.0, Chromium through the pre-installed Playwright. SQLite local store, provider stub (no model calls, no keys). WebKit/Safari is not installed here.

## 1. How each audience was tested

- **Customer console** (the business): owner of the TDR demo workspace signs in at `/login` and uses Assistant settings (`?section=agent`), Enquiry setup (`?section=bd`), Knowledge and the assistant switch, all against the real API.
- **Staff console** (Detent staff): a staff owner signs in and opens the same customer at `/admin/customers/<id>` (same sections), plus the Dashboard status.
- **Website visitor**: a host page on a second origin carrying the embed code, opened at 390x844 and 375x667 (phone, touch) and 1280x800 (desktop). Run once with the new embed code and once with the code copied before build six (generated from `3e6eab9`). Visitor API calls are also made directly over HTTP to read every response body.

The scenario script is `qa/build6-scenarios.mjs` (this branch). It runs with the production `ENGAGE_CAPABILITIES` list from docs/GO-LIVE.md, so `voice_forms` is on and widget turns go through `converseWithAgent` as they will on Live. Unlike the builders' next-step console e2e, it uses no in-browser stand-in for the API.

## 2. Gate results

Times are wall-clock seconds on this container. "Base" is `3e6eab9`.

| Gate | Base 3e6eab9 | 18bbfbb | bd93c41 | 3863e8b (RC) |
|---|---|---|---|---|
| `pnpm lint` | pass (5) | pass (5) | pass (9) | pass (6) |
| `pnpm typecheck` | pass (13) | pass (14) | pass (14) | pass (14) |
| `pnpm test` | 1690/1690 (489) | 1690+ pass (510) | 1743/1743 (522) | _running_ |
| `pnpm test:workflows` | pass (20) | **FAIL** (F1) | pass (20) | _running_ |
| `pnpm build` | pass (4) | pass (4) | pass (4) | _running_ |
| `test:persona` (256 cases) | identical (20) | identical (21) | identical (19) | _running_ |
| model-input snapshot, plain | identical, 25 cases (3) | identical (4) | identical (4) | _running_ |
| model-input `--pace book_actively` | n/a | identical | identical | _running_ |
| model-input `--pace helpful_first` | n/a | identical | identical | _running_ |
| seller-eval (simulated) | style 67% to 97%, facts 100% | same | same | _running_ |
| latency bench | see section 4 (503) | see section 4 (516) | see section 4 (492) | _running_ |
| `tests/kill-switch-browser.mjs` | not run | pass (84) | pass (104) | _running_ |
| e2e next-step console | n/a | pass (16) | 68/69 (F7) | 69/69 (separate run) |
| e2e widget layout | 642/642 (140) | pass (157) | 710/710 (153) | _running_ |
| e2e portal | 456/456 (173) | 456/456 (172) | 456/456 (165) | _running_ |
| e2e staff | 589/589 (222) | stopped (superseded) | 589/589 (220) | _running_ |
| e2e a11y | 27/27 (14) | not reached | 32/32 (13) | _running_ |
| e2e features | 212/212 (101) | not reached | 206/207 (F7) | _running_ |
| e2e select | 19 s, pass | not reached | 169/169 (22) | _running_ |
| e2e widget branding | 32/32 (132) | not reached | 84/84 (205) | _running_ |
| QA scenarios (`qa/build6-scenarios.mjs`) | n/a | 15 fail (F2, harness) | n/a | 103/104, the one failure a QA check error, since corrected |

Baseline pre-existing failures: none. Every baseline gate passed, so any later failure belongs to build six or to timing.

## 3. Findings

Severity: HIGH blocks go-live, MEDIUM should be fixed or accepted by the owner before go-live, LOW can follow.

| # | Severity | Finding | Status |
|---|---|---|---|
| F1 | HIGH | `pnpm test:workflows` failed at 18bbfbb: `tests/workspace-navigation.mjs` "ICO_NUMBER is not defined" (ConsoleLayout.jsx:3) and `tests/customer-ui.mjs` "useNextStepMessages is not defined". The runner stops at the first failure, so customer-ui was hidden behind it. Repro: `node tests/workspace-navigation.mjs`; `node tests/customer-ui.mjs`. | Fixed in 4732b3e, passes at bd93c41 |
| F2 | HIGH | Knowledge source titles reached the visitor in the answer text through the "go back to an earlier topic" offer: "...Happy to keep going with Opening hours and appointments, or shall we go back to QA-Sentinel alterations price list.pdf?" (typed chat, third turn of: "Do you do alterations?", "How much do alterations cost?", "What happens at an appointment?"). `visitorSafe` strips keys only, not text. The same topic data fed Live voice (server/runtime/live-voice.ts:622). | Fixed in 4d49424 (topics named in the visitor's words). Sentinel clean on 3863e8b |
| F3 | MEDIUM | On the checked-answer path (spoken turns through `converseWithAgent`, and typed turns when Live is off) a next-step message was sent only if the answer status was "answered" (chatWithAgent/entry.ts:975), so a trigger the knowledge could not answer got no message. Live typed did not have that rule. | Fixed in 4d49424 (`nextStepAfter`). All six spoken cases including Christmas hours pass on 3863e8b |
| F4 | MEDIUM | Speed gate: Live voice misses the 1 s instant-reply gate and the 1 s holding-line gate, at base and at build six alike (section 4). Build six did not make it worse. These are bench estimates on the replay profile, not Dev measurements. | Pre-existing. Owner decision |
| F5 | LOW | Process: ea13b84 has no version label in its subject (accepted by coordinator). Origin holds no tags for any 2026.12.15 version: in this environment tag pushes are cut off by the git proxy while branch pushes work. CI requires a matching tag per commit. | Open: tags must be pushed from a machine that can |
| F6 | LOW | Old embed code keeps working (launcher, chat, next-step messages, kill switch) but on a phone the chat stays a 350x600 floating panel, not full screen. The new launcher logo refresh and full screen need the code re-copied. TDR must re-copy the embed code before go-live to get phone full screen. | Expected; action for TDR set-up |
| F7 | LOW | Two e2e checks failed once at bd93c41 and look timing-related: next-step console "report: 7 days shows fired counts and clicks per link" (5 s wait) and features "the window says the time has just been taken" (Move booking; no calendar code changed; the server-side no-double-booking check passed). The next-step e2e passed 69/69 on 3863e8b in a separate run. | Re-checked in the RC run |
| F8 | LOW | ICO line: was "Detent Gtm Os Ltd", now "Detent GTM OS Ltd ... registration number ZC321666". QA cannot verify the registered company name or the ICO number from here. | Coordinator checking with Paul |

Not reproduced, recorded for the record: adding `workspaceId` to a visitor call (`resumeConversation`, `chatWithAgent`) does not bypass the visitor source filter. Saving Book actively explicitly adds an ASSISTANT SETTINGS block with "Tone: friendly"; this is pre-existing behaviour of saving assistant settings (generated on 3e6eab9) and is documented in docs/BUILD6-BASELINE-CHANGES.md.

The fix commit regenerated all four model-input and persona baselines. QA compared each with 4732b3e, with the persona text ids resolved: the only differences are inside the TOPICS IN THIS CONVERSATION block, as documented.

## 4. Speed

Bench: `scripts/latency-bench.ts`, 20 samples per row, default timing profile (OpenAI calls replayed with assumed delays). Answer = first useful answer on screen or heard; first response = first thing the visitor sees or hears (the holding line when one is needed). Gate: instant under 1 s; other replies under 2 s (target 1.5 s), otherwise a holding line within 1 s.

Base 3e6eab9 against bd93c41 (3863e8b to follow):

| Path | Reply type | Answer p95 base | Answer p95 build six | Change | First response p95 base / build six | Gate (build six) |
|---|---|---|---|---|---|---|
| Typed, Chromium | Instant (pre-answered) | 0.17 s | 0.18 s | +11 ms | 0.17 / 0.18 s | PASS |
| Typed, Chromium | Reply to the assistant's question | 1.48 s | 1.55 s | +75 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, Chromium | Plain new question | 2.88 s | 2.86 s | -19 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, Chromium | Checked question | 3.07 s | 2.75 s | -324 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, Chromium | Slow first Live round | 5.34 s | 5.53 s | +187 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Instant | 0.18 s | 0.15 s | -27 ms | 0.18 / 0.15 s | PASS |
| Typed, buffering proxy | Reply to the assistant's question | 1.66 s | 1.64 s | -21 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, buffering proxy | Plain new question | 3.01 s | 2.97 s | -36 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Checked question | 3.22 s | 3.09 s | -130 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Slow first Live round | 5.41 s | 5.83 s | +419 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, no browser | Instant | 0.14 s | 0.14 s | -5 ms | 0.14 / 0.14 s | PASS |
| Typed, no browser | Reply to the assistant's question | 1.75 s | 1.52 s | -236 ms | 0.54 / 0.54 s | PASS (over 1.5 s target) |
| Typed, no browser | Plain new question | 2.93 s | 2.84 s | -91 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Checked question | 2.90 s | 2.79 s | -108 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Slow first Live round | 5.39 s | 5.67 s | +287 ms | 0.55 / 0.54 s | PASS via holding line |
| Voice, converseWithAgent | Instant | 0.99 s | 1.01 s | +19 ms | 0.99 / 1.01 s | On the 1 s line (both) |
| Voice, converseWithAgent | Reply to the assistant's question | 6.90 s | 6.09 s | -810 ms | 1.00 / 0.99 s | Holding line on the 1 s line |
| Voice, converseWithAgent | Plain new question | 7.25 s | 7.04 s | -206 ms | 1.00 / 1.01 s | Holding line on the 1 s line |
| Voice, converseWithAgent | Checked question | 5.53 s | 5.26 s | -269 ms | 1.01 / 0.99 s | Holding line on the 1 s line |
| Voice, Live | Instant | 1.45 s | 1.56 s | +103 ms | 1.45 / 1.56 s | FAIL (F4) |
| Voice, Live | Reply to the assistant's question | 1.36 s | 1.50 s | +139 ms | 1.36 / 1.50 s | PASS |
| Voice, Live | Plain new question | 2.29 s | 2.37 s | +85 ms | 1.90 / 1.98 s | FAIL, holding line late (F4) |
| Voice, Live | Checked question | 2.26 s | 2.26 s | -2 ms | 1.90 / 1.99 s | FAIL, holding line late (F4) |
| Voice, Live | Slow first Live round | 5.28 s | 4.51 s | -771 ms | 2.06 / 2.21 s | FAIL, holding line late (F4) |

Reading: no row is outside run-to-run noise (the same row moves by up to about 0.4 s between two runs of the same commit; compare 18bbfbb). The converseWithAgent first response sits at 0.99 to 1.01 s in every run, base included, so it passes or fails the 1 s line by chance. Typed checked answers do not reach the 2 s answer gate at any commit; they pass only because the holding line arrives in about 0.5 s.

## 5. Parity matrix (new or changed settings)

| Setting | Customer edits it | Staff see it | Visitor experiences | Proved by |
|---|---|---|---|---|
| Pace (Helpful first / Book actively) | Enquiry setup, pace setting (`[data-next-step-pace]`) | Same screen on the customer's record, reads the customer's value | Helpful first: no qualifying question until buying intent, at most one booking offer, booking always served when asked. Book actively: unchanged from before build six | Scenario: TDR reads Helpful first for customer and staff. Model-input snapshots per pace (identical to reviewed baselines). Unit tests (pace rules 1 to 6). e2e next-step (save) |
| Existing workspace default pace | none (no pace saved) | shown as Book actively | Exactly as before build six | Plain model-input and persona snapshots identical apart from F2 topic names |
| Next-step messages (text, spoken version, triggers, timing, dates, status) | Enquiry setup, Next-step messages list and editor | Same list on the customer's record | Sent word for word as its own bubble after the answer, with real links; spoken version read aloud with no address | Scenario: six TDR messages listed for customer and staff; each fires word for word with links, typed and spoken, including when knowledge cannot answer; once per conversation and 3-turn gap. e2e next-step (editor, validation, publish, report, staff) |
| Banner, banner text, background, text colours | Assistant settings, chat colours with preview | Same fields on the customer's record read back the saved values | Banner fill, chat background and text colours in the widget | Scenario: saved via console, staff read back #1F3A5F, values in widget configuration, screenshot. e2e widget branding (contrast) |
| Launcher logo | Assistant settings logo | Same | Logo left of "Chat" on the launcher, 22px tall, refreshed from configuration | Scenario (new code). Old code shows the logo from the copied code only |
| Voice button | Voice on in settings | Same | Labelled "Start voice conversation", full width, 44px tall when voice is ready; disabled "Voice awaiting setup" microphone otherwise | Scenario (voice ready set in the browser's copy of the configuration; no key here): 358x44 at 390x844, 343x44 at 375x667, 388x44 desktop |
| Knowledge sources | Knowledge page lists them | Same | Never shown: no source chip, field or title in any response or on screen | Scenario: no source keys or titles in typed, spoken, resume responses or on screen; sentinel F2 clean. Console still lists the source |
| Phone full screen and close X | Embed code (re-copy needed) | n/a | Under 700px wide the chat fills the screen, launcher hidden, page stops scrolling; X 44x44 top right closes and restores the page | Scenario at 390x844 (new code); desktop stays floating; old code stays floating on phone (F6) |
| ICO line | n/a (Detent's) | Console footer | Privacy notice: "Detent GTM OS Ltd is registered with the Information Commissioner's Office, registration number ZC321666." | Scenario reads the line from the privacy notice (F8) |
| Assistant switch (existing, re-checked) | Dashboard / Embed, Assistant on website | Dashboard shows the customer switched it off | Launcher hidden; chat refused | Scenario: launcher gone in 1.0 to 1.6 s with new and old code. `kill-switch-browser.mjs` |

## 6. Not covered

- WebKit / Safari and real phones (iOS `overflow: hidden` scroll lock, safe-area insets, on-screen keyboard with `visualViewport`).
- Real model answers: the provider stub answers typed Live turns only; spoken checked answers fall back to "I couldn't check that right now" locally, so spoken answer quality and real latency are not measured.
- Live voice over WebSocket end to end (unit tests only).
- The voice button with a real key (layout checked with voice marked ready in the browser's copy of the configuration only).
- Dev or Live deployment, published help refresh.

## 7. Verdict

_Pending the full run on 3863e8b._
