# v0.7 RC2 assembly log

Branch `claude/v07-rc2`, built from `claude/v07-rc1-candidate` (46e525c). RC2 due by close of business Tuesday 08/12/2026.
Until 12:30 UTC on 08/12 this branch carries only this document: each 30-minute cycle fetches, trial-merges every feeder
that exists into a local scratch branch, and records the conflicts and planned resolutions here. The real merge follows at
12:30 UTC (or earlier if all four feeders are done) in the order rc2-local, local-int, cloud-int, cloud-int-b.

## Feeder status (last trial: 07/12/2026 22:39 UTC)

| Feeder | Head | Last commit (UTC) | Done marker |
|---|---|---|---|
| rc2-local | 25af2d7 | 2026-12-07 22:33 | n/a |
| local-int | eab428f | 2026-12-07 22:38 | no |
| cloud-int | 48b95e9 | 2026-12-07 22:32 | no |
| cloud-int-b | 409f6eb | 2026-12-07 22:37 | no |

Done rules: cloud-int = docs/v07-CLOUD-INTEGRATION.md; cloud-int-b = docs/v07-CLOUD-INTEGRATION-B.md;
local-int = docs/v07-LOCAL-INTEGRATION.md; rc2-local = unchanged for 60 minutes after 11:00 UTC.

## Trial merge result (rc1-candidate + feeders, in merge order)

```
== rc2-local (25af2d7): clean
== local-int (eab428f): CONFLICTS
   server/content/engage-help.json (2 hunks)
   src/components/bd/UploadAndGoPanel.jsx (1 hunks)
   src/components/knowledge/KnowledgePanel.jsx (1 hunks)
   tests/spec31-ui.mjs (1 hunks)
== cloud-int (48b95e9): CONFLICTS
   deploy/Apply-Dev-Voice.ps1 (2 hunks)
   deploy/dev-schema-review.json (1 hunks)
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

- **server/shared/live-brain.ts** (2 hunks). `buildInstructions` signature: take both new parameters, `form=''` (rc1
  form-aware) and `turn=''` (local-int live). Body: keep the rc1 order (approved answers, then local-int's
  `APPROVED_ANSWER_RETURN` inside its `// v0.7 live START/END`, booking link, BOOKING METHOD callback rule, form block, the
  `// v0.7 seller START/END` block, examples, known facts) and append local-int's `turn` block last. Drop local-int's
  duplicate examples line above the booking rules so the seller block stays below safety, facts, form and booking.
  Verify with tests/server/live-persona.test.ts and form-aware.test.ts order checks.
- **server/runtime/live-voice.ts** (2 hunks). Keep local-int's `voiceInstructions()` builder (so the guard note survives a
  session.update) and add rc1's `form:formInstructions(live.form,'voice')` inside it; the post-turn update calls
  `voiceInstructions()`. Keep rc1's `live.formDirty=false` reset.
- **server/shared/live-chat.ts** (3 hunks). Keep both: rc1's form recording (`openForm`, `callbackFormFields`,
  `self.form`, `formDirty`) and local-int's `self.requestType` and `bookable` appointment flag. In `liveBd`, requestType =
  `live.form?.status==='open'?live.form.kind:live.requestType`, plus local-int's `bookable` spread. Text turn
  instructions pass both `form:formInstructions(...)` and `turn:plan.instructions+handoffPrefix note`.
- **server/content/engage-help.json** (upload-and-go, instant-replies bodies). Keep both sides' text per article (merge
  sentences, no loss), rewrite with `json.dumps(arts,ensure_ascii=False,indent=2)` + CRLF, check it parses.
- **src/components/bd/UploadAndGoPanel.jsx**. Take local-int's pluralised counts and "steps in your Conversation Web"
  wording; keep any upload-input changes from rc2-local (honest upload status) on the second line.
- **src/components/knowledge/KnowledgePanel.jsx** (import line). Keep both imports: `SuggestionsDrawer` and `formatDateTime`.
- **src/components/widget/BdCallbackForm.jsx**. Keep rc1's wider `fillEmpty` key list (name, email, phone, details,
  preferredTime) and local-int's `appointment` prop and `word` wording.
- **tests/spec31-ui.mjs**. Keep both test blocks (knowledge stream and e2e-portal embed).

### 3. cloud-int (after local-int)

- **server/shared/live-brain.ts**. Signature keeps `form`, `turn` and cloud-int's widened `known?:string|Record<string,string>`;
  body uses cloud-int's `knownText` conversion (fixes "[object Object]") then local-int's `turn` block.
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

## Judgement calls so far

- AGENTS.md / docs/COMMIT_VERSIONS.md ask for a version tag per commit; the RC2 brief forbids tags, so commits on this
  branch carry Summary/Changes/Validation notes but no tag. The coordinator cuts the release (and its tag).
- The RC2 brief's Claude-Session trailer (session_01DiPoYoxcLBySxLNp45sBVT) differs from this session's own id; the
  brief's value is used as instructed.
