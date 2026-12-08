# v0.7 local integration (claude/v07-local-int)

Pre-merge of the locally built v0.7 streams for release candidate 2. The branch starts from `claude/v07-cloud-base` (cb043be). The coordinator marked **522a828** as the final code head at 23:28 UTC on 07/12/2026. This document is the only commit after it, and it changes no code.

Every merge is a `--no-ff` merge commit. There were no rebases or force-pushes and no tags, because the brief forbids tags even though AGENTS.md asks for version tags. The commit trailer uses this session's own URL (session_01DiPoYosbi4WFxisUC9G8vd), not the coordinator's.

## Final validation at 522a828

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | ok |
| `pnpm lint` | 0 errors |
| `pnpm typecheck` | 0 errors |
| `pnpm build` (then `rm -rf dist`) | ok |
| `pnpm test` | 1039 tests: 1029 pass, 0 fail, 10 cancelled. All 10 are known Node 22 noise: answer-streaming 2, mode-switch 4, voice-streaming 4 |
| `node scripts/test-workflows.mjs` | ok |
| UI gates | spec31-ui 317, customer-ui pass, workspace-navigation 183 |
| Browser runs (pre-installed Chromium, local SQLite and provider stub) | e2e-booking.mjs 20/0, e2e-portal.mjs 364/0, e2e-staff.mjs 579/0 |

Not verified here: real OpenAI or ChatGPT Live calls, SQL Server (`prod-schema.ts --check/--apply`), real Outlook connections, IIS and WinSW service installs.

## Per branch

### Group A: assistant instructions

**claude/v07-live** (final head 99d67ff; merged a8ceef4 at c9d77ee, then 99d67ff at 40d28fd)
- The first merge was clean. Tests: live-fixes.test.ts, answer-streaming, lean-prompt and tests/ai.mjs.
- 99d67ff contains live's own merge of formaware. It conflicted with this branch's earlier resolution in live-brain.ts, live-voice.ts and live-chat.ts. The two versions differed only in parameter order and comments, except that live's lacked e2e-book's calendar booking wiring (`bookable`, `requestType`). I kept this branch's resolution and applied formaware 6359867's lazy `callback-config` import.
- Live's `recordFacts` now keeps a properly capitalised value (conversation-state.ts). That is the owning stream's fix for the form-aware casing failure noted below, so I removed my interim workaround.

**claude/v07-formaware** (final head 6359867; merged 46e525c at eab428f, and 6359867 arrived through live)
- `buildInstructions` takes both `turn` (live) and `form` (formaware). Every rule from both streams is kept, including live's `APPROVED_ANSWER_RETURN`.
- Order of the instruction blocks: core rules, guidance, core knowledge, approved answers, booking, form, then the `// v0.7 seller START/END` block, then example conversations, known facts and the turn plan. The seller block sits below safety, facts, form and booking.
- live-voice.ts: a single `voiceInstructions()` builder keeps live's guard note and formaware's form context on every update.
- live-chat.ts: booking_options records the open form and keeps e2e-book's request type and bookable flag. `liveBd` uses the open form's kind, otherwise the conversation's request type.
- BdCallbackForm.jsx: formaware's wider `fillEmpty` plus e2e-book's appointment wording.
- Judgement call: form-aware.test.ts failed on the merged tree because live's turn plan records "saturday morning" in lower case before the model's `record_details` runs. I added an interim fix in live-form.ts, and later removed it in favour of live's own fix.
- Tests: form-aware, live-persona, live-fixes, e2e-booking, lean-prompt, and a full `pnpm test` run.

### Group B: booking

**claude/v07-e2e-book** (final head 36287d8; merged 3b821e7 at cb01e78, 7b512c7 at ea1f9a9, cb54769 at 798fd8b and 36287d8 at 1671cea)
- cb54769 (appointment types) conflicted with the merged Group A code:
  - live-chat.ts: kept the form record and added appointment-type inference. `booking_options` stays async and takes `args`.
  - BdCallbackForm.jsx: formaware's prefill plus e2e-book's `appointmentType` prop and length state.
- Tests: e2e-booking.test.ts, voice-internal-appointment, booking-actions, calendar.test.ts, customer-ui, and the `scripts/e2e-booking.mjs` browser run (20/0).

**claude/v07-golive** (final head c864965, merged at ba17228)
- add/add conflict in `deploy/EngageWorker.xml`. I kept the base (ops) version, which sets `ENGAGE_ROLE=worker` and a 45-second stop timeout. I took golive's `logs\worker` log path because docs/GO-LIVE.md tells operators to check that folder. CRLF is preserved.
- Migration coverage: the merged tree has database/001 to 016 only. docs/GO-LIVE.md and scripts/prod-schema.ts already cover them, so no change was needed. `prod-schema.ts --review` passes (84 tables, 12 migrations).
- Tests: golive.test.ts 11/11.

### Group C: flows and handover

**claude/v07-visio** (final head 23dc5fe; merged 9fd9e8a at 781a6c2, eed5bcb at 2e636cf and 23dc5fe at c83f13f)
- All merges were clean. Help JSON stayed canonical. ConversationWebPanel.jsx is still CRLF.
- Tests: spec31-ui (251, then 306, then 315), workspace-navigation, conversation-web tests.

**claude/v07-handover** (final head e42c72c; merged 9991ba9 at 31761bc and e42c72c at ce1e6ca)
- No migration 023 has landed, so there is no numbering clash.
- LeadsInbox.jsx: took handover's line (subtitle, Handover filter, email state) and reapplied the em-dash removal.
- BdCallbackForm.jsx and EnquiryForm.jsx: applied handover's consent wording ("with this business’s team") to the merged forms.
- The workspace-navigation counts come from handover's own update and match the code (183).
- Tests: handover.test.ts, masterreq, e2e-booking, form-aware, customer-ui, spec31-ui.

### Group D: console tests

**claude/v07-e2e-portal** (final head fe686f3; merged a954976 at a5e036a and fe686f3 at 5316de2; integration fix 89c2344)
- First merge: in BdCallbackForm.jsx both sides had removed the same em dash. I kept e2e-book's side.
- fe686f3 merged cleanly, but `scripts/e2e-portal.mjs` scored 347/349 on the merged tree against 364/364 on the branch alone. I fixed it in 89c2344:
  - `server/shared/provider-stub.ts` now looks up a plain information question that only mentions an appointment, instead of opening booking. Live answers every question since live's "pin answers to ChatGPT" change, so the stub sees these questions. This affects the stub only.
  - The script's chat-box locator is now `textarea[aria-label="Your question"]`, because the typed-chat form adds a second textarea. No check was removed or loosened.
- Tests: e2e-portal.test.ts, spec31-ui, and the browser run (364/0).

**claude/v07-e2e-staff** (final head 0073ab7, merged at 522a828): 19 conflicted files.
- **Sign-in rate limit** (server/app.ts): kept e2e-portal 0c3bf12, which skips `/me` and `/logout`. Kept e2e-staff's ElevenLabs link change.
- **Onboarding publish probe** (manageCallbacks/entry.ts): kept bb13f22's fix, which is already in the base. Added e2e-staff 190a8bc's check that refuses another customer's internal calendar with a 400, because e2e-staff.test.ts requires it.
- **Owner-only billing:** kept 190a8bc's owner-only plan, price, cap and discount check on the server (`requireStaffRole(user,'owner')` in manageBilling) and its UI field locking. The security stream's overlapping manageBilling fix is not in this tree. Keep one check at the RC2 merge.
- **Em-dash removal** done by both streams: for empty values I took e2e-staff's words ("No data", "None", "Not set", "start"/"end") over e2e-portal's en dash. For sentence rewrites I kept e2e-portal's version.
- **package.json:** kept both `test:e2e:booking` and `test:e2e:staff`.
- **Help:** kept both sentences in the staff-audit-log article.
- **spec31-ui.mjs:** both streams declared `offCalls` in the same scope. e2e-staff's block now uses `offOrderCalls`, with the same assertions.
- **Integration fixes** (the staff walk scored 575/579 merged against 579/579 alone):
  - `getAIIntegrationStatus` refused `anthropic` after live pinned answer providers to OpenAI, so the staff Claude page returned a 400. Key status now covers OpenAI and Anthropic. Answers stay OpenAI-only (validateAI and tenantAI are unchanged).
  - `scripts/e2e-staff.mjs` now leaves `pre`/`code` blocks out of its prose rules. e2e-portal a954976 shows real installation code on http://localhost, which contains "center" and "undefined".
- Tests: e2e-staff.test.ts, e2e-portal, e2e-booking, handover, calendar, tests/ai.mjs, the staff browser walk (579/0), and a full `pnpm test`.

## Help library

`server/content/engage-help.json` was rewritten after every merge with `json.dumps(arts,ensure_ascii=False,indent=2).replace('\n','\r\n')+'\r\n'` and checked to parse. It now has 139 articles. Where both sides changed the same article, both sets of text are kept.

## Reverted

Nothing.
