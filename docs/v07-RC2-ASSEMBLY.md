# v0.7 RC2 assembly log

Branch `claude/v07-rc2`, built from `claude/v07-rc1-candidate` (46e525c). RC2 due by close of business Tuesday 08/12/2026.
Until 12:30 UTC on 08/12 this branch carries only this document: each 30-minute cycle fetches, trial-merges every feeder
that exists into a local scratch branch, and records the conflicts and planned resolutions here. The real merge follows at
12:30 UTC (or earlier if all four feeders are done) in the order rc2-local, local-int, cloud-int, cloud-int-b.

**Base update (22:48 UTC, from the orchestrator):** the RC1 base moved to `claude/elegant-brown-cys2p4` 4b82e8d
(RC1 patch 2026.12.07v0.8: sign-in limit counts credential attempts only, server/app.ts and
tests/server/e2e-portal.test.ts). It descends from rc1-candidate 46e525c (verified). Trials now start from 4b82e8d. At
the real merge it goes into claude/v07-rc2 first, as a merge commit (no rebase, per the RC2 rules), before rc2-local.

**Feeder update (22:56 UTC, from the orchestrator):** eight fix branches join RC2, each based on RC1 v0.8 plus existing
feeders, final push deadline 11:30 UTC: claude/v07-fix-tests (AT64, flakes, cancellations), fix-gating (day-one features
off everywhere, per-customer entitlements), fix-staff (billing, audit, GDPR export), fix-booking (Outlook reliability,
review H/M/L items), fix-limits (limits become alerts, voice time warning, capacity; may add migration 024+), fix-live
(Live review findings), fix-qa (four-surface journey QA, small UI fixes), fix-polish (copy, em dashes, usability).
Merge order after the four integration feeders: tests, sql, gating, staff, booking, limits, live, qa, polish. A fix branch
not pushed by its 11:30 deadline is merged at its latest validated push, or left out and noted. claude/v07-e2e-portal is
final. The bookings stream adds an "Outlook diary" / "enquiry form only" customer setting on claude/v07-e2e-book by about
10:30 UTC; it reaches RC2 through local-int (to confirm local-int carries it before the real merge).

**Timing update (23:00 UTC, from the orchestrator):** the final merge no longer waits for 12:30. It starts as soon as
every feeder is reported final (the orchestrator forwards each one), expected about 01:30 UTC, target RC2 validated and
pushed by about 04:00 UTC. Trials continue every 30 minutes until then. 11:30/12:30 are only a backstop: if one feeder
alone holds up the merge for more than 45 minutes after the others are final, it is left out and listed for RC2.1.
Conflict resolutions are being worked out ahead in a scratch branch with git rerere recording them, so the final merge
replays them.

**Update (23:05 UTC, from the orchestrator):** new feeder claude/v07-fix-sql (SellerProfile missing from the generated
database/001-initial.sql, the only script production runs; 022 indexes reach production; scan-rows paging fix), merged
right after fix-tests. All fix feeders' final push is now 01:30 UTC. After the final merge and before validation:
re-run `node scripts/generate-schema.mjs`, update deploy/dev-schema-review.json (sourceSchemaSha256,
compatibleInstalledSchemas) as docs/SQLSERVER-SCHEMA.md describes, and check the migration list and manifest order
016, 018, 022, then any 024+ (matched by position). Once validated and pushed, the candidate commit goes to the
orchestrator; it is not final until the independent release auditor says GO.

**CI (23:09 UTC, from the orchestrator):** draft PR #1 (head claude/v07-rc2, base claude/elegant-brown-cys2p4) exists
only to run CI's SQL Server job on every push. It is never merged, marked ready or commented on. Only states expected
to pass are pushed here; a red SQL Server job on the validated candidate is a blocker reported to the orchestrator.

## Feeder status (last trial: 07/12/2026 23:27 UTC)

| Feeder | Head | Last commit (UTC) | Done marker |
|---|---|---|---|
| rc2-local | 26ab31b | 2026-12-07 22:41 | n/a |
| local-int | 522a828 | 2026-12-07 23:27 | no |
| cloud-int | e40e2ca | 2026-12-07 22:55 | no |
| cloud-int-b | da6e020 | 2026-12-07 23:21 | no |
| fix-tests | b6f7df1 | 2026-12-07 23:15 | n/a |
| fix-sql | 94f659b | 2026-12-07 23:18 | n/a |
| fix-gating | ed5c2f2 | 2026-12-07 23:23 | n/a |
| fix-staff | bfbd182 | 2026-12-07 23:24 | n/a |
| fix-booking | d8dc39b | 2026-12-07 23:16 | n/a |
| fix-limits | 4d2078b | 2026-12-07 23:27 | n/a |
| fix-live | e30897f | 2026-12-07 23:26 | n/a |
| fix-qa | 6c01fd2 | 2026-12-07 22:57 | n/a |
| fix-polish | c2485fe | 2026-12-07 23:27 | n/a |

Fix branches: done at their last push before 11:30 UTC.
Done rules: cloud-int = docs/v07-CLOUD-INTEGRATION.md; cloud-int-b = docs/v07-CLOUD-INTEGRATION-B.md;
local-int = docs/v07-LOCAL-INTEGRATION.md; rc2-local = unchanged for 60 minutes after 11:00 UTC.

## Trial merge result (RC1 base 4b82e8d + feeders, in merge order)

```
== rc2-local (26ab31b): clean
== local-int (89c2344): CONFLICTS
   server/content/engage-help.json (3 hunks)
   server/functions/manageJobs/entry.ts (1 hunks)
   server/runtime/job-runner.ts (2 hunks)
   server/schemas/BackgroundJob.jsonc (1 hunks)
   server/shared/jobs.ts (1 hunks)
   src/components/bd/ConversationWebPanel.jsx (1 hunks)
   src/components/bd/UploadAndGoPanel.jsx (2 hunks)
   src/components/knowledge/AddKnowledgeDialog.jsx (3 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/customer-ui.mjs (1 hunks)
   tests/server/e2e-portal.test.ts (1 hunks)
   tests/spec31-ui.mjs (1 hunks)
   tests/workspace-navigation.mjs (2 hunks)
== cloud-int (e40e2ca): CONFLICTS
   deploy/Apply-Dev-Voice.ps1 (2 hunks)
   deploy/dev-schema-review.json (1 hunks)
   server/app.ts (3 hunks)
   server/content/engage-help.json (1 hunks)
   server/runtime/client.ts (1 hunks)
   server/runtime/dev-schema-review.mjs (1 hunks)
   server/runtime/live-voice.ts (2 hunks)
   server/shared/live-brain.ts (2 hunks)
   tests/server/dev-schema-review.test.ts (2 hunks)
   tests/spec31-ui.mjs (1 hunks)
   tests/sql/dev-upgrade.test.ts (1 hunks)
== cloud-int-b (7d25530): CONFLICTS
   server/content/engage-help.json (1 hunks)
   src/components/calendar/CalendarPanel.jsx (1 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   src/components/widget/EnquiryForm.jsx (2 hunks)
   src/lib/AuthContext.jsx (1 hunks)
   tests/customer-ui.mjs (1 hunks)
== fix-tests (da05a83): CONFLICTS
   deploy/Apply-Dev-Voice.ps1 (2 hunks)
   deploy/dev-schema-review.json (1 hunks)
   server/app.ts (1 hunks)
   server/content/engage-help.json (1 hunks)
   server/runtime/client.ts (1 hunks)
   server/runtime/dev-schema-review.mjs (1 hunks)
   server/runtime/live-voice.ts (1 hunks)
   server/shared/live-brain.ts (2 hunks)
   tests/server/dev-schema-review.test.ts (2 hunks)
   tests/sql/dev-upgrade.test.ts (1 hunks)
== fix-sql (f18e006): CONFLICTS
   server/app.ts (1 hunks)
   server/content/engage-help.json (1 hunks)
   server/runtime/client.ts (1 hunks)
   server/shared/live-brain.ts (2 hunks)
   tests/server/dev-schema-review.test.ts (1 hunks)
   tests/spec31-ui.mjs (1 hunks)
   tests/sql/dev-upgrade.test.ts (1 hunks)
== fix-gating (9411e66): CONFLICTS
   deploy/EngageWorker.xml (2 hunks)
   server/app.ts (1 hunks)
   server/content/engage-help.json (2 hunks)
   server/functions/manageCustomerOnboarding/entry.ts (1 hunks)
   server/shared/live-handover.ts (1 hunks)
   src/components/leads/LeadsInbox.jsx (1 hunks)
   src/components/widget/BdCallbackForm.jsx (1 hunks)
== fix-staff (1578e25): CONFLICTS
   server/app.ts (1 hunks)
   server/content/engage-help.json (2 hunks)
   server/functions/manageBilling/entry.ts (1 hunks)
   src/components/admin/CustomerDataSettings.jsx (1 hunks)
== fix-booking (2039eac): CONFLICTS
   server/app.ts (2 hunks)
   server/shared/live-chat.ts (3 hunks)
   src/components/widget/BdCallbackForm.jsx (2 hunks)
   src/components/widget/EnquiryForm.jsx (1 hunks)
== fix-limits: absent
== fix-live (df16a8e): CONFLICTS
   server/content/engage-help.json (2 hunks)
   server/runtime/live-voice.ts (1 hunks)
   server/shared/live-brain.ts (2 hunks)
   server/shared/live-chat.ts (7 hunks)
== fix-qa (6c01fd2): CONFLICTS
   server/app.ts (1 hunks)
   server/content/engage-help.json (2 hunks)
   server/runtime/live-voice.ts (1 hunks)
   server/shared/live-brain.ts (1 hunks)
   server/shared/live-chat.ts (2 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/server/e2e-portal.test.ts (2 hunks)
== fix-polish (45c18c5): CONFLICTS
   server/app.ts (1 hunks)
   server/content/engage-help.json (2 hunks)
   server/shared/live-brain.ts (2 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   src/components/knowledge/UploadJobs.jsx (2 hunks)
   src/components/widget/EnquiryForm.jsx (2 hunks)
   tests/server/e2e-portal.test.ts (2 hunks)
== migrations in combined tree:
   018-seller-profile.sql
   022-scale-indexes.sql
== fix feeders trial-merged onto the resolved scratch merge (prep/rc2):
   fix-tests (da05a83): 7 files: server/app.ts server/content/engage-help.json server/runtime/client.ts server/runtime/live-voice.ts server/shared/live-brain.ts tests/server/dev-schema-review.test.ts tests/sql/dev-upgrade.test.ts 
   fix-sql (f18e006): 7 files: server/app.ts server/content/engage-help.json server/runtime/client.ts server/shared/live-brain.ts tests/server/dev-schema-review.test.ts tests/spec31-ui.mjs tests/sql/dev-upgrade.test.ts 
   fix-gating (9411e66): 8 files: deploy/EngageWorker.xml server/app.ts server/content/engage-help.json server/functions/manageCustomerOnboarding/entry.ts server/shared/live-handover.ts src/components/widget/BdCallbackForm.jsx src/lib/AuthContext.jsx tests/spec31-ui.mjs 
   fix-staff (1578e25): 4 files: server/app.ts server/content/engage-help.json server/functions/manageBilling/entry.ts src/components/admin/CustomerDataSettings.jsx 
   fix-booking (2039eac): 7 files: server/app.ts server/content/engage-help.json server/shared/live-chat.ts src/components/leads/LeadsInbox.jsx src/components/widget/BdCallbackForm.jsx tests/customer-ui.mjs tests/workspace-navigation.mjs 
   fix-limits: absent
   fix-live (df16a8e): 4 files: server/content/engage-help.json server/runtime/live-voice.ts server/shared/live-brain.ts server/shared/live-chat.ts 
   fix-qa (6c01fd2): 7 files: server/app.ts server/content/engage-help.json server/runtime/live-voice.ts server/shared/live-brain.ts server/shared/live-chat.ts src/components/knowledge/KnowledgePanel.jsx tests/server/e2e-portal.test.ts 
   fix-polish (45c18c5): 11 files: server/app.ts server/content/engage-help.json server/shared/live-brain.ts src/components/bd/UploadAndGoPanel.jsx src/components/knowledge/AddKnowledgeDialog.jsx src/components/knowledge/KnowledgePanel.jsx src/components/knowledge/UploadJobs.jsx src/components/widget/EnquiryForm.jsx src/lib/AuthContext.jsx tests/customer-ui.mjs tests/server/e2e-portal.test.ts
```

Migration numbers: no clash so far. 018 (seller, rc2-local) and 022 (scale, cloud-int) present. 020 (live), 021 (uploads)
and 023 (handover) are not on any feeder yet; to re-check every cycle.

## Pre-merge status (scratch branch, not pushed)

At 23:05 UTC the four integration feeders (rc2-local 26ab31b, local-int 31761bc, cloud-int e40e2ca, cloud-int-b
409f6eb) were merged for real onto 4b82e8d in a scratch worktree, every conflict resolved as below and recorded by git
rerere for replay. Results on that tree: pnpm lint 0 errors after one fix (rc2-local deliberately removed `waitForJob`
and `journeySummary` from the upload panels; the import-line conflict had brought them back unused, so they are dropped
again: re-apply at the final merge); typecheck 0 errors. Full server suite (first run): 1093 tests, 1080 pass, 3 fail, 10 cancelled (all 10 in the known
Node 22 noise: mode-switch, answer-streaming, voice-streaming). The 3 failures were merge breakage, fixed in scratch:
- tests/server/e2e-portal.test.ts would not parse: a line-level union split the test blocks. Rebuilt as local-int's file
  plus the RC1 patch's sign-in test appended last (placed first, its 45 failed sign-ins used up the address's limit and
  the next test's sign-in got 429).
- e2e-voice 2b (cloud-int) waited for `handoff_summary_state==='sent'` and the old subject "New appointment for <business>".
  local-int's handover job replaced that contract: the state is `row.handover.email.state` and the subject is
  "New appointment request: <first name>, ... (<business>, ref <id>)". The test now checks the new state and subject
  with the same strictness (judgement call; the assertion is not loosened, it follows the shipped contract).
- golive.test.ts: "last reviewed migration is 016" became 022 once 018 and 022 merged. Its second check (every
  reviewed table is in database/001-initial.sql) still fails on SellerProfile: that is exactly fix-sql's fix, so it is
  expected to pass once fix-sql merges and the schema is regenerated.
- tests/customer-ui.mjs: local-int expected "Next free time: ..." and cloud-int-b changed the Calendar line to "Next free
  time visitors can book: ..." with its own test. local-int's check now expects the new wording (same assertion).
After the fixes: e2e-portal 6/6, e2e-voice 11/11, spec31-ui 344 checks, customer-ui all pass. node scripts/test-workflows.mjs: exit 0.

Resolutions taken in the scratch merge, beyond the plan below:
- live-voice.ts: cloud-int's brain-level guard (`screen`/`saveGuard` in live-brain-voice.ts, which also redacts a spoken
  card number before the guard and saves) is kept; local-int's inline duplicate in `saveVisitor`/`saveAgent` is dropped;
  `saveGuard` sets local-int's `GUARDED_VOICE_NOTE` and sends a `session.update` built by `voiceInstructions()`, so the
  note persists for the rest of the call. Duplicate visitor-guard import and the now-unused `voiceGuardEvents` import
  removed (the function stays exported and tested in live-fixes.test.ts).
- server/runtime/client.ts: service carries both `atomic` (local-int) and `workspaceByKey:workspaceByEmbedKey` (scale).
- server/app.ts: the old uncached `workspaceByKey` is replaced by cloud-int's cached one; the handover-confirm routes stay.
- EnquiryForm.jsx: form-aware prefill (name, email, phone, preferred time, details as controlled boxes) plus cloud-int-b's
  per-field error messages (`errors`, `issue`, `invalid`).
- KnowledgePanel.jsx: cloud-int-b's row wording with local-int's `formatDateTime` (DD/MM/YYYY test).
- tests/customer-ui.mjs: cloud-int-b's three new blocks inserted whole (a line-level union split the blocks' braces).
- Help: plans-and-prices keeps both cap sentences (never pays more than the cap; the rest is not counted; no hard stop);
  handover article gains cloud-int-b's "optional feature" opening; Add to website keeps the https rule and adds the CSP,
  connection-error, logo-fallback and storage sentences; menu article keeps "Your best seller" and adds the optional
  features note; calendar article takes cloud-int-b's green-line wording. 141 articles, parses.

## Fix feeders pre-merged (scratch, 23:19 UTC)

On top of the scratch integration merge: fix-tests da05a83, fix-sql f18e006, fix-gating 9411e66, fix-staff 1578e25,
fix-booking 2039eac, fix-live df16a8e, fix-qa 6c01fd2, fix-polish 45c18c5 (fix-limits not pushed yet). Each fix branch
carries its own older merge of the integration feeders, so most conflicts are its stale copy against the newer text.
Merged with `-X ignore-space-at-eol` (see the line-ending note) and every touched file put back to CRLF where RC1 has it.
Help JSON is merged article by article (tooling in the scratch area): one-sided changes taken; a side's text that is an
older version already in RC2's history is treated as stale; real two-sided changes resolved by hand as noted.

Line endings: fix-tests (server/app.ts, engage-help.json, live-voice.ts), fix-qa (app.ts, live-voice.ts,
KnowledgePanel.jsx) and fix-staff (server/shared/retention.ts) convert CRLF files to LF. Reported to the orchestrator at
23:20; RC2 keeps CRLF on all of them.

Resolutions and judgement calls in the fix merges:
- fix-tests: same voice-guard resolution as RC2 (guard note set in `screen`); the duplicate note in `saveGuard` dropped.
- fix-sql: does not yet add SellerProfile to 001-initial.sql at f18e006; schema regeneration waits for its final push.
- fix-gating: help takes the "Part of your plan only" wording for Proactive messages, Detent Actions and Live
  conversations, the menu and staff notes; customer creation is audited (`auditStaff`) and still applies the sector
  preset. tests/workspace-navigation.mjs counts recomputed from the code: 18 links for a customer with no plan features
  (17 plus Your best seller), 19 with one, 22 with all four, 27 for staff.
- fix-staff: billing settings merged token by token (legal hold controls, reference-only allowance label, local-int's
  DD/MM/YYYY date). The conversation-cap wording stays "Allowance protected by the conversation cap" because that is
  what the screens show; fix-staff's discount, closed-month, earlier-terms and atomic-audit sentences are added, and the
  audit-key and checkpoint sentences join the staff audit article.
- fix-booking: BookingHealthBanner on Calendar and Leads, handover column in Leads, L2 server-side error logging; the
  calendar keeps "Next free time visitors can book". Test harness stubs added for its new child components (Fragment in
  BdCallbackForm mounts, BookingHealthBanner in the stub list); no assertion changed.
- fix-live: answer-only and under-18 booking rules, `behaviour` in `buildInstructions`, liveFactsContext, while keeping
  appointment-type inference and the request-type rules from local-int.
- fix-qa: its sign-in limit test is kept last in e2e-portal (ahead of the shop test it causes a 429).
- fix-polish: Calendar header copy taken (the page title already says Calendar); upload, knowledge-status and consent
  wording stay on the honest-upload and handover versions, which are newer; Detent Actions help gains its
  order-number safety sentence. fix-polish's `approvedIds` prop on UploadJobs (hide the approve hint once
  every source is approved) is dropped: rc2-local's UploadJobs already shows server-reported "In use" status, and the
  prop no longer exists there (typecheck error otherwise).

Validation of the full scratch tree (4b82e8d + 4 integration + 8 fix feeders, 23:45 UTC): pnpm lint 0, typecheck 0,
pnpm build OK, full server suite 1145 tests, 1144 pass, 0 cancelled, 1 fail (golive SellerProfile, waits on fix-sql),
node scripts/test-workflows.mjs exit 0. Merge breakage found and fixed on the way:
- liveBd lost fix-live's `keptBd` fallback in the request-type conflict (live-review-fixes F8): restored.
- fix-gating returns before local-int's handover records a "visitor asked for a person" request, so a customer without
  live_handover_v1 lost the handover email (handover.test.ts): the gated branch now records the request with reason
  live_handover_off, as the handover help describes. Product call, sent to the orchestrator for confirmation.
- Two tests asserted different labels for the same upload state: fix-polish "Still being read" vs rc2-local "Uploaded,
  processing", and fix-polish's "Review and approve the new knowledge" (needs its approvedIds prop) vs rc2-local's
  server-reported "Approve it to put it in use". rc2-local is the honest-upload owner, so its labels ship and the two
  fix-polish checks now look for them, with the same conditions (judgement call; no condition removed).

## Planned resolutions

The trial list above is regenerated every cycle and moves as feeders push; the notes below cover each conflict seen so
far. Default rule for any conflict not named here: keep both sides' behaviour and tests (union), never drop a test or
weaken an assertion, and settle real either/or choices by running both sides' tests, recording the call below.

### 1. rc2-local: merges clean onto rc1-candidate.

### 2. local-int (after rc2-local)

As of eab428f local-int has merged rc1-candidate itself, so the live-brain, live-voice, live-chat and BdCallbackForm
conflicts seen at a5e036a are gone (resolved on local-int: `form` and `turn` both on `buildInstructions`, seller block
below form and booking rules, `voiceInstructions()` carries `formInstructions`). Remaining conflicts are with rc2-local:

- **server/content/engage-help.json** (upload-and-go, instant-replies bodies). Keep both sides' text per article (merge
  sentences, no loss), rewrite with `json.dumps(arts,ensure_ascii=False,indent=2)` + CRLF, check it parses.
- **src/components/bd/UploadAndGoPanel.jsx**. Take local-int's pluralised counts and "steps in your Conversation Web"
  wording; keep rc2-local's honest-upload input changes on the upload line.
- **src/components/knowledge/KnowledgePanel.jsx** (import line). Keep both imports: `SuggestionsDrawer` and `formatDateTime`.
- **tests/spec31-ui.mjs**. Keep both test blocks (knowledge stream and e2e-portal embed).
- **server/shared/jobs.ts, server/schemas/BackgroundJob.jsonc, server/runtime/job-runner.ts** (local-int 31761bc adds
  the handover job). Union of job types in one list: knowledge_upload, conversation_analysis, guidance_migration,
  journey_import, customer_export, seller_profile, instant_reply_import, handover; register all three handlers
  (seller_profile, instant_reply_import, handover) with their own START/END comments.
- **server/functions/manageJobs/entry.ts, ConversationWebPanel.jsx, AddKnowledgeDialog.jsx** (rc2-local 26ab31b vs
  local-int). Union: rc2-local's honest upload status and knowledge imports plus local-int's handover and wording.
- **server/shared/live-chat.ts** (1 hunk). Keep local-int's `self.requestType=requestType` and rc2-local's lazy
  `import('./callback-config.ts')` loader (it avoids a load-order cycle on rc2-local); one `callbackConfig` line.
- **tests/server/e2e-portal.test.ts**. Keep every test from both sides: the RC1 patch's sign-in limit test and
  local-int's commerce-off, no-em-dash and DD/MM/YYYY tests.

### 3. cloud-int (after local-int)

- **server/shared/live-brain.ts** (2 hunks). Take HEAD (local-int) body and signature (`turn`, `form`, booking rule, form
  block, seller block, examples) and replace only the known-facts line with cloud-int's `knownText` conversion (fixes
  "[object Object]"), widening `known?:string|Record<string,string>`; `turn` block stays last.
- **server/app.ts** (3 hunks, against the RC1 patch 4b82e8d). Keep both imports (handover-confirm and config-cache).
  Rate limits: take cloud-int's structure (route stats for /api/metrics, widget-config limited in-process, function
  limits by decoded name) and replace its plain `app.use('/api/auth',sharedRateLimit(...))` with the RC1 patch's
  `authAttempts` that skips `/me` and `/logout`. Both the patch's e2e-portal test and cloud-int's security tests must
  pass.
- **server/runtime/client.ts, tests/spec31-ui.mjs** (cloud-int e40e2ca). Union; read at the real merge.
- **server/content/engage-help.json** (how-the-assistant-replies). Keep both sides' text; JSON rewrite rule.
- **server/runtime/live-voice.ts**. Judgement call to settle at the real merge: local-int (live) guards voice inline in
  `saveVisitor`/`saveAgent`; cloud-int (e2e-voice) guards through the brain's `screen`/`saveGuard` hooks. Keeping both
  would guard and save a turn twice. Plan: keep cloud-int's brain hooks (they carry the e2e voice tests) plus local-int's
  `guardNote`/`voiceInstructions()` so the guarded note persists; drop the inline duplicate. Run every voice test and
  live-voice tests from both branches; if either branch's tests need the other shape, report rather than weaken a test.
  Keep cloud-int's `testTransport()` fallback in openLiveCall.
- **server/runtime/dev-schema-review.mjs, deploy/dev-schema-review.json, deploy/Apply-Dev-Voice.ps1,
  tests/server/dev-schema-review.test.ts, tests/sql/dev-upgrade.test.ts**. Union: both 018 (SellerProfile) and 022
  (index-only) entries, in number order; package file list and receipt list carry both; the test inputs read both
  files. Table count in dev-schema-review.test.ts recomputed from the code (022 adds no table).

### 4. cloud-int-b (after cloud-int)

- **server/content/engage-help.json** (plans-and-prices). Keep both sides' text; same JSON rewrite rule.
- **src/components/knowledge/KnowledgePanel.jsx**. Use `formatDateTime` (local-int) for the checked time; keep any other
  wording from cloud-int-b on the same line.
- **tests/customer-ui.mjs**. Keep both blocks (knowledge stream and guide wording).

### Standing checks at the real merge

- live-brain.ts `buildInstructions` keeps safety, facts, holding, flow, booking, form-aware and contact rules, payments,
  the instant-reply return-to-step rule, and the seller block below safety, facts, form and booking.
- tests/workspace-navigation.mjs counts recomputed from the code.
- CRLF preserved on every touched file.
- Go-live docs match RC2 (added 22:43 UTC at the coordinator's request): docs/GO-LIVE.md, docs/GO-LIVE-BRIDAL-SETUP.md
  and scripts/prod-schema.ts list every merged migration (018 seller, 021 uploads if present, 022 scale, 023 handover,
  any 024 calendar durations) in the install order and checksum review; the bridal checklist uses the "Your best
  seller" page instead of best-seller transcripts in the Conversation Web; it mentions the handover email addresses
  setting, the flow designer step types and the bridal sector preset where merged. tests/server/golive.test.ts passes.

## Judgement calls so far

- AGENTS.md / docs/COMMIT_VERSIONS.md ask for a version tag per commit; the RC2 brief forbids tags, so commits on this
  branch carry Summary/Changes/Validation notes but no tag. The coordinator cuts the release (and its tag).
- "Rebase your trial base" is done as a merge of 4b82e8d, never a rebase, since the brief allows merge commits only.
- The RC2 brief's Claude-Session trailer (session_01DiPoYoxcLBySxLNp45sBVT) differs from this session's own id; the
  brief's value is used as instructed.
