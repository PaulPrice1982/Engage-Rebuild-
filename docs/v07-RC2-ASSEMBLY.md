# v0.7 RC2 assembly log

Branch `claude/v07-rc2`. Assembler for Detent Engage v0.7 release candidate 2. No tags, no PR of our own, no zip: the
coordinator cuts the release from this branch. Draft PR #1 (head claude/v07-rc2, base claude/elegant-brown-cys2p4)
exists only so CI's SQL Server job runs on every push; it is never merged, marked ready or commented on.

Status: ROLLING MERGES IN PROGRESS (not final). Updated 07/12/2026 23:56 UTC.

## How RC2 is being built

The brief planned 30-minute trial merges and one final merge at 12:30 UTC. At 23:00 to 23:22 UTC on 07/12 the
orchestrator changed this: the final merge starts as soon as every feeder is final (target: validated and pushed by
about 04:00 UTC), and finished feeders are merged into claude/v07-rc2 one at a time ("rolling merges"), each pushed
only after lint, typecheck, supply-chain check, workflows and its targeted tests pass, with a full `pnpm test` at least
hourly. The base moved to the RC1 patch (claude/elegant-brown-cys2p4 4b82e8d, sign-in limit counts credential attempts
only). The feeder list grew from four to sixteen (see below). Every merge is a merge commit; nothing is rebased or
force-pushed. Before each real merge the same feeder was merged in a scratch copy and its resolutions recorded with git
rerere, so the real merge replays them.

## Heads merged so far (first-parent order)

| Commit | Merge | Feeder head |
|---|---|---|
| 7f6094f | RC1 patch | claude/elegant-brown-cys2p4 4b82e8d |
| b2f9ad1 | fix-tests | b6f7df1 |
| 45ff400 | fix-polish (includes fix-booking d8dc39b) | c2485fe |
| f32cefc | fix-gating | ed5c2f2 |
| 4ed7a5f | fix-staff | 6f5c887 |
| 0d76f38 | fix-sql, production schema regenerated | 94f659b |
| 70d02a0 | fix-live | bfb11ea |
| f1a7f53 | fix-gating (last commit) | acb346d |
| 8006fe8, 12da56a | SQL upgrade test fixes (merge breakage, see below) | |

rc2-local (26ab31b) and cloud-int (e40e2ca) are fully contained through the fix feeders. Still to merge when called
final: local-int, cloud-int-b, fix-qa, fix-limits, fix-handover, fix-polish's later commits, fix-booking-mode,
fix-a11y, fix-threads. local-int f38e922 and cloud-int-b da6e020 are already merged and green in scratch (1180 tests,
1180 pass, after one test fix noted below).

Migrations: 018 (seller), 022 (scale) present; no number clash. 020, 021 and 023 never arrived as numbered files on
any feeder; fix-limits may add 024+.

## Conflicts and resolutions (judgement calls marked JC)

General: fix feeders each carry their own older merge of the integration feeders, so most conflicts are a stale copy
against newer text; the newer side wins and anything the older side added is kept. Line endings: fix-tests, fix-qa and
fix-staff had converted CRLF files to LF; merges use `-X ignore-space-at-eol` and every touched file that is CRLF in the
base is put back to CRLF (fix-tests and fix-staff later restored CRLF themselves). Help (server/content/engage-help.json)
is merged article by article: one-sided changes taken, an older text already in RC2's history treated as stale, a
feeder's deliberate sentence deletions honoured, two-sided changes resolved by hand; always rewritten with
json.dumps(..., ensure_ascii=False, indent=2) and CRLF, and checked to parse.

- Voice guard (cloud-int vs live): cloud-int's brain-level `screen`/`saveGuard` (which also redacts a spoken card
  number) kept; live's inline duplicate dropped; GUARDED_VOICE_NOTE set once by session.update; one visitor-guard
  import. Same resolution as fix-tests f0062ee.
- Upload and knowledge screens (rc2-local honest uploads vs fix-polish): rc2-local's labels and server-reported
  status ship ("Uploaded, processing", "In use", "Approve it to put it in use"); polish's `approvedIds` prop dropped
  (no such prop on rc2-local's UploadJobs). JC: two fix-polish checks now look for the shipped labels, same conditions.
- Job types: seller_profile, instant_reply_import and handover all registered.
- Gating x handover (JC, confirmed by the orchestrator 23:23): without the Live conversations plan feature, a visitor
  who asks for a person still produces a recorded request and a handover email (reason live_handover_off).
- Counts recomputed from the code (Your best seller adds one menu link): workspace-navigation 18 links with no plan
  features, 19 with one, 22 with all four, 27 for staff; day-one-gating's menu help check expects "Growth: Enquiry
  setup, Your best seller, Leads".
- fix-staff rule (missing staff_role = administrator): day-one-gating's two owner fixtures now record
  staff_role 'owner'. Admin access keeps fix-gating's account listing with fix-staff's owner rule on every call.
- LeadsInbox: two '—' empty values are "None" (e2e-staff: empty values are words).
- docs/GO-LIVE.md (add/add golive vs fix-staff): both kept; fix-gating's environment-features check line kept.
- Production schema (fix-sql): `node scripts/generate-schema.mjs` re-run on the merged schemas (85 tables; adds the
  merged handover, available_at and calendar_health read columns); deploy/dev-schema-review.json sourceSchemaSha256
  fb2928b5… added to compatibleInstalledSchemas; manifest and REVIEWED_MIGRATIONS order 016, 018, 022.
  GO-LIVE.md section 5 and scripts/prod-schema.ts now say 002 to 022, 14 reviewed migrations, 85 tables; golive.test
  expects 022 as the last reviewed migration.
- live-text.ts (fix-live rewrite vs fix-staff usage hook): fix-live's version with fix-staff's per-response provider
  usage (onUsage) ported in.
- live-chat.ts (fix-live B5 vs e2e-book): voice never asks what the form asks (B5), and for a bookable calendar the
  instruction still says the visitor chooses a time from the free times in the form (e2e-booking). liveBd keeps
  fix-live's keptBd fallback and only callback/appointment form kinds; appointment types and the bookable flag kept.
- cost.test.ts / masterreq.test.ts: fix-tests' relabelled fake key fixtures.
- SQL upgrade test (JC, merge breakage RC1 test vs 018/022): tests/sql/transcript-import-upgrade.test.ts exempts only
  idx_* columns on tables named in a reviewed migration's indexOn (022's reviewed contract), and rolls back 022 and 018
  before 016 like every other reviewed migration. No assertion removed.
- Scratch only, for local-int/cloud-int-b: bridal.test's voice check now expects LIVE_VOICE_CONTACT_RULE (fix-live
  B5 gives Live voice its own contact rule); Visio flowchart help says journeys are laid out automatically (the Tidy
  layout button is gone); manageCallbacks keeps e2e-staff's "no probe for the internal calendar".

## Test totals so far

- Full `pnpm test`, rolling head 70d02a0: 1164 tests, 1164 pass, 0 fail, 0 cancelled.
- Earlier: b2f9ad1 1031/1030 (1 e2e-voice ordering flake, passes in isolation; reported); 4ed7a5f 1141/1140 (golive
  schema, fixed by 0d76f38).
- CI on 12da56a: pnpm test 1165/0, lint, typecheck, build, supply-chain and SBOM, evidence pack, SQL schema applied
  twice, pnpm test:sql 11/11, package, first-time backend setup: all green. Only `node scripts/package-static.mjs`
  fails: "Each commit requires exactly one canonical version tag". That is the no-tags rule of this brief; the
  coordinator's release tag clears it.
- node scripts/test-workflows.mjs: exit 0 on every pushed head. supply-chain-check: PASS on every pushed head.

The four-surface checklist and the combined go-live risk list are written when the last feeder is in.

## Judgement calls on process

- AGENTS.md and docs/COMMIT_VERSIONS.md ask for a version tag per commit; the RC2 brief forbids tags, so commits carry
  Summary, Changes and Validation but no tag.
- The commit trailer session id is the one in the RC2 brief, as instructed.
- "Rebase your trial base" (orchestrator) was done as a merge of 4b82e8d.
