# Build six QA: Detent Engage

QA report for build six on `claude/build6-int` / `claude/build6-rc-int`, for TDR Bridal going live on 17/12/2026. Written by the QA agent for the coordinator, the auditor and Paul.

## Verdict

**GO for build six at `claude/build6-rc-int` beaefd6 (2026.12.15v0.51)**, which is the final release candidate 920efc8 (v0.50) plus the visitor date-words delta (v0.51). The conditions and open items are in section 7.

What GO rests on:
- On 920efc8, every gate passes, and every browser suite ran twice with no failures. Widget branding ran five times with no failures.
- All QA scripts pass: scenarios 119/119, voice journey 42/42, and the Move booking switch 58/58.
- On beaefd6, the agreed delta checks pass.
- Every HIGH and MEDIUM finding is fixed and re-proved, except speed (F4). F4 is partly fixed, and Paul has accepted the remaining 0.04 to 0.10 s over the 1 s voice gate at p95.

| | Commit |
|---|---|
| Baseline (before build six) | `3e6eab9` (2026.12.11v0.1) |
| First merged build | `18bbfbb` (v0.5), harness fix `4732b3e` (v0.7) |
| Earlier GO candidate | `3863e8b` (v0.12) |
| Combined RC | `aa11d4f` (v0.43), polish `d6c580d` (v0.49) |
| Final RC | `920efc8` (v0.50) |
| Final RC plus delta | `beaefd6` (v0.51) |

Environment:
- Cloud container: 4 CPU, Node 24.22.3, pnpm 11.25.0, and Chromium through the pre-installed Playwright.
- SQLite local store and the provider stub. No model calls were made. An outbound-request probe confirmed that the voice scripts never reach OpenAI.
- WebKit/Safari is not installed.

## 1. How each audience was tested

- **Customer console:** the TDR demo workspace owner signs in through `/login`. The owner uses Assistant settings, Enquiry setup (pace and next-step messages), Calendar (Move booking switch), Leads, Knowledge and the assistant switch, all against the real API.
- **Staff console:** a staff owner opens the same customer at `/admin/customers/<id>`. The sideways-scroll check covers 32 customer sections at 1360 and 390 wide. The Staff controls card is checked, along with read-only settings and API refusals.
- **Website visitor:** a host page on a second origin carries the embed code. It runs at 390x844 and 375x667 (phone, touch) and 1280x800 (desktop), once with the new embed code and once with code copied before build six. Every visitor API response is also read directly.

QA scripts are on the `claude/build6-qa` branch:
- `qa/build6-scenarios.mjs`: the three audiences, run with the production `ENGAGE_CAPABILITIES` list.
- `qa/build6-voice.mjs`: the voice journey with Chromium's fake microphone.
- `qa/build6-moveswitch.mjs`: the Move booking switch, the stale-tab case and the staff sweep.

## 2. Gate results

Times are wall-clock seconds. Base is 3e6eab9.

| Gate | Base 3e6eab9 | 3863e8b | aa11d4f | 920efc8 (final) |
|---|---|---|---|---|
| lint, typecheck | pass | pass | pass | pass (5, 13) |
| `pnpm test` | 1690/1690 | 1747/1747 | 1772/1772 | 1771/1771 (652) [1] |
| `test:workflows` | pass | pass | pass | pass (19) |
| build | pass | pass | pass | pass (3) |
| persona (256), model-input plain / book_actively / helpful_first | identical | identical | identical | identical |
| seller-eval (simulated) | style 67% to 97%, facts 100% | same | same | same |
| kill-switch browser test | not run | pass | 42/42 x2 | 55/55 x2 |
| e2e next-step console | n/a | 69/69 | 69/69 x2 | 69/69 x2 |
| e2e widget layout | 642/642 | 710/710 | 731/731 x2 | 731/731 x2 |
| e2e portal | 456/456 | 456/456 | 456/456 x2 | 457/457 x2 |
| e2e staff | 589/589 | 589/589 | 589/589 x2 | 649/649 x2 |
| e2e a11y | 27/27 | 32/32 | 32/32 x2 | 32/32 x2 |
| e2e features | 212/212 | 212/212 | 237/237 x2 | 247/247 x2 |
| e2e select | 169/169 | 169/169 | 169/169 x2 | 169/169 x2 |
| e2e widget branding | 32/32 | 84/84 | 84/84 x2 | 84/84 x5 |
| QA scenarios | n/a | 104/104 | 117/119 (F11) | 119/119 |
| QA voice journey | n/a | 30/33 (F10) | 42/42 | 42/42 |
| QA Move booking switch | n/a | n/a | 46/46 | 58/58 |

[1] One fewer unit test than aa11d4f, checked: the v0.21 revert removed five tests and S1 added four.

**v0.51 delta on beaefd6:**
- `test:workflows` passes, including the four new customer-ui date-words checks.
- e2e widget layout passes 731/731 twice.
- QA scenarios pass 107/107. These are the visitor and console checks; the console screenshot sweep runs only with screenshots on.

Every e2e failure seen on any run is listed in section 3, even where it did not happen again. On aa11d4f and 920efc8 there were none.

## 3. Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| F1 | HIGH | `test:workflows` failed at 18bbfbb: workspace-navigation "ICO_NUMBER is not defined" and customer-ui "useNextStepMessages is not defined". | Fixed 4732b3e |
| F2 | HIGH | Knowledge source titles reached visitors in the "go back to an earlier topic" offer, e.g. "...or shall we go back to QA-Sentinel alterations price list.pdf?". | Fixed 4d49424. The sentinel title has been clean ever since |
| F3 | MEDIUM | A spoken next-step message only fired when the knowledge could answer (chatWithAgent/entry.ts:975). | Fixed 4d49424. All six spoken TDR cases pass |
| F4 | MEDIUM | Live voice speed: see section 4. | Partly fixed. Remaining p95 overrun accepted by Paul, with a Dev trial of 500 ms silence |
| F5 | LOW | No 2026.12.15 version tags are on origin. Tag pushes are cut off by this environment's git proxy; branch pushes work. QA commits carry local tags v0.6, v0.11, v0.13 to v0.15 and v0.90 to v0.95. | Open. **Recommendation:** push every annotated tag from a machine with tag rights before CI and packaging, then run `node scripts/commit-version.mjs` on the release commit |
| F6 | LOW | Old embed code does not give full screen on a phone. | Closed: TDR is a first install with no old code |
| F7 | LOW | At bd93c41, e2e-features failed once with exactly: "FAIL the window says the time has just been taken (no message)". The window stayed open with no message within 15 s, and the server-side no-double-booking check passed in the same run. | Fixed by F7-R (v0.40). Passed in all 6 later runs |
| F8 | LOW | The ICO line needed checking. | Closed: Paul confirmed "Detent GTM OS Ltd", ZC321666 |
| F9 | LOW | Live voice first response drifted about 0.1 s in the 3863e8b-era runs. | Superseded by the speed work (section 4) |
| F10 | MEDIUM | "End voice" was a 71x16 px text link. | Fixed: full-width 44 px brand-colour button. Send now is 44 px |
| F11 | MEDIUM | The staff view of Enquiry setup scrolled sideways: 24 px at 1360, and the page laid out 442 px wide at 390. This predates build six. | Fixed v0.48. No sideways scroll on 32 sections at either width, and e2e-staff now checks this |
| N1 | (auditor) | A stale tab could still offer Move booking after the switch went off. | Fixed. QA two-tab check passes at 1360 and 390 |

**Reads badly or could be better, each fixed or with a recommendation:**
- **Voice notice "Provider account retention settings apply.":** removed at Paul's decision. Fixed.
- **Move booking switch said "Saved." twice:** fixed. The reason now links to the switch, the switch is the console toggle with a 44 px label, and dates are shown in words beside every native date field (console v0.47, visitor v0.51).
- **Native date fields follow the browser's language, not the page.** A UK user with an English (United States) browser sees 12/22/2026. The words beside the field remove the ambiguity, so this is closed. The e2e suites now start Chromium in UK English.
- **Switch-off timing with a chat open, re-timed on 920efc8 with a 390x844 phone:**
  - The open typed chat said "Sorry, this chat has been switched off." after 13.2 s, which matches the builder's ~15 s.
  - Separate pages with only the launcher showing lost it after 43.2 s, with new and old code alike. That is within the 60 s specification, but slower than the 15 to 20 s the builder measured.
  - **Recommendation:** time it once on Dev with a stopwatch: open the site in two tabs, one with the chat open, switch the assistant off, and note both times. Treat anything over 60 s as a defect.
- **Checked Live voice answers:** p95 is 2.37 s on 920efc8, against Paul's acceptance of about 2.3 s. Each is behind a holding line heard by 1.04 s. **Recommendation:** include this row in the Dev measurement below.

## 4. Speed

Bench: `scripts/latency-bench.ts`, 20 samples per row, default timing profile. Provider calls are replayed with assumed delays, so these are estimates until measured on Dev.

Gate: instant replies under 1 s; checked answers under 2 s, or a holding line within 1 s. Paul's decisions: start-up under 4 s; 650 ms silence kept, with "first heard" just over 1 s accepted pending the 500 ms trial; checked voice answers about 2.3 s behind the holding line accepted.

**Live voice, first heard p95 (instant row: answer):**

| Reply type | Base 3e6eab9 | 3863e8b | aa11d4f | 920efc8 |
|---|---|---|---|---|
| Instant | 1.45 s | 1.47 s | 1.12 s | 1.08 s (gate 1 s) |
| Reply to the assistant's question | 1.36 s | 1.50 s | 1.20 s | 1.06 s |
| Plain new question | 1.90 s | 2.06 s | 1.09 s | 1.10 s |
| Checked question | 1.90 s | 1.99 s | 0.98 s | 1.04 s (answer 2.37 s) |
| Slow first round | 2.06 s | 2.15 s | 1.17 s | 1.07 s |
| Start-up to ready / greeting heard | n/a | n/a | 2.11 / 3.38 s | 2.16 / 3.37 s (gate 4 s) PASS |

**Full table, base against 920efc8:**

| Path | Reply type | Answer p95 base | Answer p95 920efc8 | Change | First response p95 base / 920efc8 | Gate (920efc8) |
|---|---|---|---|---|---|---|
| Typed, Chromium | Instant | 0.17 s | 0.19 s | +22 ms | 0.17 / 0.19 s | PASS |
| Typed, Chromium | Reply to the assistant's question | 1.48 s | 1.70 s | +215 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, Chromium | Plain new question | 2.88 s | 3.07 s | +190 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, Chromium | Checked question | 3.07 s | 2.94 s | -135 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, Chromium | Slow first Live round | 5.34 s | 5.31 s | -32 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, buffering proxy | Instant | 0.18 s | 0.15 s | -23 ms | 0.18 / 0.15 s | PASS |
| Typed, buffering proxy | Reply to the assistant's question | 1.66 s | 1.73 s | +73 ms | 0.52 / 0.52 s | PASS (over 1.5 s target) |
| Typed, buffering proxy | Plain new question | 3.01 s | 2.97 s | -36 ms | 0.53 / 0.53 s | PASS via holding line |
| Typed, buffering proxy | Checked question | 3.22 s | 3.10 s | -123 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, buffering proxy | Slow first Live round | 5.41 s | 5.95 s | +538 ms | 0.53 / 0.52 s | PASS via holding line |
| Typed, no browser | Instant | 0.14 s | 0.14 s | -5 ms | 0.14 / 0.14 s | PASS |
| Typed, no browser | Reply to the assistant's question | 1.75 s | 1.71 s | -41 ms | 0.54 / 0.54 s | PASS (over 1.5 s target) |
| Typed, no browser | Plain new question | 2.93 s | 3.01 s | +76 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Checked question | 2.90 s | 2.93 s | +39 ms | 0.54 / 0.54 s | PASS via holding line |
| Typed, no browser | Slow first Live round | 5.39 s | 5.23 s | -156 ms | 0.55 / 0.54 s | PASS via holding line |
| Voice, converseWithAgent | Instant | 0.99 s | 0.92 s | -75 ms | 0.99 / 0.92 s | PASS |
| Voice, converseWithAgent | Reply to the assistant's question | 6.90 s | 7.10 s | +203 ms | 1.00 / 0.99 s | PASS via holding line |
| Voice, converseWithAgent | Plain new question | 7.25 s | 7.11 s | -140 ms | 1.00 / 0.97 s | PASS via holding line |
| Voice, converseWithAgent | Checked question | 5.53 s | 5.47 s | -59 ms | 1.01 / 0.98 s | PASS via holding line |
| Voice, Live | Instant | 1.45 s | 1.08 s | -373 ms | 1.45 / 1.08 s | Over 1 s (accepted) |
| Voice, Live | Reply to the assistant's question | 1.36 s | 1.37 s | +9 ms | 1.36 / 1.06 s | PASS |
| Voice, Live | Plain new question | 2.29 s | 2.22 s | -68 ms | 1.90 / 1.10 s | Holding line 0.10 s over (accepted) |
| Voice, Live | Checked question | 2.26 s | 2.37 s | +111 ms | 1.90 / 1.04 s | Holding line 0.04 s over (accepted) |
| Voice, Live | Slow first Live round | 5.28 s | 5.00 s | -283 ms | 2.06 / 1.07 s | Holding line 0.07 s over (accepted) |

**Reading the table:**
- Typed chat meets every gate. Instant replies take 0.14 to 0.19 s, and the holding line arrives in 0.52 to 0.54 s. Typed rows move by up to about 0.5 s between runs of the same code, so the +0.2 to +0.5 s rows are within noise. Every typed checked answer passes only because the holding line arrives within 1 s.
- Live voice is roughly twice as fast as at base for the first thing heard. It still sits 0.04 to 0.10 s over 1 s at p95; p50 is 0.82 to 0.94 s.
- On converseWithAgent the first response sits on the 1 s line in every run, base included.

## 5. Parity matrix (new or changed settings)

| Setting | Customer edits it | Staff see it | Visitor experiences | Proved by |
|---|---|---|---|---|
| Pace (Helpful first / Book actively) | Enquiry setup, pace setting | Same screen, read from the customer | Helpful first: no qualifying question until buying intent, one booking offer, booking always served. Book actively: unchanged | Scenarios; model-input per pace; unit tests; e2e next-step |
| Existing workspace pace | none saved | Book actively | Exactly as before build six | Plain model-input and persona identical, apart from F2 topic names |
| Next-step messages | Enquiry setup list and editor | Same list | Word for word as their own bubble after the answer, with clickable links; spoken version has no address | Scenarios (six TDR messages, typed and spoken, including when knowledge cannot answer; once per chat; 3-turn gap); e2e next-step |
| Banner, banner text, background and text colours | Assistant settings with preview | Same fields read back | Banner fill, background and text in the widget | Scenarios; e2e branding x5 |
| Launcher logo | Assistant settings | Same | Logo left of "Chat", 22 px tall | Scenarios |
| Voice button and End voice | Voice on | Same | "Start voice conversation" full width, 44 px; End voice full width, 44 px, brand colour; Send now 44 px | Voice journey, 3 screens |
| Knowledge sources | Knowledge page lists them | Same | Never shown in any response, offer or screen | Scenarios (sentinel title) |
| Phone full screen and close X | Embed code | n/a | Under 700 px wide: full screen, launcher hidden, page stops scrolling, X 44x44 top right | Scenarios |
| Privacy notice | n/a | Console footer shows ICO | ICO line "Detent GTM OS Ltd ... ZC321666"; voice notice without the retention line; no em dash | Scenarios; voice journey |
| Move booking switch | Calendar, Moving bookings (owner and admins) | Read-only on Calendar and in Staff controls; staff change refused | (team-facing) Off: Move booking hidden on Calendar and leads with the reason and a link; API refuses; stale tab shows the reason | Switch script 58/58; e2e features x2 |
| Dates in words | Every console date field; visitor forms (v0.51) | Same | Visitor date fields show UK words under the box | Switch script; customer-ui (v0.51) |
| Assistant switch (re-checked) | Dashboard / Embed | Dashboard shows "switched off" | Launcher hidden; open chat told; voice call ended within 5 s; chat refused | kill-switch browser test x2; scenarios; voice journey |

## 6. Not verified here, with the exact check needed

1. **Safari and real iPhone (iOS 17 or later):**
   - Open the TDR site and tap Chat. Confirm the chat fills the screen, the X is reachable top right, and the page behind does not scroll. iOS can ignore `overflow: hidden`.
   - Tap the question box. Confirm the keyboard does not cover it.
   - Rotate the phone. Confirm the chat recovers.
   - Start voice. Confirm the microphone prompt, "Listening", End voice, and that speaking over the assistant stops it at once.
2. **Real Android phone in Chrome:** the same steps as the iPhone, plus the native date field's own format on a UK device.
3. **Real model answers and latency on Dev (TDR workspace), ten turns each:**
   - Typed instant, checked and plain questions.
   - Live voice: instant, plain and checked questions, plus start-up.
   - Read `AgentUsage.voice_timing` and the console speed panel.
   - Pass marks: instant under 1 s; first heard under 1 s (with `LIVE_VOICE_SILENCE_MS=500` trialled); checked answer about 2.3 s or less; start-up under 4 s.
4. **Barge-in on a real device:** while a holding or reply clip plays, speak. Then:
   - Check that `data-voice-clip` clears and a `detent:voice-clip` event with state "interrupted" fires within 0.2 s.
   - Check that the holding line is never repeated in that conversation.
5. **Every TDR next-step message on Dev with the real model:**
   - Typed and spoken: the six triggers from `server/content/tdr-next-step-messages.json`.
   - Confirm the text is word for word and the links open the right TDR pages.
   - Confirm the spoken version reads no address.
6. **Switch-off timing on Dev:** use two tabs, one with the chat open. Switch off, then note when the open chat says it is switched off and when the other tab's launcher goes. Both must be 60 s or less.
7. **Deployment and help publication:** confirm the published Ask Detent help refresh on Dev, as `AGENTS.md` requires.

## 7. Conditions and open items before TDR goes live on 17/12

1. **F4, accepted:** run the Dev measurement in section 6, item 3, with the 500 ms silence trial, and record it.
2. **F5:** push the annotated version tags from a machine with tag rights.
3. Run section 6, items 1, 3, 5 and 6, on Dev with a real phone before visitors are let in. Items 2, 4 and 7 should follow.
