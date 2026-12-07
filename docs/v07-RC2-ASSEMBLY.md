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
Merge order after the four integration feeders: tests, gating, staff, booking, limits, live, qa, polish. A fix branch
not pushed by its 11:30 deadline is merged at its latest validated push, or left out and noted. claude/v07-e2e-portal is
final. The bookings stream adds an "Outlook diary" / "enquiry form only" customer setting on claude/v07-e2e-book by about
10:30 UTC; it reaches RC2 through local-int (to confirm local-int carries it before the real merge).

**Timing update (23:00 UTC, from the orchestrator):** the final merge no longer waits for 12:30. It starts as soon as
every feeder is reported final (the orchestrator forwards each one), expected about 01:30 UTC, target RC2 validated and
pushed by about 04:00 UTC. Trials continue every 30 minutes until then. 11:30/12:30 are only a backstop: if one feeder
alone holds up the merge for more than 45 minutes after the others are final, it is left out and listed for RC2.1.
Conflict resolutions are being worked out ahead in a scratch branch with git rerere recording them, so the final merge
replays them.

## Feeder status (last trial: 07/12/2026 23:01 UTC)

| Feeder | Head | Last commit (UTC) | Done marker |
|---|---|---|---|
| rc2-local | 26ab31b | 2026-12-07 22:41 | n/a |
| local-int | 2e636cf | 2026-12-07 23:00 | no |
| cloud-int | e40e2ca | 2026-12-07 22:55 | no |
| cloud-int-b | 7d25530 | 2026-12-07 22:59 | no |
| fix-tests | f1a1681 | 2026-12-07 23:00 | n/a |
| fix-gating | not pushed | | |
| fix-staff | 7db35c3 | 2026-12-07 22:56 | n/a |
| fix-booking | 2039eac | 2026-12-07 22:56 | n/a |
| fix-limits | not pushed | | |
| fix-live | 0d5f341 | 2026-12-07 22:57 | n/a |
| fix-qa | 6c01fd2 | 2026-12-07 22:57 | n/a |
| fix-polish | 850e634 | 2026-12-07 22:59 | n/a |

Fix branches: done at their last push before 11:30 UTC.
Done rules: cloud-int = docs/v07-CLOUD-INTEGRATION.md; cloud-int-b = docs/v07-CLOUD-INTEGRATION-B.md;
local-int = docs/v07-LOCAL-INTEGRATION.md; rc2-local = unchanged for 60 minutes after 11:00 UTC.

## Trial merge result (RC1 base 4b82e8d + feeders, in merge order)

```
== rc2-local (26ab31b): clean
== local-int (31761bc): CONFLICTS
   server/content/engage-help.json (2 hunks)
   server/functions/manageJobs/entry.ts (1 hunks)
   server/runtime/job-runner.ts (2 hunks)
   server/schemas/BackgroundJob.jsonc (1 hunks)
   server/shared/jobs.ts (1 hunks)
   server/shared/live-chat.ts (1 hunks)
   src/components/bd/ConversationWebPanel.jsx (1 hunks)
   src/components/bd/UploadAndGoPanel.jsx (2 hunks)
   src/components/knowledge/AddKnowledgeDialog.jsx (3 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/server/e2e-portal.test.ts (1 hunks)
   tests/spec31-ui.mjs (1 hunks)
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
== cloud-int-b (409f6eb): CONFLICTS
   server/content/engage-help.json (1 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/customer-ui.mjs (1 hunks)
== fix-tests: absent
== fix-gating: absent
== fix-staff: absent
== fix-booking: absent
== fix-limits: absent
== fix-live: absent
== fix-qa: absent
== fix-polish: absent
== migrations in combined tree:
   018-seller-profile.sql
   022-scale-indexes.sql
```

Migration numbers: no clash so far. 018 (seller, rc2-local) and 022 (scale, cloud-int) present. 020 (live), 021 (uploads)
and 023 (handover) are not on any feeder yet; to re-check every cycle.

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
