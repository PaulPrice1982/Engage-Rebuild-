# Detent Engage v0.7 RC2: independent release audit

| | |
|---|---|
| Auditor | Independent release auditor (does not build or merge) |
| Branch | `claude/v07-rc2-audit` (this report only) |
| Candidate | _to be filled when the parent sends the RC2 commit on `claude/v07-rc2`_ |
| Status | **Phase 1: checklist prepared. Audit not started.** |
| Verdict | _pending_ |

Rules for this audit: an assembler's report or a commit message is not evidence. Every Blocker and High below is checked against the candidate by a test run, a code read at a named line, or a browser step. Provider stub only, never a real key. Results go in the "Result" column as PASS, FAIL, ACCEPTED (with the reason and who accepted it) or NOT CHECKED (with why).

## Sources

| Source | Where | Fetched |
|---|---|---|
| Product owner day-one requirements | Parent brief (section A below) | Yes |
| Scope audit | `origin/claude/v07-scope-audit:docs/v07-SCOPE-AUDIT.md` (3882a0e) | Yes |
| Live path review | `origin/claude/v07-review-live:docs/reviews/REVIEW-LIVE.md` (539f91d) | Yes |
| Booking review | `origin/claude/v07-review-booking:docs/reviews/REVIEW-BOOKING.md` (3d1dac2) | Yes |
| Staff console review | `origin/claude/v07-review-staff:docs/reviews/REVIEW-STAFF.md` (0601a8d) | Yes |
| Security review | `origin/claude/v07-security:docs/SECURITY-REVIEW-v07.md` (182b53d) | Yes |
| Accessibility review | `claude/v07-review-a11y` | **Branch not on origin at 07/12/2026. Re-fetch in phase 2.** |
| Handover review | `claude/v07-review-handover` | **Branch not on origin. Re-fetch in phase 2.** |
| QA journeys | `origin/claude/v07-fix-qa:docs/v07-QA-JOURNEYS.md` | **Branch exists (6c01fd2) but the file does not. Re-fetch in phase 2.** |
| Engineering rules | `AGENTS.md`, `CLAUDE.md` (points to AGENTS.md), `docs/COMMIT_VERSIONS.md` | Yes |

## Phase 2 gate run (record exact counts)

| Step | Command | Result |
|---|---|---|
| G1 Clean checkout | `git checkout --detach <sha>`; `git status --porcelain` empty; `git clean -ndx` shows no tracked build output | |
| G2 Install | `pnpm install --frozen-lockfile` (never `--no-optional`) | |
| G3 Lint | `pnpm lint` | |
| G4 Typecheck | `pnpm typecheck` | |
| G5 Build | `pnpm build` | |
| G6 Workflows | `node scripts/test-workflows.mjs` | |
| G7 Unit/integration | `pnpm test`: pass / fail / cancelled. Baseline at cb043be: 940 / 1 / 10 (flaky `kill.test.ts` C1; cancellations in `mode-switch`, `answer-streaming`, voice clip player). Any new failure is a Blocker unless proven flaky by 3 isolated reruns | |
| G8 SQL tests | `pnpm test:sql` if a SQL Server is reachable; otherwise NOT CHECKED with reason | |
| G9 Kill switch browser | `pnpm test:kill-browser` | |
| G10 GitHub checks | `gh api repos/PaulPrice1982/Engage-Rebuild-/commits/<sha>/check-runs` for the candidate (draft PR #1, head `claude/v07-rc2`). Record every check run; the SQL Server job in "Build and validate Engage" must succeed. **A failed SQL Server job is a NO-GO.** Read only: no comment, merge or change to the PR | |

## A. Product owner day-one requirements (bridal retailer)

All three surfaces must agree with the backend: W = visitor widget, C = customer Command Centre (portal), S = Detent staff console, B = backend.

| # | Requirement | Sev if missing | How I will verify | Result |
|---|---|---|---|---|
| A1 | Typed chat and ChatGPT Live voice, **OpenAI only** | Blocker | Code: no non-OpenAI provider reachable on the visitor path for this workspace (grep `elevenlabs`, `anthropic`, provider selection in `chatWithAgent`, `live-voice.ts`). Browser: widget at 390px, typed turn and voice start against the provider stub | |
| A2 | Appointment bookings and callbacks | Blocker | Tests `e2e-booking.test.ts`, callback suites. Browser: book and callback end to end on the stub; row appears in C and S | |
| A3 | Customer chooses "Book into our Outlook diary" or "Enquiry form only" | Blocker | Browser C: both options present with exactly this wording; saving each changes widget behaviour. Code: `booking-method.ts`, `calendar.ts` `LIVE_BOOKING_IMPLEMENTED`. If Outlook diary is offered, B1/B2 below must be fixed; if not offered it must be explicitly accepted by the product owner | |
| A4 | Enquiry form in conversation: assistant never asks what the form asks (text **and** voice) | Blocker | Code: `form-details.ts` contact rule, `live-chat.ts` `formReply`, voice instructions when a form is shown. Test with fields named in the form. Browser: open form, type, check no question for name/email/phone | |
| A5 | Handovers held in DB, visible in C, emailed to nominated **confirmed** addresses with a human-like brief, conversation history and (bookings) prospect details | Blocker | Code: `handoff-summary.ts` content and recipient verification; LEAD-05 test changed. Capture the stub SMTP email body. Browser C: handover visible with transcript; unconfirmed address receives nothing | |
| A6 | Conversation flows with step types; instant replies return to the flow | High | Code: designer step types, `live-chat.ts` route resume after instant reply. Browser: trigger instant reply mid-flow, next turn continues the step | |
| A7 | Best-seller persona | High | Code: persona block in `live-brain.ts` `buildInstructions` for text and voice. Probe: build instructions with persona fields and confirm they appear | |
| A8 | Safeguarding replies not billable | High | Test `commercial.test.ts` "only replies the assistant generated"; code `billing.ts` `billableReply` covers voice safeguarding too | |
| A9 | No hard limit for genuine visitors | Blocker | Code: `chat-admission.ts`, `converseWithAgent` copy, 60-message cap, 15-minute voice cap, 20/min. Each must be removed, raised for this customer, or turned into abuse-only controls; help article must match | |
| A10 | Commerce, Detent Actions, proactive messages, live handover, Stripe **off and invisible** to the customer | Blocker | Browser C: menus absent. Code: server-side capability checks in manage functions, `proactiveForWidget`, `registerDetentActionTools`, live handover decision. Help library gated. Widget config carries no proactive payload; "Talk to a person" hidden | |
| A11 | Kill switch (customer and Detent) hides the widget | Blocker | `kill.test.ts`, `test:kill-browser`. Browser: flip each switch, widget gone within ~20s; `visitorLive` and proactive gated | |
| A12 | Three persona views agree with backend | High | Browser: same booking/handover/limit/switch state shown identically in W, C, S | |

## B. Blockers from the reviews

| ID | Source | Finding | How I will verify | Result |
|---|---|---|---|---|
| B-1 | Scope 1, Live F2 | Persona, instructions, tone, sector rules never reach Live text or voice | Code read `live-brain.ts` `buildInstructions` and both callers; run/inspect a test that asserts `agent_instructions` and tone appear in the built prompt for text and voice | |
| B-2 | Scope 4, Live F1 | Facts reach Live as `[object Object]`; contact facts dropped | Test that calls `factsContext` then `buildInstructions` and asserts no `[object Object]` and contact facts present; grep all three call sites | |
| B-3 | Scope 3, Live F3 | Live voice stores spoken card numbers | Code: `runtime/live-voice.ts` `saveVisitor`/`preview` scrub. Test with a Luhn-valid number in a voice transcript | |
| B-4 | Scope 3, Live F4 | Live voice skips safeguarding, minors, policy, stop | Code: guard on each voice transcript, safeguarding/policy rules in voice prompt. Blocker because voice is day-one scope | |
| B-5 | Scope 5, Booking B1 | Appointments never book into Outlook | Code `calendar.ts:9`, `calendarBooking` 503 path. Either fixed with tests, or "Book into our Outlook diary" means callbacks only and the product owner has accepted that in writing | |
| B-6 | Booking B2 | Engage-confirmed appointments and Outlook callbacks double book | Code: availability merges both sources, or Calendar page confirm disabled for Outlook workspaces. Test | |
| B-7 | Scope 5, 16 | 500/day, 20/min, 60/conversation hard 429s | See A9 | |
| B-8 | Scope leak table | Day-one-off features visible/usable by customer | See A10 | |
| B-9 | Staff 1, Security 2 | Daily maintenance and retention Dev-only | Code `daily-maintenance.ts`, `retention.ts`: explicit `ENGAGE_RETENTION`/maintenance switch, ledger required. Confirm billing summaries and allowance alerts also run in production or are explicitly accepted | |
| B-10 | Staff 2 | Mid-month discount end splits allowance and overbills | Code `billing.ts:329-351`; test with a discount ending mid-month asserting no overage under allowance | |

## C. Highs from the reviews

| ID | Source | Finding | How I will verify | Result |
|---|---|---|---|---|
| H-1 | Scope 2 | Best-seller capture does not exist | See A7. Accept only with product owner sign-off | |
| H-2 | Scope 7, 16 | 15-minute voice cut with no warning; client 5-minute path | Code `shared/live-voice.ts:4`, `src/lib/liveVoice.js` timers agree; warning before cut; help mentions it | |
| H-3 | Scope 7 | Handover email: no contact details, no transcript, no confirmed addresses, no retry | See A5; Booking M6 retry | |
| H-4 | Scope 6, 9 | Voice asks for contact details with form open; "call me" opens slot form when booking off; Live not told form sent | See A4; code `live-chat.ts` `CALLBACK_WORDS`, form-sent event into session | |
| H-5 | Scope 11, Live F7 | Flows advisory; instant replies never return | See A6 | |
| H-6 | Scope 12 | Voice capacity 30/2 behind global lock and unindexed lease scan; no cap on text sockets | Code `voice-capacity.ts`, `runtime/live-voice.ts:99-109`; check bridal limits. Accept with numbers if unchanged | |
| H-7 | Scope 13, Staff 3, Sec 5 | Owner-only billing controls open to administrators; missing `staff_role` reads as owner | Code `manageBilling` `requireStaffRole('owner')`; `security.test.ts` test | |
| H-8 | Scope 14 | Live voice minutes lost on crash; Live text no cost record; realtime rate unpriced | Code read; accept if documented | |
| H-9 | Live F5 | Dropped text socket gives failed reply | Code `live-text.ts:27,46` reconnect and retry once | |
| H-10 | Live F6 | Live misses turns it did not answer; voice starts with no history | Code `live-text.ts:45-53`, `runtime/live-voice.ts:315` | |
| H-11 | Live F8 | Booking buttons vanish next turn; callback form becomes appointment form | Code `live-chat.ts:47,108-113`, `WidgetChat.jsx:273,522-525`; browser step | |
| H-12 | Live F9 | `record_details` files wrong facts into the form | Code `live-brain.ts:122-129`; test | |
| H-13 | Live F10 | "Answer only" guard mode ignored by Live | Code `live-chat.ts` checks guard mode | |
| H-14 | Booking H1 | No reconciliation of unknown reservations; no Graph retry on 429/5xx | Code `callback-calendar.ts`; scheduled job | |
| H-15 | Booking H2 | Outlook refresh failure silently turns booking off | Code: alert/visible status in C and S | |
| H-16 | Booking H3 | Form offers only 12 earliest slots on one day | Code slot list spans days; browser | |
| H-17 | Staff 4 | Purge deletes staff audit rows and breaks chain | Code `runtime/retention.ts:16` excludes `StaffAuditEvent`; purge audited | |
| H-18 | Staff 5 | Same as A10 | | |
| H-19 | Staff 6, Sec accepted | GDPR export misses personal-data tables | Code `customer-export.ts` `EXPORT_PARTS`; accepted in security review with 30-day follow-up, so ACCEPTED unless changed | |
| H-20 | Security 1 | Zip bomb in spreadsheet/Word upload | `security.test.ts` passes on candidate; code cap 60 MB / 100 sheets still present | |
| H-21 | a11y, handover, QA | Blockers and Highs from those reviews | Fetch in phase 2 and add rows | |

Security Mediums 3 to 10 were fixed on `claude/v07-security`. I will confirm the branch is merged into RC2 by checking `tests/server/security.test.ts` exists and passes, and spot-check fixes 3 (`app.ts` login limit), 4 (`content-send.ts` caps) and 6 (`team-access.ts`).

## D. SQL Server

| ID | Check | How | Result |
|---|---|---|---|
| D1 | Production runs only `database/001-initial.sql` | Read `scripts/migrate.ts`: executes 001 only | |
| D2 | 001 is generated from `server/schemas` and current | Run `node scripts/generate-schema.mjs` into a temp copy and `diff` against committed 001 (restore file after) | |
| D3 | Every schema has its table in 001 | Script: each `server/schemas/*.jsonc` name has `CREATE TABLE [engage].[Name]` | |
| D4 | `deploy/dev-schema-review.json` hashes match | `sourceSchemaSha256` equals SHA-256 of 001 as `dev-schema-review.mjs` computes it; run `tests/sql/dev-upgrade.test.ts` logic or the review function directly | |
| D5 | Migrations listed in order 016, 018, 022 (and later) | `REVIEWED_MIGRATIONS` in `server/runtime/dev-schema-review.mjs`, `deploy/Apply-Dev-Voice.ps1` file list and `tests/sql/dev-upgrade.test.ts` all list the same files in ascending order; every listed file exists. Base has 002 to 016 only, so 018 and 022 must arrive in RC2 | |
| D6 | New tables in migrations are also in 001 and in the migration's `tables` list | Cross-check | |

## E. Engineering rules and release hygiene

| ID | Rule | How | Result |
|---|---|---|---|
| E1 | No secrets in the diff | `git diff <base>..<sha>` grep for `sk-`, `-----BEGIN`, `password=`, `AccountKey`, `.env` files; `node scripts/supply-chain-check.mjs` secret scan. Never print matches in full | |
| E2 | No build output, `node_modules`, `tsbuildinfo`, `dist`, `exports/`, `local/engage.env` tracked | `git ls-files` grep | |
| E3 | Help JSON parses and is CRLF | `JSON.parse`; count `\r\n` vs bare `\n`. Note: base `engage-help.json` is LF today, so CRLF must be introduced in RC2 or the rule waived | |
| E4 | Help updated for every user-visible change | Diff help vs changed UI; check scope 14 gaps (handover email, enquiry form, voice limit, conversation limit) and that off features are not served by Ask Detent | |
| E5 | No em dashes in user-facing text; UK English | Grep U+2014 (em dash) in `src`, `server/content`, `public`, email templates; grep `authoriz`, `Unauthorized` in visible strings. Scope listed 4 in the widget | |
| E6 | One test file per CI gate | Each new gate in `scripts/test-workflows.mjs` / `build.yml` maps to one test file | |
| E7 | 0.0.0.0 bind | `server/index.ts` default host `0.0.0.0` unless `HOST` set. Conflict to flag: security checklist item 8 says the API must listen on 127.0.0.1 behind IIS | |
| E8 | `SET LOCAL` for Postgres | Grep for any Postgres path; security review found none, so N/A unless RC2 adds one | |
| E9 | No leftover debug code | Grep diff for `console.log(` in new server/src code, `debugger`, `.only(`, `TODO remove`, `test.skip` added | |
| E10 | Version notes accurate | Commit message Summary/Changes/Validation per `docs/COMMIT_VERSIONS.md`; claims match my gate results | |
| E11 | All DB access via `server/runtime/store.ts` | Grep new code for direct `mssql`/`better-sqlite3` imports | |

## F. Browser smoke (Playwright, pre-installed Chromium, provider stub)

| ID | Surface | Step | Result |
|---|---|---|---|
| F1 | W at 390x844 | Open widget, ask a product question, get an answer | |
| F2 | W | Book (or enquire when Enquiry form only); confirm wording is honest about confirmation | |
| F3 | W | Callback request | |
| F4 | W | Mid-flow instant reply, then confirm next turn returns to the flow step | |
| F5 | W | With form open, assistant does not ask for name, email or phone | |
| F6 | W | No "Talk to a person", no shop, no proactive pop-up | |
| F7 | C | Booking method choice; handover list shows the F2/F3 items with transcript; off-feature menus absent | |
| F8 | S | Same items visible; customer kill switch and Detent kill switch each hide the widget | |
| F9 | All | Screenshots saved under the scratchpad, not committed | |

## Findings

_Phase 2._

## Accepted items the product owner must know

_Phase 2._
