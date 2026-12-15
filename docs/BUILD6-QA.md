# Build six QA: Detent Engage

QA for build six on `claude/build6-int`, for TDR Bridal going live on 17/12/2026. Written by the QA agent for the coordinator and the auditor.

**Verdict on 3863e8b: GO for build six**, with the conditions in section 7. The speed gate for Live voice is not met, at base or at build six (F4); that is an owner decision, not a build six regression.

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
| `pnpm test` | 1690/1690 (489) | 1738/1738 (510) | 1743/1743 (522) | 1747/1747 (510) |
| `pnpm test:workflows` | pass (20) | **FAIL** (F1) | pass (20) | pass (21) |
| `pnpm build` | pass (4) | pass (4) | pass (4) | pass (4) |
| `test:persona` (256 cases) | identical (20) | identical (21) | identical (19) | identical (21) |
| model-input snapshot, plain | identical, 25 cases (3) | identical (4) | identical (4) | identical (4) |
| model-input `--pace book_actively` | n/a | identical | identical | identical |
| model-input `--pace helpful_first` | n/a | identical | identical | identical |
| seller-eval (simulated) | style 67% to 97%, facts 100% | same | same | same |
| latency bench | see section 4 (503) | see section 4 (516) | see section 4 (492) | see section 4 (522) |
| `tests/kill-switch-browser.mjs` | not run | pass (84) | pass (104) | pass (83) |
| e2e next-step console | n/a | pass (16) | 68/69 (F7) | 69/69 (17), twice |
| e2e widget layout | 642/642 (140) | pass (157) | 710/710 (153) | 710/710 (156) |
| e2e portal | 456/456 (173) | 456/456 (172) | 456/456 (165) | 456/456 (168) |
| e2e staff | 589/589 (222) | stopped (superseded) | 589/589 (220) | 589/589 (220) |
| e2e a11y | 27/27 (14) | not reached | 32/32 (13) | 32/32 (14) |
| e2e features | 212/212 (101) | not reached | 206/207 (F7) | 212/212 (99) |
| e2e select | 169/169 (19) | not reached | 169/169 (22) | 169/169 (20) |
| e2e widget branding | 32/32 (132) | not reached | 84/84 (205) | 84/84 (204) |
| QA scenarios (`qa/build6-scenarios.mjs`) | n/a | 15 fail (F2, F3, harness) | n/a | 104/104 |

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
| F7 | LOW | Two e2e checks failed once at bd93c41 and did not recur on 3863e8b (timing): next-step console "report: 7 days shows fired counts and clicks per link" (5 s wait) and features "the window says the time has just been taken" (Move booking; no calendar code changed; the server-side no-double-booking check passed). Both passed on 3863e8b (next-step 69/69 twice, features 212/212). | Not reproduced; watch on Dev |
| F9 | LOW | Live voice first response is about 0.1 s later in all three build six bench runs than at base (holding rows 1.90 s at base; 1.98, 2.06 and 1.99 s at build six; instant 1.45 s at base, 1.54 to 1.56 s at 18bbfbb and bd93c41, 1.47 s at 3863e8b). Within the spread of single runs, but always in the same direction. The Live voice turn now also checks next-step messages and spoken addresses. | Confirm on Dev |
| F8 | LOW | ICO line: was "Detent Gtm Os Ltd", now "Detent GTM OS Ltd ... registration number ZC321666". QA cannot verify the registered company name or the ICO number from here. | Coordinator checking with Paul |

Not reproduced, recorded for the record: adding `workspaceId` to a visitor call (`resumeConversation`, `chatWithAgent`) does not bypass the visitor source filter. Saving Book actively explicitly adds an ASSISTANT SETTINGS block with "Tone: friendly"; this is pre-existing behaviour of saving assistant settings (generated on 3e6eab9) and is documented in docs/BUILD6-BASELINE-CHANGES.md.

The fix commit regenerated all four model-input and persona baselines. QA compared each with 4732b3e, with the persona text ids resolved: the only differences are inside the TOPICS IN THIS CONVERSATION block, as documented.

## 4. Speed

Bench: `scripts/latency-bench.ts`, 20 samples per row, default timing profile (OpenAI calls replayed with assumed delays). Answer = first useful answer on screen or heard; first response = first thing the visitor sees or hears (the holding line when one is needed). Gate: instant under 1 s; other replies under 2 s (target 1.5 s), otherwise a holding line within 1 s.

Base 3e6eab9 against the release candidate 3863e8b (bd93c41 and 18bbfbb runs are in the QA logs and show the same pattern):

| Path | Reply type | Answer p95 base 3e6eab9 | Answer p95 build six | Change | First response p95 base / build six | Gate result (build six) |
|---|---|---|---|---|---|---|
| Typed, Chromium | Instant (pre-answered) | 0.17 s | 0.18 s | +18 ms | 0.17 / 0.18 s | PASS |
| Typed, Chromium | Reply to the assistant's question | 1.48 s | 1.56 s | +83 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, Chromium | Plain new question | 2.88 s | 3.04 s | +164 ms | 0.53 / 0.54 s | PASS via holding line |
| Typed, Chromium | Checked question (price, date, condition) | 3.07 s | 2.74 s | -334 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, Chromium | Slow first Live round (over 2 s) | 5.34 s | 5.51 s | +173 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Instant (pre-answered) | 0.18 s | 0.17 s | -4 ms | 0.18 / 0.17 s | PASS |
| Typed, buffering proxy | Reply to the assistant's question | 1.66 s | 1.64 s | -24 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, buffering proxy | Plain new question | 3.01 s | 3.05 s | +43 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Checked question (price, date, condition) | 3.22 s | 3.02 s | -204 ms | 0.53 / 0.54 s | PASS via holding line |
| Typed, buffering proxy | Slow first Live round (over 2 s) | 5.41 s | 5.26 s | -145 ms | 0.53 / 0.54 s | PASS via holding line |
| Typed, no browser | Instant (pre-answered) | 0.14 s | 0.15 s | +5 ms | 0.14 / 0.15 s | PASS |
| Typed, no browser | Reply to the assistant's question | 1.75 s | 1.77 s | +12 ms | 0.54 / 0.54 s | PASS (over 1.5 s target) |
| Typed, no browser | Plain new question | 2.93 s | 3.05 s | +120 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Checked question (price, date, condition) | 2.90 s | 2.86 s | -34 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Slow first Live round (over 2 s) | 5.39 s | 5.30 s | -84 ms | 0.55 / 0.55 s | PASS via holding line |
| Voice, converseWithAgent | Instant (pre-answered) | 0.99 s | 0.98 s | -11 ms | 0.99 / 0.98 s | PASS |
| Voice, converseWithAgent | Reply to the assistant's question | 6.90 s | 6.58 s | -321 ms | 1.00 / 1.01 s | FAIL (no holding line within 1 s) |
| Voice, converseWithAgent | Plain new question | 7.25 s | 6.36 s | -892 ms | 1.00 / 1.01 s | FAIL (no holding line within 1 s) |
| Voice, converseWithAgent | Checked question (price, date, condition) | 5.53 s | 5.07 s | -468 ms | 1.01 / 0.99 s | PASS via holding line |
| Voice, Live | Instant (pre-answered) | 1.45 s | 1.47 s | +13 ms | 1.45 / 1.47 s | FAIL (instant over 1 s) |
| Voice, Live | Reply to the assistant's question | 1.36 s | 1.50 s | +142 ms | 1.36 / 1.50 s | PASS (over 1.5 s target) |
| Voice, Live | Plain new question | 2.29 s | 2.42 s | +131 ms | 1.90 / 2.06 s | FAIL (no holding line within 1 s) |
| Voice, Live | Checked question (price, date, condition) | 2.26 s | 2.18 s | -76 ms | 1.90 / 1.99 s | FAIL (no holding line within 1 s) |
| Voice, Live | Slow first Live round (over 2 s) | 5.28 s | 4.89 s | -383 ms | 2.06 / 2.15 s | FAIL (no holding line within 1 s) |

Reading: apart from F9, no row moves outside run-to-run noise (the same row moves by up to about 0.4 s between runs; three build six runs were taken). The converseWithAgent first response sits at 0.99 to 1.01 s in every run, base included, so it passes or fails the 1 s line by chance. Typed checked answers do not reach the 2 s answer gate at any commit; they pass only because the holding line arrives in about 0.5 s.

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

**GO for build six at 3863e8b** (2026.12.15v0.12), on this evidence: every gate passes, all eight browser suites and the kill-switch test pass, the snapshots match the reviewed baselines, and all 104 cross-audience scenario checks pass with the production capability list. Both HIGH findings (F1, F2) and the MEDIUM next-step rule (F3) are fixed and re-proved. Build six makes no reply path materially slower (F9 is the one small, consistent drift).

Conditions before TDR goes live on 17/12:

1. **Speed (F4), owner decision.** Live voice misses the hard gate: instant replies 1.47 s (gate 1 s) and holding line 1.99 to 2.15 s (gate 1 s). This was true before build six too, and these are bench estimates. If the gate is applied to go-live as written, Live voice should be measured on Dev before it is offered to TDR visitors, or switched off for TDR until it passes. Typed chat passes every speed gate (instant 0.18 s; holding line 0.53 s).
2. **Embed code (F6).** TDR re-copies the embed code from the console, or phone visitors do not get the full-screen chat and the live launcher logo.
3. **Tags (F5).** Push the annotated version tags (2026.12.15v0.2 to v0.13) from a machine that can, before CI and packaging.
4. **ICO line (F8).** Paul confirms "Detent GTM OS Ltd" and ZC321666 against Companies House and the ICO register.

Still not tested here: Safari and real phones, real model answers and real latency, Live voice end to end, deployment and help publication (section 6).
