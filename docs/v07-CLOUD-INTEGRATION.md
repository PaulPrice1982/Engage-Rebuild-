# Detent Engage v0.7: cloud integration report (claude/v07-cloud-int)

Integrator branch: `claude/v07-cloud-int`, started from `claude/v07-cloud-base` (cb043be). Every branch was merged
with `git merge --no-ff`; nothing was rebased, force-pushed or reverted. Line endings kept as they were (CRLF files
stay CRLF). No migration number clashes.

## Scope change during the run

The first brief covered seven branches. At 22:37 UTC on 07/12 the coordinator narrowed this integrator to
`claude/v07-scale`, `claude/v07-security` and `claude/v07-e2e-voice`, moved the deadline to 12:30 UTC on 08/12, and
gave `claude/v07-bridal`, `claude/v07-e2e-widget`, `claude/v07-guide` and `claude/v07-scope-audit` to a second cloud
integrator.

- `claude/v07-scope-audit` (3882a0e) had already been merged here before that message. It is kept and was not merged
  again. It adds only `docs/v07-SCOPE-AUDIT.md`, so the second integrator's merge of the same head is a no-op.
- `claude/v07-bridal`, `claude/v07-e2e-widget` and `claude/v07-guide` were never merged here.

## Per branch

### claude/v07-scale: head merged d3aa9a1 (two merges: a271e26, then d3aa9a1)

Scale started from an earlier build, so the first merge conflicted in nine files. Every conflict was resolved by
keeping both sides; scale owns the config cache, store filters and Customers paging, so its version won where the two
sides changed the same logic.

| File | Resolution |
|---|---|
| deploy/dev-schema-review.json | Kept base 014, 015 and 016 entries; added scale's index-only 022 after them. |
| server/runtime/dev-schema-review.mjs | Same: 014 to 016 kept, 022 added. |
| server/app.ts | Kept the commerce routes import; took scale's config-cache import (later with `configCacheEnabled`). |
| server/runtime/lock-policy.ts | Kept `manageDetentActions`; added `listCustomers`. |
| server/shared/telemetry.ts | Base `periodChanges` (it carries the voice, text, minutes and replies keys) plus scale's key-paged `readTelemetryRows`. |
| src/pages/AdminCustomers.jsx | Base row (plans error, plan line) plus scale's server pager. |
| tests/server/dev-schema-review.test.ts | Base migration list (005 to 016) plus 022, as scale intended. No assertion removed. |
| tests/sql/dev-upgrade.test.ts | Same. |
| tests/spec31-ui.mjs (second merge) | Base and scale each appended a block before the summary line. Kept the base Master Requirements block, closed it, then scale's paged Customers list block. No check removed. |
| server/content/engage-help.json (second merge) | `staff-workspace-view`: base text, including the Detent Actions paragraph, plus scale's sentence on the server-paged list. Scale's new `staff-customers-list` article added. Rewritten with `json.dumps(indent=2)`, CRLF; parses (135 articles). |

Integration fix (not in either branch): `deploy/Apply-Dev-Voice.ps1` now packages `database/022-scale-indexes.sql`,
names 022 in the administrator message and records a receipt for it. The base test CH14 requires a receipt for every
reviewed migration, and scale predates that test. Migration 022 is in its assigned slot.

Tests added: `tests/server/scale.test.ts`; the scale block in `tests/spec31-ui.mjs`; 022 in the two schema-review tests.

### claude/v07-security: head merged 182b53d (two merges: a01aaaf, then 182b53d)

No conflicts. OAuth return address kept on the site; production retention only with `ENGAGE_RETENTION=on` and a ledger
path; inflated-size cap for uploaded workbooks and Word files; owner-only plan edits and pilot pin on the team path;
login limits keyed on the decoded function name and no GET logout; per-address and per-workspace caps on chat summary
and content emails; Detent Action path steps refused with no internal error text to visitors; two help article lines;
`docs/SECURITY-REVIEW-v07.md`. Its `server/app.ts` change sits cleanly beside scale's import.

Tests added: `tests/server/security.test.ts` (9 tests).

### claude/v07-e2e-voice: head merged 585b69b (two merges: b87893d, then 585b69b)

No conflicts. Spoken turns get the typed-chat guards (card numbers, safeguarding, stop, payments); Live is told what
the visitor already said (it was `[object Object]`); one help article; `docs/VOICE-MANUAL-TEST.md`. Its `live-voice.ts`
change sits cleanly beside scale's voice-capacity change.

Tests added: `tests/server/e2e-voice.test.ts`.

### claude/v07-scope-audit: head merged 3882a0e (before the scope change)

Docs only (`docs/v07-SCOPE-AUDIT.md`). No conflicts, no tests.

## Reverted

Nothing.

## Judgement calls

1. telemetry.ts: base `periodChanges` plus scale's `readTelemetryRows` (the two touched different functions on adjacent lines).
2. AdminCustomers.jsx: base row plus scale's pager.
3. Apply-Dev-Voice.ps1: added 022 so the existing CH14 test passes, rather than changing the test.
4. tests/spec31-ui.mjs: both appended blocks kept, each closed in its own scope.
5. Help JSON: `staff-workspace-view` keeps the base wording and gains scale's one sentence.
6. scope-audit kept after the scope change rather than reverted, since it is docs only and identical to what the
   second integrator would merge.
7. Commit format: plain merge commits with the coordinator's trailers. No version tags, per the brief; the
   COMMIT_VERSIONS.md tag rule in AGENTS.md is left to the coordinator's release-candidate commit.

## Final validation (23:50 UTC, 07/12, head before this report e40e2ca)

| Check | Result |
|---|---|
| pnpm install --frozen-lockfile | OK |
| pnpm lint | Pass |
| pnpm typecheck | Pass |
| pnpm build (then rm -rf dist) | Pass |
| pnpm test | 979 tests: 969 pass, 0 fail, 10 cancelled |
| node scripts/test-workflows.mjs | Exit 0, all suites pass (e.g. 182 workspace navigation, 210 spec v3.1 console checks) |

The 10 cancellations are the known Node 22 noise, all in `tests/server/answer-streaming.test.ts` (2),
`tests/server/mode-switch.test.ts` (4) and `tests/server/voice-streaming.test.ts` (4). No AT64 or P2-07 flake this run.
Node here is v22.23.5 (the package asks for 24 or later). `tests/sql` real-SQL tests skip without a SQL Server, so
migration 022 has not been run against SQL Server here.

## Scope audit: top 15 (verbatim from docs/v07-SCOPE-AUDIT.md)

| # | Gap | Req | Risk | Fix needed |
|---|---|---|---|---|
| 1 | Customer persona, instructions, tone, sector style and boundaries never reach Live text or voice (`live-brain.ts:84`; `persona.ts:165-185` used only by the old path) | 1 | Blocker | Pass `profileGuidance` and platform guardrails into `buildInstructions` for both channels |
| 2 | Visitor facts reach the Live prompt as `[object Object]` and contact facts are dropped, so Live re-asks (`conversation-state.ts:197-202` with `live-brain.ts:107`) | 4 | Blocker | Format facts as text, include contact facts, and fix the test so it uses `factsContext` |
| 3 | No safety guard on Live voice: no safeguarding, policy refusal or stop handling, no card scrub on saved transcripts, and the model speaks before any check (`live-brain-voice.ts:15-16`, `runtime/live-voice.ts:329`) | 3 | Blocker | Run the guard on each voice transcript, scrub before saving, and put safeguarding and policy rules in the voice prompt. Consider `create_response:false` with a server gate |
| 4 | Appointment booking into Outlook is switched off (`calendar.ts:9` `LIVE_BOOKING_IMPLEMENTED=false`). Appointments become leads with no diary entry | 5 | Blocker | Decide for 10/12: either finish and test Graph appointments, or launch with callbacks only and tell the customer |
| 5 | Per-customer 500 a day and 20 a minute hard limits (two copies), plus 60 messages per conversation, all hard 429s, against "no hard limit" | 10, 16 | Blocker | Raise or remove for the first customer; turn limits into alerts and abuse controls; align help |
| 6 | Best-seller capture does not exist. Tone transfer is the first example reply per step, 240 characters, figures removed | 2 | High | Build style capture from the chosen salesperson's transcripts into a persona block for Live |
| 7 | 15-minute voice hard cut-off with no warning; the client timer is 5 minutes on one path | 16 | High | Warn before the end and hand over gracefully, or lift the limit; make client and server agree; document it |
| 8 | Handover email excludes contact details and conversation (locked in by test LEAD-05); fixed template, not a brief; no confirmed-address flow; no retry on failure | 7 | High | New email with brief, details and transcript; verify addresses; retry and alert; add a help article |
| 9 | Voice asks for name, email and phone while the form is on screen; times shown when booking is "off" ("call me" opens the slot form); Live is never told the form was sent | 6 | High | Use the same contact rule for voice when a form is shown; never use the slot form under `callback_request`; send a form-sent event into the Live session |
| 10 | Switched-off features visible to the customer: menu items "Proactive messages", "Live conversations", "Detent Actions", "Shop and payments" (`workspaceNavigation.js:11,14,31,36`). Customer-enabled Detent Actions inject tools into Live; customer can turn on live handover | Leak | High | Add a platform day-one flag that hides these menus, help articles and Live tools |
| 11 | Flows are advisory on Live (model calls `conversation_guidance` if it chooses); instant replies linked to a step never return the visitor to their route; no instant replies on voice | 8 | High | Inject the current step into each turn rather than relying on a tool call; pop the route stack after an instant reply |
| 12 | Voice capacity: 30 calls for the platform and 2 per customer, behind one global lock and an unindexed lease scan; no cap on Live text sockets; tenant indexes probably not used on SQL Server | 10 | High | Raise caps, index leases, cap or pool text sockets, and check query plans on SQL Server before scale |
| 13 | Staff roles: any administrator can edit plans and prices and switch off the whole platform; missing `staff_role` reads as owner; several staff actions unaudited | 12 | High | Enforce `requireStaffRole('owner')` on those actions; default missing roles to administrator; audit the missing actions |
| 14 | Billing and cost data gaps: Live voice minutes lost on a process crash (billed as 0); Live text has no provider cost record; realtime rate unpriced | 11 | High | Write call seconds periodically, reconcile open records, record Live text usage, seed rates |
| 15 | Prompt injection check never runs on Live text; no "never say booked unless confirmed" rule in the Live prompt; upload "Awaiting approval" shown while still processing | 3, 5, 9 | Medium | Move `suspiciousQuestion` before Live; add a booking-claim rule; fix `KnowledgePanel.jsx:13` and the two other misleading strings |
