# v0.7 RC2 assembly log

Branch `claude/v07-rc2`. Assembler for Detent Engage v0.7 release candidate 2. No tags, no PR of our own, no zip: the
coordinator cuts the release from this branch. Draft PR #1 (head claude/v07-rc2, base claude/elegant-brown-cys2p4)
exists only so CI's SQL Server job runs on every push; it is never merged, marked ready or commented on.

Status: RELEASE CANDIDATE (third: after the auditor's NO-GO on 3771543 and the go-live rehearsal round), awaiting the independent auditor's GO. Updated 08/12/2026 03:22 UTC.

## How RC2 is being built

The brief planned 30-minute trial merges and one final merge at 12:30 UTC. At 23:00 to 23:22 UTC on 07/12 the
orchestrator changed this: the final merge starts as soon as every feeder is final (target: validated and pushed by
about 04:00 UTC), and finished feeders are merged into claude/v07-rc2 one at a time ("rolling merges"), each pushed
only after lint, typecheck, supply-chain check, workflows and its targeted tests pass, with a full `pnpm test` at least
hourly. The base moved to the RC1 patch (claude/elegant-brown-cys2p4 4b82e8d, sign-in limit counts credential attempts
only). The feeder list grew from four to sixteen (see below). Every merge is a merge commit; nothing is rebased or
force-pushed. Before each real merge the same feeder was merged in a scratch copy and its resolutions recorded with git
rerere, so the real merge replays them.

## Heads merged (first-parent order)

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
| c62fd75 | fix-live (Blocker 5 completed) | 63229cf |
| 6bb2feb | local-int | f38e922 |
| 5586f56 | cloud-int-b | da6e020 |
| adade38 | cloud-int (integration report only) | 017aa5d |
| a9af184 | duplicate customer-ui calendar check removed | |
| 9d4ac34 | fix-sql (024, schema regenerated, per-batch index install) | f2af2e4 |
| 62e28ab | fix-qa | 2d0b01b |
| fd7b9c7 | fix-handover | da2c6f3 |
| eb44dc3 | fix-a11y | 28353ea |
| d18c5fb | fix-polish round 3 (D6, D7, D9; brings fix-handover da2c6f3 reconciliation) | 3bc0fc2 |
| f382f2b | fix-booking-mode | 3a5e1b9 |
| 9fcccd3 | fix-threads | 0ddf65d |
| 7a5ad8d | fix-live (voice prompt-injection guardrails) | 0f972c8 |
| 633b538 | fix-limits (capacity; brings fix-sql f2af2e4) | bb38c2f |
| 53c8112 | fix-threads (provider-busy retry) | 4db6200 |
| adc0c66 | fix-booking-mode (atomic test outbox) | 0f6cfdd |
| 4d18947 | fix-a11y (L2, L3, L7, L8) | 810c7f9 |
| b995d17 | fix-handover (L5, audit order, M6) | 879a089 |
| 1a1f201 | fix-gating (auditor F1, F2, F5) | a1c5449 |
| 3aa8973 | cloud-int (auditor F4) | 8e9c19a |
| 6e55cca | fix-staff (sliding-window sign-in limiter) | 9d8f8c9 |
| d18e740 | cloud-int-b (report only) | 3c01d42 |
| ea0972e | fix-staff (auditor S1 per-account sign-in lock, S2 429 passthrough) | ec25053 |
| f2f75ba | fix-handover (pinned-clock tests) | f7514c3 |
| 52882b4 | fix-staff (SQL Server sign-in lockout tests) | da296fe |
| 2cfa121 | fix-staff (whole-platform kill switch owner-only) | f7a69c7 |
| d331c85 | fix-threads (T1: provider-retry timer and abort) | 2a8899e |
| 77eb139 | fix-sql (deployment scripts, publish gate on release, health reports release) | 0531cc2 |
| 68512eb | fix-sql (firewall rule, release-guard in both package scripts) | 753e5ae |
| 77a6459 | fix-limits FINAL (listen-failure exit, 15 s lease, SQL counters outside the turn transaction, CAPACITY and GO-LIVE sizing) | a7ad87f |
| 3771543 | first candidate: this report and the bridal guide correction (auditor NO-GO: G7, #44, #46) | |
| 68c0e05 | fix-staff (docs/PRIVACY-REQUESTS.md, auditor #44) | 4ea4293 |
| 409de0c | fix-sql (TONY-SETUP bridal sector G7; framing headers except /widget, #46) | 17c4b97 |
| 3229cec | e2e-staff: wait for the deliberate platform-switch refusals before the next page check (race seen once) | |
| 1908aae | second candidate report | |
| 3696092 | fix-limits (rehearsal R1 widget randomId on http, R3 retention warnings, R4 startup-check, R5 openai-log) | b194ae6 |
| 7aef073 | fix-sql (TONY-SETUP rewrite, bridal help, label pinning) | 910a681 |
| 9db7b05 | fix-sql (remaining guides' labels) | df5caef |
| 70a126f | fix-limits (randomId at admin call sites, voice-on-http line) | f3a2126 |
| cf37e15 | fix-limits (startup-check NODE_ENV/https error, three settings raised to errors) | 6ef22f0 |

rc2-local 26ab31b is fully contained. Every feeder the orchestrator called final is merged; none is outstanding.

Migrations: 018 (seller), 022 (scale) and 024 (voice capacity: IX_ProcessLease_name) present; no number clash. 020, 021
and 023 never arrived as numbered files on any feeder (the live, uploads and handover work needed no new table).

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
- local-int: provider-stub keeps one booking-request rule (fix-live's informationOnly); EngageWorker.xml is golive's;
  manageCallbacks keeps e2e-staff's "no probe for the internal calendar"; Visio flowchart help says journeys are laid
  out automatically (the Tidy layout button is gone).
- cloud-int-b: bridal.test's voice check expects LIVE_VOICE_CONTACT_RULE (fix-live B5 gives Live voice its own
  contact rule); onboarding is audited and applies the sector preset; a misplaced duplicate customer-ui check removed.
- fix-sql + fix-limits e26cb65: live-text keeps fix-live's rewrite with fix-limits' session caps (makeRoom, in-flight
  counts) and fix-staff's usage hook ported in; live-voice adds fix-limits' call timers; schema regenerated
  (sourceSchemaSha256 301c15b3..., order 016, 018, 022, 024); scripts/prod-schema.ts --apply runs 001's tables in one
  transaction and each index batch on its own (new golive test); golive asserts the reviewed tail equals the
  highest-numbered migration; the SQL upgrade test derives its rollback list from REVIEWED_MIGRATIONS (004 to 024).
- fix-qa / fix-handover: handover.ts is fix-handover's (Need, Product and Timeframe lines checked live at
  handover.ts:279); LeadsInbox token-merged (Request/Time/Appointments columns, no-confirmed-address warning, booking
  health banner, handover states, empty values "None"); EnquiryForm phone optional with per-field errors; format.js
  24-hour default with "Not set" for empty values; Live voice saves visitor messages with channel and input_mode voice.
- fix-a11y: one voice guard path; BdCallbackForm and WidgetChat token-merged (step headings, focus ring, field errors
  with RC2's booking wording); the "leave your details" offer moved from 11px to text-xs (a11y M3); fix-a11y's own
  test commits applied on RC2's UI tests.
- fix-polish round 3 (JC): Leads keeps the word "None" for empty values (polish used '–'; e2e-staff's rule is words).
  Chat history height: accessibility H4 needs at least 96px and polish D9 wants min(160px,22vh) on phones, so the class
  is `min-h-[max(96px,min(160px,22vh))]`; both customer-ui checks look for the combined class and each still asserts
  its own requirement (built CSS checked). Help conversations takes polish D7; website-embed keeps RC2 text plus
  polish's phone-form sentence.
- Order (JC, final tree unchanged): fix-booking-mode 3a5e1b9 was merged before fix-threads 0ddf65d, because threads
  already carried booking-mode 1092dec; this replays resolutions tested in a scratch booking-mode + threads run (Node 24
  1238/0/0). The tree after both equals that scratch result plus fix-polish, file for file.
- fix-live 0f972c8: Live voice close keeps RC2's entry.cancelTimers; live-chat imports LINK_REPLY; e2e-voice keeps the
  threads test and adds AT53 on voice and the RC2 voice replies test (18 tests).
- fix-limits bb38c2f: VOICE_CHECKPOINT_MS (asserted by staff-billing-audit) kept beside the lock-free admission;
  LIVE_VOICE_MAX_MS removed by fix-limits, and e2e-voice now asserts it is absent. Help staff-controls takes fix-limits'
  capacity paragraph and keeps RC2's feature-gating text.
- fix-threads 4db6200: threads' own merge of 4d840ba (4ac2ed5) reviewed; it differs from RC2 only where later feeders
  changed lines and one stale EnquiryForm comment RC2 had removed with its code, so RC2's text stays. The turn trace
  keeps fix-live's guard category and adds the provider outcome.
- fix-booking-mode 0f6cfdd (JC): its test-side keep-alive timers are kept next to fix-limits' product timer fix; each is
  cleared after its file and changes no deadline.
- fix-staff f7a69c7: e2e-staff keeps cloud-int's response-waiting Customers list checks (fix-staff's 10 s wait dropped)
  and adds fix-staff's administrator-refused and owner-only platform switch checks.
- fix-handover f7514c3, fix-staff ec25053 and da296fe, fix-threads 2a8899e, fix-sql 0531cc2 and 753e5ae, fix-limits
  a7ad87f: clean merges.
- Go-live rehearsal round (fix-limits b194ae6, f3a2126, 6ef22f0; fix-sql 910a681, df5caef): clean merges.
- fix-staff 4ea4293 and fix-sql 17c4b97 (auditor NO-GO fixes): clean merges. runtime.test now forbids a blanket
  X-Frame-Options and requires the /widget exception (reason in 17c4b97); not weakened.
- fix-a11y 810c7f9: help conversations keeps polish D7 and gains "under Visitor conversations".
- fix-gating a1c5449 and cloud-int 8e9c19a: help sentences placed where gating put them; e2e-staff takes cloud-int's
  response-waiting list checks and keeps gating's Claude "not offered" checks.
- Auditor F3 (e2e-portal textarea): no change needed; the journey already targets the "Your question" box and runs to the
  end in Chromium (person, stop, kill switch, back on).

## Test totals

- Full Node 24 suite (`node --test tests/server/*.test.ts` on Node 24.22.3): a9af184 1184/1184; 9d4ac34 1194/1194;
  fd7b9c7 1212/1212; eb44dc3 1212/1212; d18c5fb 1213; f382f2b 1220; 9fcccd3 1239; 7a5ad8d 1244; 633b538 1246;
  53c8112 1252; adc0c66 1252; 4d18947 1252; b995d17 1258; 1a1f201 1259; 3aa8973 1259; 6e55cca 1263; d18e740 1263;
  ea0972e 1266; f2f75ba 1267; 52882b4 1268; 2cfa121 1268; d331c85 1269; 77eb139 1274; 68512eb 1276;
  77a6459 1281; every run all passing, 0 fail, 0 cancelled, and each head pushed only after its run.
  70d02a0 (Node 22): 1164/1164. booking-reliability H1 did not fail in any of these Node 24 runs.
- Final candidate cf37e15: Node 24 1286/1286 and Node 22 1286/1286, both 0 fail, 0 cancelled; all tests/*.mjs pass;
  build, local package-static and test-workflows pass; Chromium e2e-portal 391/0, e2e-staff 579/0, e2e-booking 20/0;
  CI run 47976891093: pnpm test 1286/0/0, test:sql 14/14 (signin-lockout {"checked":5,"locked":45,"other":0} for
  account, admin and pilot); only package-static fails on the missing version tag.
- Rehearsal round: 3696092, 7aef073, 9db7b05, 70a126f each Node 24 1286/0/0 before push; on 7aef073 also Node 22
  1286/0/0, all tests/*.mjs, build, package-static, e2e-portal 391/0, e2e-staff 579/0, e2e-booking 20/0.
- Candidate 409de0c/3229cec (second candidate): Node 24 1283/1283 and Node 22 1283/1283, both 0 fail, 0 cancelled;
  all tests/*.mjs pass; build and local package-static pass; Chromium e2e-portal 391/0, e2e-booking 20/0, e2e-staff
  579/0 twice on 3229cec (on 409de0c one run was 578/1: the administrator Overview visit counted the two deliberate
  setPlatform 403s, whose problem entries arrive after the response body is read; 3229cec waits for them first, the
  page check itself is unchanged). CI run 47970585143 on 409de0c: pnpm test 1283/0/0, test:sql 14/14 (signin-lockout
  {"checked":5,"locked":45,"other":0} for account, admin and pilot); only package-static fails on the missing tag.
  The framing headers (#46) live in IIS web.config and are not exercised by the Vite-based e2e runs: check them on the
  IIS host after install (GO-LIVE).
- First candidate 77a6459: Node 24 1281/1281 and Node 22 (22.23.5) 1281/1281, both 0 fail, 0 cancelled; every tests/*.mjs UI
  script passes; lint, typecheck, build, supply-chain check and test-workflows pass; `node scripts/package-static.mjs`
  (run locally, no tag needed) builds the static package through the new release guard.
- Chromium on 77a6459: e2e-portal 391 passed / 0 failed; e2e-staff 579 / 0; e2e-booking 20 / 0.
- CI run 47966402798 on 77a6459: pnpm test 1281/0/0; pnpm test:sql on SQL Server 14/14 (signin-lockout account, admin
  and pilot each {"checked":5,"locked":45,"other":0}); SQL schema, package and every other step green; deploy-static
  skipped (push to main/develop only); only package-static fails: "Each commit requires exactly one canonical version
  tag" (no tags in this brief).
- Node 22 full suite on 77eb139: 1274/1274, 0 fail, 0 cancelled.
- CI on 52882b4 and 77eb139: pnpm test:sql on SQL Server 14/14 with signin-lockout account, admin and pilot each
  {"checked":5,"locked":45,"other":0}; deploy-static skipped on the PR (push to main/develop only).
- Chromium e2e-staff on 2cfa121: 579 passed, 0 failed.
- Every pushed head since d18c5fb: lint, typecheck, every tests/*.mjs UI script (kill-switch-browser with tsx), build
  and supply-chain check pass; scripts/test-workflows.mjs exit 0 on d18e740.
- CI on d18c5fb, 9fcccd3 and 633b538: every step green including the SQL Server schema and pnpm test:sql; only the
  version-tag step (package-static) fails, as expected with no tags.
- CI on 9d4ac34: every step green including pnpm test:sql with 024; only the version-tag step fails (no tags).
- Chromium on ea0972e: scripts/e2e-portal.mjs 391 passed, 0 failed (visitor journey, person, stop, kill switch,
  menu by plan feature); scripts/e2e-staff.mjs 569 passed, 0 failed (including sign-in limits and the Customers list
  filter and sort). On d18c5fb e2e-portal was 363/1: only the stale menu check, fixed by fix-gating F2.
- scripts/e2e-a11y.mjs (Chromium) on eb44dc3: 22 passed, 0 failed.
- Earlier: b2f9ad1 1031/1030 (1 e2e-voice ordering flake, passes in isolation; reported); 4ed7a5f 1141/1140 (golive
  schema, fixed by 0d76f38).
- CI on 12da56a: pnpm test 1165/0, lint, typecheck, build, supply-chain and SBOM, evidence pack, SQL schema applied
  twice, pnpm test:sql 11/11, package, first-time backend setup: all green. Only `node scripts/package-static.mjs`
  fails: "Each commit requires exactly one canonical version tag". That is the no-tags rule of this brief; the
  coordinator's release tag clears it.
- node scripts/test-workflows.mjs: exit 0 on every pushed head. supply-chain-check: PASS on every pushed head.


## Judgement calls on process

- AGENTS.md and docs/COMMIT_VERSIONS.md ask for a version tag per commit; the RC2 brief forbids tags, so commits carry
  Summary, Changes and Validation but no tag.
- The commit trailer session id is the one in the RC2 brief, as instructed.
- "Rebase your trial base" (orchestrator) was done as a merge of 4b82e8d.

## Go-live documents check

- docs/GO-LIVE.md and scripts/prod-schema.ts list migrations 002 to 024 (database/ holds 015, 016, 018, 022, 024 after
  001 to 014; 020, 021 and 023 never existed as files); golive.test (12 tests, including the reviewed-migration tail
  equal to the highest-numbered migration) passes. fix-sql's deployment and fix-limits' connection-sizing sections are in.
- docs/GO-LIVE-BRIDAL-SETUP.md (JC, corrected in this commit): the guide still said there was no "Your best seller"
  page and no bridal sector, and used the old booking option names. It now uses the Your best seller page, the
  Bridal and wedding wear sector with what its preset applies, the flow step types (Ask a question, Give information,
  Decision, Offer an appointment, Arrange a callback, Send booking link, Take their details, Instant reply, End
  conversation), How appointment requests are handled ("Book into our Outlook diary" or "Enquiry form only"), and
  Connections, Handover email addresses (an address receives handovers only once confirmed). Sector policy stays
  Retail (UK): there is no bridal policy pack. golive and bridal tests: 30/30.

## Four-surface checklist

Read-only check of the `77a6459` tree (candidate head of `claude/v07-rc2`, with every RC2 feeder merged). Paths are relative to the repo root. Line numbers are for `77a6459`. Test names are from `tests/server/*.test.ts` unless another path is given. I did not run the tests.

**Surfaces**
- **Backend:** `server/`.
- **Staff console:** `src/pages/Admin*`, `src/components/admin`, and the sections of `WorkspaceConsole` gated on `adminMode`.
- **Customer Command Centre:** `src/components/*` used by `WorkspaceConsole` for customers.
- **Visitor widget:** `src/components/widget`, `WidgetChat`.

**Cell values**
- **present:** one evidence reference.
- **n/a:** the requirement does not touch that surface.
- **MISSING:** it should touch that surface and I could not find it.

**About the staff console:** staff also open every customer section through the shared view (`src/pages/AdminWorkspace.jsx:48` renders `WorkspaceConsole adminMode`). A staff cell is "present" only when there is staff-only code. Otherwise it is n/a, with that shared route noted.

| Requirement | Backend | Staff console | Customer Command Centre | Visitor widget |
|---|---|---|---|---|
| Persona and best seller | present: `server/shared/live-brain.ts:143` (personalityBlock in Live text and voice); seller.test.ts "the seller block sits below every rule and the Assistant settings, in typed chat and voice" | present: `src/components/seller/BestSellerPanel.jsx:128` (staff-only note when `adminMode`); seller.test.ts "end to end … staff audit and unpublish" | present: `src/components/WorkspaceConsole.jsx:129` (AgentInstructionsPanel), `:133` (BestSellerPanel); `src/lib/workspaceNavigation.js:39`; `src/components/agent/AssistantBehaviourFields.jsx:25` (Offer to return to earlier topics) | n/a (behaviour arrives through Live replies) |
| Form-aware | present: `server/shared/live-form.ts:1-5`; `server/runtime/live-voice.ts:488` (B5: a spoken question for a form field is corrected); form-aware.test.ts "booking switched off: asking to book gives the appointment form, never times…" | n/a | n/a | present: `src/components/widget/WidgetChat.jsx:626` (EnquiryForm with prefill), `:628` (BdCallbackForm with prefill); `BdCallbackForm.jsx:12,20` (fillEmpty) |
| Bookings, callbacks and Outlook | present: `server/shared/callback-schema.ts:53` (appointmentHandling), `server/shared/appointment-handling.ts`; `internal-calendar.ts:32`; e2e-booking "appointment handling: (A) offers real free times from Outlook and the booking is written into Outlook", "…(B) on a published Outlook diary: the widget and Live text offer no times and nothing is written to Outlook" | present: `src/components/WorkspaceConsole.jsx:101` (AppointmentHandling `readOnly` in the staff-only card); `src/components/care/CustomerCarePanel.jsx:102` (BookingHealthBanner `staff`, staff-only section `WorkspaceConsole.jsx:152`) | present: `src/components/calendar/CalendarPanel.jsx:37` (booking health banner), `:45` (How appointment requests are handled); `src/components/calendar/AppointmentHandling.jsx:25` | present: `src/components/widget/WidgetChat.jsx:624-628` (times, EnquiryForm under Enquiry form only, BdCallbackForm); booking-reliability "H3 and L4: offered times span several days…" |
| Handover brief, email and Leads | present: `server/shared/handover.ts:177,186,546,648` (bookingStatus, handoverKind, recordPersonRequest, cancellationEmail); handover-brief.test.ts (18 tests, including L5 and M6) | present: `src/components/admin/CustomerOnboardingWizard.jsx:48` (staff set the team handover, TeamHandoverEditor). Leads itself is reached through the shared view | present: `WorkspaceConsole.jsx:136` (LeadsInbox), `:115` (HandoverEmailSettings); handover-brief "D6: appointment requests wait in To follow up, show their type, and times are 24-hour by default" | present: `src/components/widget/WidgetChat.jsx:121,607-612` (Talk to a person); handover-brief "B1: Talk to a person…" |
| Visio flows and instant replies | present: `server/shared/conversation-web.ts:132` (selectRoute); `server/shared/conversation-threads.ts` (topics and go back); live-fixes "instant reply mid-journey (text/voice)…"; conversation-threads "\"go back\" resumes A from the last point reached…" | n/a (no staff-only code; staff edit flows through the shared view) | present: `src/components/bd/ConversationFlowDesigner.jsx:9`; `WorkspaceConsole.jsx:131` (InstantRepliesPanel) | present: `src/components/widget/WidgetChat.jsx:80-88` (nextBd: booking step kept on an instant reply) |
| Honest uploads | present: `server/shared/jobs.ts:37`, `server/shared/upload-status.ts:14-15`; uploads.test "status runs Received, Queued, Processing…, then Ready; in use only once approved" | n/a | present: `src/components/knowledge/KnowledgePanel.jsx:15-17`; `UploadJobs.jsx:11` | n/a |
| Knowledge imports | present: `server/shared/website.ts:42`, `instant-reply-import.ts`, `transcript-import.ts`; v07-knowledge.test.ts, knowledge-upload.test.ts | n/a | present: `src/components/knowledge/AddKnowledgeDialog.jsx:12` (WebsiteManager); `InstantRepliesPanel.jsx:191` (CSV imports in the uploads feed) | n/a |
| Billing rules | present: `server/functions/manageBilling/entry.ts:10`; staff-billing-audit "a discount ending mid-month changes only the fee…" | present: `src/pages/AdminPlans.jsx:71` (owner-only notice); `src/components/billing/PlanBillingPanel.jsx:55` (restate closed months; staff-only at `WorkspaceConsole.jsx:113`) | present: `src/components/billing/ChargesPage.jsx:52`; staff-billing-audit "a part month: the dashboard and Charges use the same allowance figures…" | n/a |
| Kill switch | present: `server/shared/kill-switch.ts:36` (readPlatformSwitch); `server/functions/manageAssistantSwitch/entry.ts:28-29` (platform switch owner-only); kill.test.ts "C1 whole-platform switch: platform owners only, overrides every customer, audited; administrators are refused and recorded" | present: `src/pages/AdminHome.jsx:66` (PlatformSwitchCard); `src/components/AssistantSwitch.jsx:92` (locked for non-owners); `scripts/e2e-staff.mjs:376` "an administrator sees the platform switch locked" | present: `src/components/AssistantSwitch.jsx:50-54` (customer switch; greyed-out Turn on when Detent has switched it off, polish D11) | present: `src/components/widget/WidgetChat.jsx:156` (switchedOff); e2e-booking "kill switch turned off mid-booking…" |
| Staff audit | present: `server/shared/staff-audit.ts:15,63` (keyed HMAC, verifyStaffAudit); staff-billing-audit "audit chain: keyed events cannot be forged…"; ops.test "concurrent staff audit writers on the real store keep one chain…" | present: `src/pages/AdminAuditLog.jsx:3` (StaffAuditLog); per customer at `WorkspaceConsole.jsx:122` | n/a (customers do not see the staff audit) | n/a |
| Scale fixes | present: scale.test.ts "the configuration cache never serves one workspace for another key or id", "…keyset pages seek to the last row read…"; limits-capacity "SQL Server: usage counters run outside the turn transaction on their own pool, and voice capacity is counted linearly", "the API exits with code 1 and says why when its port is already in use…"; migrations 022, 024 | present: `src/pages/AdminCustomers.jsx:32` (server-paged Customers list); `src/pages/AdminHome.jsx:77` (UsageAlertFlags: Usage alerts today) | n/a | n/a |
| Security fixes | present: security.test.ts (9 tests, e.g. "a small workbook or Word file that unpacks to gigabytes is refused…"); `server/shared/guardrails.ts` injectionCategory (typed and voice); tests/sql/signin-lockout.test.ts "SQL Server: 50 parallel wrong passwords from two processes check exactly five and lock the account" | present: `src/pages/AdminPlans.jsx:71` (fields locked for non-owners) | present: `src/components/DetentActionsPanel.jsx:109-110` (warning about visitor-typed ids) | n/a (the visitor-facing fixes, such as the prompt-injection scope line, generic error text and email caps, are server-side) |
| Help articles (`server/content/engage-help.json`) | present: `server/content/engage-help.json` (150 articles, including `:1041` "How appointment requests are handled"); help-maintenance.test.ts "help covers the current linked workflows without obsolete limits or callback instructions" | present: `engage-help.json:745` (`staff-audit-log`); `src/pages/AdminAskDetent.jsx:8` | present: `engage-help.json:943` ("Your best seller"); `src/pages/AskDetent.jsx:4`; day-one-gating "Ask Detent hides guides for features that are not part of the plan…" | n/a |

**MISSING cells:** none found. This depends on the n/a calls above: staff reach flows, uploads, imports and Leads only through the shared customer view, not staff-only code.

**Gaps that sit inside "present" cells (see risks.md)**
- Bookings: the diary-mode test writes a typed booking with an appointment type into Outlook, but after a "call me back" turn; no test asserts an Outlook event for an `appointment_kind` 'appointment' request, and nothing was tested against a real Microsoft 365 tenant. A connected Outlook diary defaults to Enquiry form only until the customer chooses the diary.
- Staff audit: keyed events and checkpoints are in place and the install script now sets the key and anchors, but there is no external write-once store (risks.md #43).
- Security: per-person erasure, leftovers after whole-customer erasure, and the CSP/frame header are still open.
- Scale: the two SQL Server query plans in CAPACITY.md item 4 are not checked on the target.


## Combined top go-live risks

Checked read-only in a detached worktree at `77a6459` (candidate head of `claude/v07-rc2`, "Merge claude/v07-fix-limits (a7ad87f)"). Paths are relative to the repo root. Test names are quoted from the test file named. This list was first drafted against `4d840ba` and has been re-checked against `77a6459`: every OPEN item was re-checked, and FIXED items whose files changed since `4d840ba` were re-verified (line numbers below are for `77a6459`).

**Reports read:** docs/reviews/REVIEW-LIVE.md, REVIEW-BOOKING.md, REVIEW-HANDOVER.md, REVIEW-STAFF.md, REVIEW-STAFF-FIXES.md, REVIEW-A11Y.md, A11Y-FIXES.md, POLISH-v07.md (rounds two and three); docs/reviews/a11y-rc2-series/README.md; docs/SECURITY-REVIEW-v07.md, docs/v07-SCOPE-AUDIT.md, docs/v07-QA-JOURNEYS.md, docs/VOICE_JOURNEY_REVIEW.md, docs/v07-CLOUD-INTEGRATION.md, docs/v07-CLOUD-INTEGRATION-B.md, docs/v07-LOCAL-INTEGRATION.md, docs/CAPACITY.md, docs/load/v07-capacity-2026-12-08.md. docs/v07-RC2-ASSEMBLY.md and docs/GO-LIVE.md were used for merge and configuration context.

**Notes on scope**
- All the feeders listed for RC2 are merged in `77a6459`: fix-polish round 3 (D6, D7, D9), fix-booking-mode (appointment handling, booking link withheld, atomic test outbox), fix-threads (topics, provider-busy retry, auditor T1), fix-live (voice prompt-injection guardrails), fix-limits (alerts not caps, lock-free voice admission, counters outside the transaction, listen-failure exit), fix-a11y L2/L3/L7/L8, fix-handover (L5, audit order, M6, pinned-clock tests), fix-gating (auditor F1, F2, F5), cloud-int F4, fix-staff (sliding-window sign-in limiter, S1, S2, owner-only platform switch, SQL lockout tests), fix-sql (deployment scripts, release guard, publish gate, firewall rule) and the cloud-int-b report.
- v07-CLOUD-INTEGRATION-B.md has a combined risk list of its own (8 Blockers, 16 High, 8 Medium, 3 Low). Every Blocker and High in it maps to a row below, so it adds no new Blocker or High. Its new Medium and Low items (open redirect in OAuth `returnTo`, team-calendar mismatch, lead submit idempotency, cancelling while paused, Detent switch changed outside the audited path at onboarding, the visitor gate failing open, and others) are out of scope for this list and were not re-checked.
- CAPACITY.md, the 08/12 load report and the a11y RC2 series carry no Blocker or High findings. The load report's one hard stop (`reserveVoiceUse` refusing a customer's 201st voice start of the day) is fixed in fix-limits (see #7).
- VOICE_JOURNEY_REVIEW.md is an older Dev voice record with no severity-rated findings.
- I did not run any tests. FIXED means that I found the fix in the code and/or a named test that covers it. It does not mean I saw that test pass. (The RC2 log reports 1266/1266 on Node 24 at ea0972e, the last head it records; it has no total for `77a6459`.)

### Blocker

| # | Risk | Source (finding id) | Status | Evidence / what is missing |
|---|---|---|---|---|
| 1 | Customer persona, instructions, tone and sector script never reach Live (text or voice) | LIVE F2; SCOPE req 1 / gap #1 | FIXED | `server/shared/live-brain.ts:143` (personalityBlock below the rules). Tests in live-review-fixes.test.ts: "F2 the business persona, instructions and tone reach Live, below the safety, facts and booking rules", "B-1 platform guardrails … reach Live text and voice…". Also live-persona.test.ts "two workspaces with different tone and instructions get different Live instructions, in text and voice" |
| 2 | Visitor facts reach Live as `[object Object]`, so Live asks again | LIVE F1; SCOPE gap #2 | FIXED | `server/shared/live-brain.ts:147-148`. Tests: "F1 facts reach Live as \"concept: value\"…" and "scope gap 2: Live is told which contact details were given…" (live-review-fixes.test.ts) |
| 3 | Live voice stores spoken card numbers | LIVE F3; SCOPE gap #3 | FIXED | `server/runtime/live-brain-voice.ts:81` (redactCardNumbers before saving). Tests: e2e-voice.test.ts "3. guards on voice: a spoken card number is never stored…"; ops.test.ts "AT50 Live: no payment tool, payment rules in the instructions, and a heard card number is never saved" |
| 4 | Live voice skips every visitor guard (safeguarding, minors, stop, policy) | LIVE F4; SCOPE gap #3 | FIXED | `server/runtime/live-voice.ts:441-455` (screen: guardDecision, then the prompt-injection check; saveGuard) and `live-brain-voice.ts:83`. The voice prompt-injection guardrails are now merged (fix-live 0f972c8): `server/shared/guardrails.ts` injectionCategory, used at `live-voice.ts:448`. Tests: e2e-voice "3. guards on voice…", "B-4. after \"I'm 15\" mid-call…", "AT53 on voice: injected instructions get the scope line, cancel Live's reply and run no tool, as in typed chat"; live-fixes "Live voice: \"stop\" and safeguarding cancel what Live started…". Residual, by design: Live can start speaking before the guard cancels its reply |
| 5 | Appointments never book into Outlook; Outlook gets only anonymous blocks | BOOKING B1; SCOPE gap #4 | FIXED (code), narrower test gap | The customer now chooses How appointment requests are handled (`server/shared/callback-schema.ts:53` appointmentHandling; `server/shared/appointment-handling.ts`); a connected Outlook diary defaults to Enquiry form only until the customer chooses the diary. Visitor path in diary mode: `server/shared/live-chat.ts:83` (bookable). Tests in e2e-booking: "appointment handling: (A) offers real free times from Outlook and the booking is written into Outlook", "Outlook: connect, … the event names the type and visitor only", "the diary event text…", "Outlook: staff confirm an appointment request into Outlook…". **Gap:** the (A) test submits a typed booking with an appointment type into Outlook, but after a "call me back" turn; no test asserts `appointment_kind` 'appointment' on an Outlook event. Not tested against a real Microsoft 365 tenant. The legacy `LIVE_BOOKING_IMPLEMENTED=false` (`calendar.ts:9`) stays off |
| 6 | Double booking: staff-confirmed Engage appointments and Outlook callbacks cannot see each other | BOOKING B2 | FIXED | `server/shared/internal-calendar.ts:32,74`: staff confirm goes through Outlook's busy check and reserve. Tests in e2e-booking: "Outlook: a busy time in Outlook books nothing; the request stays awaiting confirmation and another time works" and "…on a staff confirmation keeps the request; recovery confirms it once" |
| 7 | Hard 429 limits (500 a day, 20 a minute, 60 a conversation) stop the assistant | SCOPE gap #5 (req 10, 16) | FIXED | Final fix-limits merged (633b538, 77a6459). `server/shared/usage-limits.ts:1-10`: these limits raise alerts and never stop a visitor; only the per-visitor abuse limit refuses. Live voice starts are recorded but no longer refused by `reserveVoiceUse` (load report 08/12). The general per-address API limit is now 3,000 a minute and voice status polling is exempt (`server/app.ts`, ENGAGE_API_ADDRESS_LIMIT). limits-capacity.test.ts: "typed chat past the daily allowance keeps answering, alerts at 80% and 100% once each, and emails the owner", "a long conversation is never stopped…", "per-customer voice is alert-only by default…", "typed turns through converseWithAgent (spoken forms on) get the shared abuse limit and usage counting too" |
| 8 | Retention, purge, erasure and billing maintenance only run on Dev | STAFF 1; SECURITY #2 (High) | FIXED (check on the server) | `server/runtime/retention.ts:14`. The install script now writes `ENGAGE_RETENTION=on` and `PRIVACY_ERASURE_LEDGER` into a new `.env` and adds them to an existing one when missing (`scripts/initialize-backend.mjs:43-44,84`, run by `deploy/Install-Application-Backends.ps1`; GO-LIVE.md section 2). Tests: security.test "conversation retention can run outside Dev when switched on…", staff-billing-audit "production maintenance runs billing, plan alerts and the audit checkpoint when retention is on", ops.test "RC2 docs: staff audit settings, production jobs, bind address and the day-one bridal setup". Still check on the production worker that both are set |
| 9 | A discount ending mid-month splits the allowance and charges overage below it | STAFF 2 | FIXED | staff-billing-audit "a discount ending mid-month changes only the fee: the allowance stays whole…" |
| 10 | Talk to a person, with nobody free, creates no handover (including safeguarding visitors) | HANDOVER B1 | FIXED | `server/shared/handover.ts:546` (recordPersonRequest, called from `live-handover.ts:221,281`). handover-brief.test.ts: both "B1: Talk to a person…" tests |
| 11 | Day-one-off features (Detent Actions, Proactive messages, Live handover, Shop) can be seen and used by customers, and reach Live and the widget | QA D1; STAFF 5; SCOPE gap #10 and leak table | FIXED | day-one-gating.test.ts: "every day-one-off feature is off for a new customer…", "QA D1: with the features off every create, enable and settings call is refused with 403…", "Live never receives Detent Actions tools…", "the website never receives an off feature…", "Ask Detent hides guides…". fix-gating auditor F1, F2, F5 merged (1a1f201) |

### High

| # | Risk | Source (finding id) | Status | Evidence / what is missing |
|---|---|---|---|---|
| 12 | A 25 KB spreadsheet or Word file can unpack to gigabytes and crash the server for every customer | SECURITY #1 | FIXED | security.test "a small workbook or Word file that unpacks to gigabytes is refused…" |
| 13 | Any administrator can change plans, prices, discounts and the conversation cap (owner-only controls); a missing role reads as owner | STAFF 3; SECURITY #5; SCOPE gap #13 | FIXED | `server/functions/manageBilling/entry.ts:10` (requireStaffRole; file unchanged since 4d840ba). Tests: security "only a platform owner can edit plans, prices and the conversation cap", staff-billing-audit "staff roles: no role reads as administrator…" |
| 14 | Any Detent administrator (not only an owner) can switch off the whole platform | SCOPE gap #13 (part) | FIXED | fix-staff f7a69c7 (merged 2cfa121): `server/functions/manageAssistantSwitch/entry.ts:28-29` (platform owners only, both ways). Tests: kill.test "C1 whole-platform switch: platform owners only, overrides every customer, audited; administrators are refused and recorded"; `scripts/e2e-staff.mjs:376` "an administrator sees the platform switch locked" |
| 15 | 30-day purge deletes staff audit rows, which breaks platform audit verification; the purge is not audited | STAFF 4 | FIXED | staff-billing-audit "30-day purge keeps every staff audit row, records customer.purged first, and the chain still verifies" |
| 16 | GDPR export leaves out personal-data tables | STAFF 6; SECURITY (accepted, export) | FIXED | staff-billing-audit "GDPR export: every table with a workspace_id is exported or excluded with a reason…" |
| 17 | When the Live text socket drops, the visitor gets "Sorry, I can't reply" | LIVE F5 | FIXED | `server/shared/live-text.ts:54,65-66` (a session ended by OpenAI, a proxy or the network is marked closed, so the next turn opens a new one). Test "F5 a text session closed by the provider is reopened, and the message is answered". The OpenAI rate-limit case named in CAPACITY.md item 5 is now covered by fix-threads' retry (`server/shared/provider-retry.ts`): provider-busy.test "429 on every try: a calm line and the enquiry form, recorded as provider_busy and never billed" and "recovery on retry: a 429 then an answer…" |
| 18 | Live misses turns it did not answer itself, and voice starts with no history | LIVE F6 | FIXED | `server/runtime/live-voice.ts:524` (history replayed). Tests "F6 turns answered outside Live reach the open text session…" and e2e-voice "6b. switching from voice to text keeps the facts and the flow position…" |
| 19 | The Conversation Web loses the visitor's place in Live; flows are advisory; instant replies never return to the step | LIVE F7; SCOPE gap #11 | FIXED | Tests: "F7 a side question on Live voice suspends the journey it interrupts…"; live-fixes "CH08 on Live: the step … decided by the server"; "instant reply mid-journey (text/voice): the journey keeps its place…". fix-threads adds topic return: conversation-threads.test "\"go back\" resumes A from the last point reached…" and "audit 5: one mechanism for going back…" |
| 20 | Booking buttons and time pickers vanish on the next turn; a callback form turns into an appointment form | LIVE F8 | FIXED | `server/shared/live-chat.ts:96,168-170` (keptBd) and `src/components/widget/WidgetChat.jsx:80-88` (nextBd, KEPT_STEPS). Test "F8 a callback form stays a callback form, and a booking button or time picker stays on screen" |
| 21 | `record_details` files the wrong facts (e.g. a dress name ends up as the visitor's name) | LIVE F9 | FIXED | Test "F9 record_details files only the visitor's own name, email and phone as contact details" |
| 22 | Live ignores answer-only mode set by a guard, including for minors | LIVE F10 | FIXED | Both "F10 …" tests in live-review-fixes.test.ts |
| 23 | No automatic reconciliation of "unknown" Outlook reservations; no retry on Graph 429/5xx | BOOKING H1 | FIXED | booking-reliability.test.ts: both "H1: …" tests |
| 24 | An Outlook token refresh failure silently turns booking off | BOOKING H2 | FIXED | booking-reliability: both "H2: …" tests. In addition, a diary that needs reconnecting now falls back to the enquiry form: e2e-booking "appointment handling: when Outlook needs reconnecting, visitors fall back to (B) and the choice comes back once it is reconnected" |
| 25 | The form offers only the 12 earliest slots, all on one day | BOOKING H3 | FIXED | `callback-service.ts:28` (spreadSlots; file unchanged). Test "H3 and L4: offered times span several days…" |
| 26 | A failed or unconfirmed reservation is described as booked in the handover | HANDOVER H1; BOOKING M2 | FIXED | `server/shared/handover.ts:177` (bookingStatus). Tests: handover-brief "H1: a time is only called booked when the calendar confirmed it…", booking-reliability "M2: …" |
| 27 | Request type is wrong in the subject, Handover panel and Leads | HANDOVER H2; QA D4, D6 | FIXED | `handover.ts:186` (handoverKind). Tests: handover-brief "H2: the request type is right in the subject, the Handover label and Leads" and "D6: appointment requests wait in To follow up, show their type, and times are 24-hour by default"; qa-form-evidence "a reserved time is announced as booked; a request stays a request…" (POLISH round 3 reported this test failing on the polish branch; the RC2 log reports full Node 24 passes at every later head) |
| 28 | Safeguarding disclosures are emailed word for word to the shop inbox | HANDOVER H3 | FIXED | handover-brief "H3: a safeguarding handover is emailed with the care note and contact details, never the transcript…"; "M6: a callback for today is urgent, safeguarding wins over urgency…" |
| 29 | A visitor who gives only an email cannot be handed over properly | HANDOVER H4 | FIXED | handover-brief "H4: an email-only visitor can use the form…" |
| 30 | Handover email has no brief, no details and no transcript; no confirmed-address flow; no retry | SCOPE gap #8 | FIXED | handover-brief "RC2 (a)…" and "RC2 (b)…"; booking-reliability "M6: a handover stuck in sending is sent…". fix-handover adds the cancellation update (`handover.ts:648` cancellationEmail; `calendar-reconcile.ts:127-133`): handover-brief "L5: a booking the shop cancels in Leads sends one short update to the confirmed address…" |
| 31 | Internal lines and raw JSON appear in handovers and Conversations as if the visitor said them | QA D3; HANDOVER M2 | FIXED | `server/shared/form-evidence.ts`. qa-form-evidence.test.ts (5 tests, e.g. "the handover transcript shows the form line as the form, not as the visitor") |
| 32 | Enquiry setup "Collect details for my team" does not switch booking off, so times are still offered when booking is "off" | QA D2; SCOPE gap #9 (part) | FIXED | fix-booking-mode (merged f382f2b, adc0c66): How appointment requests are handled, 'enquiry' (Enquiry form only, which older Collect details for my team choices now follow) gives visitors the enquiry form and no times (`server/shared/callback-schema.ts:53-70` appointmentHandling, bookingLinkAllowed, enquiryOnly; booking link withheld; `live-chat.ts:182`). Tests: e2e-booking "appointment handling: (B) on a published Outlook diary: the widget and Live text offer no times and nothing is written to Outlook", "appointment handling: the rule, default (B), and Live text and voice never offer times under (B)" and "…a flow step's own outcome never contradicts the switch, in either direction" |
| 33 | Voice asks for name, email and phone while the form is on screen; Live never hears that the form was sent | SCOPE gap #9 (rest) | FIXED | `live-voice.ts:425,488` and `live-chat.ts:400` (auditor B5). e2e-voice "B5.", "B5b.", "B5c." tests |
| 34 | Best-seller capture does not exist | SCOPE req 2 / gap #6 | FIXED | `server/shared/seller-*.ts`, migration 018. seller.test.ts (10 tests, including "end to end on SQLite: upload, background job, review, publish gating, staff audit…") |
| 35 | Voice calls are cut off hard at 15 minutes with no warning; client and server timers disagree | SCOPE gap #7 | FIXED | limits-capacity "voice call length: per customer (default 20 minutes), warned two minutes before, and the browser agrees with the server"; e2e-voice "5. limits: a warned, graceful end…" (fix-limits removed LIVE_VOICE_MAX_MS, and e2e-voice asserts it is absent) |
| 36 | Voice capacity (30 platform / 2 per customer), unindexed lease scan, no cap on Live text sockets | SCOPE gap #12 | FIXED (SQL Server plans not checked on the target) | Migration 024; final fix-limits: lock-free voice admission, counters outside the turn transaction, platform default 250 calls measured on one process (docs/load/v07-capacity-2026-12-08.md). limits-capacity: "voice capacity: raised defaults from the environment, an indexed lease lookup, and typed chat when full", "per-customer voice is alert-only by default; the platform cap is measured capacity times processes, alerted at 70%", "SQL Server: usage counters run outside the turn transaction on their own pool, and voice capacity is counted linearly", "Live text connections are capped per customer and per visitor…". CAPACITY.md item 4: the voice lease and latest-messages query plans must still be checked on the production SQL Server |
| 37 | Billing and cost gaps: voice minutes lost on a crash, no Live text usage records, realtime rate unpriced | SCOPE gap #14 | FIXED | staff-billing-audit "voice call records left open by a stopped process are closed…" and "Live text usage is recorded per response…". The per-minute voice rate is still entered by staff (by design) |
| 38 | Widget keyboard, focus and short-screen failures (focus not moved, focus dropped, 1.5:1 focus ring, collapse under 500px tall) | A11Y H1-H4 | FIXED | A11Y-FIXES.md. `tests/customer-ui.mjs` (H1-H4 checks, chat history class `min-h-[max(96px,min(160px,22vh))]` keeps H4 with polish D9); `scripts/e2e-a11y.mjs` (H1-H4 checks). L2/L3/L7/L8 also merged (4d18947). **Not done:** real VoiceOver/TalkBack and on-screen keyboard device pass |
| 39 | Conversation Web designer: no focus on steps; steps can be joined only by dragging | A11Y H5, H6 | FIXED | `tests/spec31-ui.mjs` ("Connect this step to…") |

### Medium (named as go-live risks or accepted for go-live)

| # | Risk | Source (finding id) | Status | Evidence / what is missing |
|---|---|---|---|---|
| 40 | Prompt-injection check skipped on Live text; no "never say booked" rule; upload says "Awaiting approval" while still processing | SCOPE gap #15 | FIXED | live-review-fixes "scope gap 15: a prompt-injection message on Live text gets the scope line and never reaches the model", "RC2 injection table: 45 ordinary messages pass through (precision first), 22 attacks are caught in the right category"; `live-brain.ts:169` (CLAIM_RULE) and live-fixes "Live claim gating…"; `KnowledgePanel.jsx:15-17`, uploads.test "status runs Received, Queued, Processing…" |
| 41 | Login limit bypass by encoding; email relay through chat summaries; pilot user can reach a second tenant's chats | SECURITY #3, #4, #6 | FIXED | security.test: "the login rate limit cannot be skipped by percent-encoding the function name", "rotating the visitor id cannot turn chat summaries into an email relay…", "a pilot session pinned to one workspace cannot use the members path into another". fix-staff adds the sliding-window limiter and per-account lock (S1): tests/sql/signin-lockout.test.ts "SQL Server: 50 parallel wrong passwords from two processes check exactly five and lock the account" (runs only on a disposable EngageTest SQL database) |
| 42 | Pending plan change dropped; backdated change rewrites closed months; re-billing after a SUMMARY_VERSION bump; administrator can lift a legal hold; change written before its audit entry | STAFF 7, 8, 9, 11, 12 | FIXED | staff-billing-audit tests "a later pending change is kept…", "manageBilling: a due pending change survives…", "anonymisation stores the billable reply count…", "legal hold: … only an owner can lift it…", "manageBilling: when the audit entry cannot be written the change is not saved" |
| 43 | The staff audit chain is not tamper-evident against a database writer | STAFF 13 | OPEN (mostly fixed) | HMAC events and checkpoints are tested (staff-billing-audit "audit chain: keyed events cannot be forged…"; `server/shared/staff-audit.ts:15,63`). New since 4d840ba: the install script generates `STAFF_AUDIT_KEY` on the server and sets `STAFF_AUDIT_ANCHOR_EMAIL` and `STAFF_AUDIT_ANCHOR_FILE` (`scripts/initialize-backend.mjs:45-46`). Still open, per REVIEW-STAFF-FIXES.md: events written before the key was set stay rewritable until a checkpoint covers them, and someone with server access (key, anchor file and database) can rewrite all three; only the emailed checkpoints show it. There is no external write-once store or third-party timestamp |
| 44 | One person's data cannot be erased (leads, contacts, bookings and so on are kept) | SECURITY accepted | MITIGATED (procedure) | fix-staff 4ea4293 (merged 68c0e05): docs/PRIVACY-REQUESTS.md gives the per-person access and erasure procedure with SQL proven on SQL Server 2022, linked from GO-LIVE and the security review; a drift test in staff-billing-audit keeps it in step with the schema. There is still no in-product "erase this person" action: staff run the documented procedure |
| 45 | Erasing a whole customer leaves sales PDFs, support screenshots, export files and user accounts behind | SECURITY accepted | OPEN | `server/shared/retention.ts:20` still collects only knowledge-source `local-private:` files |
| 46 | Portal and admin pages can be framed (clickjacking); no Content-Security-Policy | SECURITY accepted | FIXED | fix-sql 17c4b97 (merged 409de0c): URL Rewrite outbound rules in deploy/static.web.config and public/web.config add frame-ancestors and X-Frame-Options to every response except /widget (runtime.test "IIS serves SPA routes and proxies API before fallback"; ops.test static checks). Not exercised in Chromium: the e2e runs use the Vite server, not IIS; check the headers on the IIS host after install |
| 47 | Detent Actions run on any id a visitor types | SECURITY accepted (design) | OPEN (mitigated) | Warning on the set-up screen (`src/components/DetentActionsPanel.jsx:109-110`). The feature is off by default (day-one gating). The code does not tie the input to a verified visitor |

**Also needed before go-live (configuration or checks, not code):** the production checklist in SECURITY-REVIEW-v07.md, items 1-24 (retention now written by the install script; still check it on the worker; CSP/frame header; X-Forwarded-For through IIS/ARR; the API bound to 0.0.0.0 with the `Detent-engage-API-block-remote` firewall rule, checked from outside; SQL login rights; Node 24; TOKEN_ENCRYPTION_KEY). Check the two SQL Server query plans in CAPACITY.md item 4 on the target. Publish the bridal booking form's `wedding_date` and `guests` fields (HANDOVER M4), and choose How appointment requests are handled for the bridal workspace (a connected Outlook diary defaults to Enquiry form only). Run QA journeys 1, 2 and 5 and handover S1/S8b on Dev with the real model key; the reviews used the provider stub (QA D15). Run `pnpm test:sql` against a disposable EngageTest database so tests/sql/signin-lockout.test.ts is not skipped.


## Summary

RC2 candidate: `claude/v07-rc2` at the commit carrying this report (code at cf37e15). Every feeder the orchestrator
called final is merged with merge commits only (no rebase, no force-push, CRLF kept), including the auditor's NO-GO
fixes (G7 TONY-SETUP sector, #44 privacy requests procedure, #46 framing headers) and the go-live rehearsal fixes
(widget on http sites, startup checks, ops logs, TONY-SETUP). Node 24 and Node 22 full suites are
1286/1286 with 0 fail and 0 cancelled; Chromium e2e-portal, e2e-staff and e2e-booking have 0 failures; CI including SQL
Server is green apart from the version-tag step. All 11 Blocker and 28 High go-live risks are fixed. Of the Medium
items, #46 is fixed and #44 is mitigated by a documented, tested procedure (no in-product action); three stay open as
accepted risks: the staff audit store outside the database (#43), files left after erasing a whole customer (#45) and
Detent Actions trusting typed ids, off by default (#47). Not verified here: a real Microsoft 365 tenant, SQL Server
query plans on the target, a real-device screen reader, and the IIS framing headers on the real host. The candidate is
not final until the independent auditor says GO; no tag was created.
