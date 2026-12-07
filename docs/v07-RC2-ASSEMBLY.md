# v0.7 RC2 assembly log

Branch `claude/v07-rc2`, built from `claude/v07-rc1-candidate` (46e525c). RC2 due by close of business Tuesday 08/12/2026.
Until 12:30 UTC on 08/12 this branch carries only this document: each 30-minute cycle fetches, trial-merges every feeder
that exists into a local scratch branch, and records the conflicts and planned resolutions here. The real merge follows at
12:30 UTC (or earlier if all four feeders are done) in the order rc2-local, local-int, cloud-int, cloud-int-b.

**Base update (22:48 UTC, from the orchestrator):** the RC1 base moved to `claude/elegant-brown-cys2p4` 4b82e8d
(RC1 patch 2026.12.07v0.8: sign-in limit counts credential attempts only, server/app.ts and
tests/server/e2e-portal.test.ts). It descends from rc1-candidate 46e525c (verified). Trials now start from 4b82e8d. At
the real merge it goes into claude/v07-rc2 first, as a merge commit (no rebase, per the RC2 rules), before rc2-local.

## Feeder status (last trial: 07/12/2026 22:49 UTC)

| Feeder | Head | Last commit (UTC) | Done marker |
|---|---|---|---|
| rc2-local | 25af2d7 | 2026-12-07 22:33 | n/a |
| local-int | 31761bc | 2026-12-07 22:40 | no |
| cloud-int | 48b95e9 | 2026-12-07 22:32 | no |
| cloud-int-b | 409f6eb | 2026-12-07 22:37 | no |

Done rules: cloud-int = docs/v07-CLOUD-INTEGRATION.md; cloud-int-b = docs/v07-CLOUD-INTEGRATION-B.md;
local-int = docs/v07-LOCAL-INTEGRATION.md; rc2-local = unchanged for 60 minutes after 11:00 UTC.

## Trial merge result (RC1 base 4b82e8d + feeders, in merge order)

```
== rc2-local (25af2d7): clean
== local-int (31761bc): CONFLICTS
   server/content/engage-help.json (2 hunks)
   server/runtime/job-runner.ts (1 hunks)
   server/schemas/BackgroundJob.jsonc (1 hunks)
   server/shared/jobs.ts (1 hunks)
   server/shared/live-chat.ts (1 hunks)
   src/components/bd/UploadAndGoPanel.jsx (1 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/server/e2e-portal.test.ts (1 hunks)
   tests/spec31-ui.mjs (1 hunks)
== cloud-int (48b95e9): CONFLICTS
   deploy/Apply-Dev-Voice.ps1 (2 hunks)
   deploy/dev-schema-review.json (1 hunks)
   server/app.ts (3 hunks)
   server/content/engage-help.json (1 hunks)
   server/runtime/dev-schema-review.mjs (1 hunks)
   server/runtime/live-voice.ts (2 hunks)
   server/shared/live-brain.ts (2 hunks)
   tests/server/dev-schema-review.test.ts (2 hunks)
   tests/sql/dev-upgrade.test.ts (1 hunks)
== cloud-int-b (409f6eb): CONFLICTS
   server/content/engage-help.json (1 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/customer-ui.mjs (1 hunks)
== migrations in combined tree:
   018-seller-profile.sql
   022-scale-indexes.sql
```

Migration numbers: no clash so far. 018 (seller, rc2-local) and 022 (scale, cloud-int) present. 020 (live), 021 (uploads)
and 023 (handover) are not on any feeder yet; to re-check every cycle.

## Planned resolutions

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
