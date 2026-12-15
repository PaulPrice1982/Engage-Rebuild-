# Builds six to eight: audit checklist

Auditor's checklist for Detent Engage builds six, seven and eight. Base studied: `claude/build6-int` at `3e6eab9`
(2026.12.11v0.1). This file holds no product code. A build is released only on the auditor's GO, and GO needs zero
HIGH and zero MEDIUM findings open.

Severity:
- HIGH: breaks a non-negotiable, leaks data or credentials, crosses tenants, or a visitor sees something wrong.
- MEDIUM: a setting saved but never used, a screen that cannot be reached, a runtime value nobody can edit, help
  that does not match the code, a missing rollback, or a weakened test.
- LOW: wording, tidiness, small gaps with no effect on a customer or visitor.

Each finding is reported as: number, severity, `file:line`, why it matters, what to fix.

## 1. How each merged SHA is audited

1. `git fetch origin <branch>` and diff the merged SHA against the previous audited SHA (`3e6eab9` for build six).
2. Read the commit message: version, annotated tag, Summary, Changes and Validation sections (docs/COMMIT_VERSIONS.md).
   Validation claims must be ones that were run. No reused skip-CI markers.
3. Run, on the merged SHA: `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm test:workflows`, `pnpm lint`,
   `pnpm typecheck`, `pnpm build`, and `pnpm test:sql` where SQL changed. Record pass or fail with output.
4. Walk every changed setting end to end (section 2), then the non-negotiables (sections 3 to 8).
5. Send numbered findings to the coordinator. Re-check each fix on its new SHA; never mark a finding closed on the
   strength of a description.

## 2. Three front ends: every change, end to end

For each new or changed setting, field or behaviour, trace and record:

| Step | Where to look | Pass when |
|---|---|---|
| Customer console can set it | `src/components/bd`, `knowledge`, `seller`, `agent`, `src/pages/Portal.jsx` | A reachable screen edits it, with validation and a saved state that reloads correctly |
| Staff console can see it (and set it where staff should) | `src/pages/Admin*.jsx`, `src/components/admin` | Visible on the customer record or the relevant staff page |
| Server stores it | `server/functions/manage*`, `server/runtime/store.ts` | Written only for the caller's workspace, permission checked |
| Runtime reads it | `server/shared/live-brain.ts`, `live-chat.ts`, `live-turn-plan.ts`, `conversation-web.ts`, `server/functions/chatWithAgent`, `converseWithAgent` | The value actually changes what the visitor gets |
| Widget shows it (desktop and phone) | `src/components/widget/WidgetChat.jsx`, `src/pages/Widget.jsx`, `src/components/embed/buildSnippet.js` | Seen at 1280 px and 390 px; `pnpm test:e2e:widget-layout` passes |
| Help covers it | `server/content/engage-help.json` | Article matches menus, buttons, defaults, validation, permissions and voice behaviour |

Specific hunts:
- [ ] Settings saved but never read: grep each new field name across `server/shared` and `server/functions`; a field
      with a writer and no reader is MEDIUM.
- [ ] Runtime reads that nobody can edit: grep new `workspace.<field>` / `behaviour.<field>` reads in the Live path;
      no console control is MEDIUM (HIGH if it changes what a visitor is told).
- [ ] Unreachable screens: every new component is imported and routed or tabbed from `Portal.jsx` or an `Admin*` page,
      and is visible to the roles meant to use it.
- [ ] Staff console parity: staff can see any new customer setting on the customer record.
- [ ] Phone: launcher, panel, input, cards and forms usable at 390 px with the keyboard open; no horizontal scroll.
- [ ] Embed: `buildSnippet.js` output unchanged unless intended; a snippet change needs a help update and a note for
      customers who already installed the old one.

## 3. Reply content

- [ ] Customer-written replies are verbatim. Instant replies (`approvedAnswers`, `server/shared/live-chat.ts:58`),
      next-step messages, team handover lines, the "don't know" line and form acknowledgements reach the visitor
      byte for byte. Check every path: instant, checked, Live text, Live voice, streamed parts, cache hits, warm cache.
      No model rewording, no appended follow-up glued into the customer's text unless the spec allows it
      (`instantFollowUp`, `live-turn-plan.ts`).
- [ ] No figures outside approved knowledge. `numbersIn` (`conversation-web.ts`) and the Live figure audit
      (`FIGURE_LOOKUPS`, `live-brain.ts`) cover every new lookup or card that returns prices, sizes or dates. Any new
      tool that returns business figures must be added to `FIGURE_LOOKUPS`. Example conversations stay figure-free
      (`withoutFigures`).
- [ ] Voice never reads URLs. `VOICE_LINK_RULE` (`booking-method.ts`) and the voice line in `buildInstructions` stay
      in force; any new spoken text (holding lines, switched-off line, handover lines, next-step messages) is checked
      for URLs, email addresses and symbols before it reaches speech.
- [ ] Knowledge sources are never shown to visitors, but are kept on the message for the console audit trail
      (`Message.sources`, `knowledge_used`). See baseline finding B1.
- [ ] No claims about unshipped capability in replies, console copy or help.

## 4. Speed

Targets: instant replies under 1 s, checked replies under 2 s (target 1.5 s), holding line shown within 1 s.

- [ ] Any new await on the instant path (database read, lookup, kill-switch read) is measured. The platform switch
      is cached for 2 s (`kill-switch.ts:23`); a new per-turn read must be cached or parallel.
- [ ] Live timings (`timings.first_text_ms`, `total_ms`) recorded for the changed path; `docs/RESPONSIVENESS.md`
      method used, real measurements only.
- [ ] Holding line: typed chat `SLOW_REPLY` in `WidgetChat.jsx`; voice `LIVE_VOICE_HOLDING_MS`. A change must not
      push the first visible text past 1 s.
- [ ] `CORE_BUDGET` (`live-brain.ts`) and `MAX_TOOL_ROUNDS` not raised without a measured reason.

## 5. Kill switch and visitor endpoints

- [ ] Every new visitor-callable function is added to `VISITOR_FUNCTIONS` (`server/shared/kill-switch.ts:80`).
      A visitor endpoint missing from that list keeps working when the assistant is switched off: HIGH.
- [ ] `visitorGate` only runs when `body.key` is a string. A new endpoint taking the key from the query string or a
      header bypasses the gate: HIGH.
- [ ] The gate still fails closed (`GATE_UNAVAILABLE`, 503) on a database fault.
- [ ] Customer, Detent and platform switches all reflected in the customer console, staff console and widget
      (widget draws nothing; open widget shows `SWITCHED_OFF_LINE`; live voice ended). `pnpm test:kill-browser`.
- [ ] Each switch change still audited (who, when, which switch, reason) in `kill-switch-admin.ts`.

## 6. Engineering rules

- [ ] Keys stored only as SHA-256 digests and never logged. Check new tokens, API keys and session secrets use the
      existing digest helpers (`admin-auth.ts:5 tokenHash`, `callback-schema.ts:7`). Grep new `console.*` and
      `JSON.stringify` log lines for key, token, password, secret, authorization.
- [ ] No card numbers anywhere: forms, `record_details`, transcripts, logs, exports. A visitor typing a card number is
      redacted before storage.
- [ ] Credentials never in model context, prompts or logs: nothing from `saveOpenAIKey`, `saveAnthropicKey`,
      `saveElevenLabsKey`, SMTP or calendar connections reaches `buildInstructions`, a tool result or a log.
- [ ] Tenant context: see baseline B3. Whatever the agreed mechanism, no new connection-wide or session-wide tenant
      setting; every new query filters by `workspace_id` through `server/runtime/store.ts`.
- [ ] Tenant isolation on every new query: new `filter`, `get`, `update`, `delete` calls carry the caller's
      workspace; ids from the request body are checked against it. Cross-tenant learning stays anonymised aggregates.
- [ ] Server binds `0.0.0.0` (`server/index.ts:31`, `HOST` default) and nothing changes that default.
- [ ] Migrations have rollbacks: each new SQL Server change has a down script and is reflected in
      `docs/SQLSERVER-SCHEMA.md` and the SQLite store (`store-sqlite.ts`). `pnpm test:sql` passes.
- [ ] CRLF kept in `server/content/engage-help.json` (base: 1143 CR characters, CRLF throughout). Check with
      `file` and a CR count; any LF-only line is a finding.
- [ ] One test file per CI gate; no test deleted, skipped or loosened without a stated reason in the commit message.
      Diff `tests/` for removed assertions, `.skip`, `todo`, widened tolerances and changed expected strings.
- [ ] All database access through `server/runtime/store.ts`. IIS serves only `dist`.
- [ ] No secrets or exported customer data in git; `local/engage.env` and `exports/` untouched.

## 7. Help and console copy

- [ ] Every user-visible change has its help article updated in the same change, or the commit says why none is
      needed (AGENTS.md).
- [ ] Help and console copy describe what the code does today: defaults, limits, who can change it, voice behaviour.
- [ ] No claims about unshipped capability, in help, console tooltips, empty states or the widget.
- [ ] Help not reported as active until publication is verified.
- [ ] Plain UK English, no em dashes, in all new copy.

## 8. Retention and data

- [ ] New stored visitor data follows docs/DATA_RETENTION_AND_TELEMETRY.md (30 days history, 90-day archive,
      30-day post-contract deletion) and appears in customer export and erasure.
- [ ] Usage and cost figures are measured, never estimated or back-filled.

## 9. Baseline findings at `3e6eab9` (before build six)

These are already in the base. They are raised now so the builds can fix them or the coordinator can rule on them.

**B1. HIGH, open. Knowledge source titles are shown to visitors.** The coordinator has put the fix in build six scope; verify every path below on the merged SHA.
`src/components/widget/WidgetChat.jsx:724-735` renders `message.sources` as chips under each agent reply. The server
fills `sources` for visitors on several paths: `server/functions/chatWithAgent/entry.ts:483` (cache hit), `:547`,
`:642`, `:644` (streamed and early answers), `:585` (checked answer), `:704` (Conversation Web variant), and
`server/functions/converseWithAgent` returns `sources` in its JSON response. This breaks "knowledge sources are never
shown to visitors". Fix: stop sending `sources` in every visitor response and stream event (send an empty list or
drop the field), remove the chips from the widget, and keep `sources` and `knowledge_used` on the stored `Message`
for the console audit trail. Add a test that every visitor response path returns no source titles.

**B2. Resolved 15/12/2026 by the coordinator: the digest rule covers secret keys only; the public embed key stays as it is.**
`server/shared/access.ts:20` looks up `Workspace.embed_key` by its plain value. The embed key is public by design (it
is in the snippet), so this may be outside the "keys stored only as SHA-256 digests" rule. Coordinator to confirm the
rule covers secret keys only. Any new secret key in builds six to eight must be stored as a digest.

**B3. Resolved 15/12/2026 by the coordinator: on SQL Server and SQLite, check that no connection-wide tenant setting is added and every new query is scoped by workspace_id.**
Production is SQL Server and the local copy is SQLite; no code uses `SET LOCAL` or a session tenant context. Tenant
isolation is by `workspace_id` filters in `server/runtime/store.ts`. Coordinator to confirm how this rule applies.
Until then the check is: no new connection-wide tenant setting, and every new query is workspace-scoped.

## 10. Audit log

| Build | SHA audited | Findings (H/M/L) | Result |
|---|---|---|---|
| Base | 3e6eab9 | 1 HIGH (B1, in build six scope); B2 and B3 resolved | Baseline only |
| Build six | 18bbfbb | 2 HIGH (1 voice reads bare domains and emails; 11 test:workflows red on ICO_NUMBER), 5 MEDIUM (2, 3, 4, 5, 6), 5 LOW (7 to 10, 12) | NO GO. Fixes expected around 19:00 on 15/12/2026 |

### Build six findings at 18bbfbb (sent to the coordinator in batches 1 to 3)

1. HIGH. `server/shared/next-step-messages.ts` withoutUrls leaves bare domains and email addresses in spoken text (reproduced).
2. MEDIUM. The Live voice next step relies on the model saying the text word for word, and nothing checks it.
3. LOW. The spoken fallback leaves broken sentences once a link is removed.
4. MEDIUM. `chatWithAgent` instant path reads history for workspaces with no saved pace (guard should be helpfulFirst).
5. MEDIUM. The server does not enforce length or spoken-version rules (silent truncation, URLs accepted).
6. MEDIUM. `tests/server/booking-options.test.ts` loosened without a stated reason.
7. LOW (accepted). Commit ea13b84 has no version, and tags are local by standing agreement.
8. LOW. The new e2e scripts are not CI gates, and widget-branding has no package script.
9. LOW. The TDR seed runs on Dev only, so the Live setup is on the go-live checklist.
10. Passed. The report shows link clicks separately from leads.
11. HIGH. `pnpm test:workflows` fails: `tests/workspace-navigation.mjs` cannot resolve ICO_NUMBER.
12. LOW. Confirm the registered company name and number in `src/lib/icoRegistration.js`.

Gates at 18bbfbb: pnpm test pass (1738/1738), pnpm build pass, pnpm test:workflows FAIL.

### Re-audit at bd93c41 (15/12/2026)

Gates (clean install, Node 22): pnpm test 1743/1743, test:workflows exit 0, build pass, typecheck pass.
Closed: 1, 2, 3, 4, 5, 6, 8, 11, 12. Accepted LOW: 7, 16 (default merge subject).
Baselines: topic names changed, plus one new instruction line that BUILD6-BASELINE-CHANGES.md does not mention (LOW).
New: 13 MEDIUM, next-step messages ignore visitor_control, safeguarding and minor flags on later turns.
New: 14 MEDIUM, spoken-address TLD allowlist misses `.bridal` and other endings.
New: 15 LOW, the sentence split on "St." breaks the spoken fallback.
Result: NO GO until 13 and 14 are fixed.

### Final re-audit at 3863e8b (15/12/2026): GO

Gates (clean install, Node 22): pnpm test 1747/1747, test:workflows exit 0, typecheck pass, build pass; help file CRLF 1171/1171.
Closed: 13 (blockedConversation in chooseNextStep, so all four paths are covered), 14 (any domain ending; `.bridal` removed from speech and refused on save; no false positives on common abbreviations or decimals), 15, baseline note.
Open: 0 HIGH, 0 MEDIUM. Accepted LOW: 7, 16.
Go-live (not code): enter TDR's pace and six next-step messages on Live through the console. QA owns e2e, phone and WebKit sign-off.
Result: GO for build six at 3863e8bc193f3388a115704fa270a94db8d15a62.

### Closing check after QA (15/12/2026): FINAL GO

The release candidate is still 3863e8b. QA branch 61921be changes only docs/BUILD6-QA.md and qa/build6-scenarios.mjs, so no product code changed. QA's verdict is GO.
F7: flaky test, not a race (no booking code changed; the server no-double-booking invariant held; passes on the release candidate).
F9: noise. A live_voice-only bench run, seed 1, gives first-response p95 base and release candidate of 1.46/1.46, 1.40/1.41, 1.96/1.96, 1.87/1.99 and 2.31/2.19 s, with server p95 of 1 to 2 ms at both. The shared seeded random stream explains the shift QA saw in every run.
Conditions (owner actions): Paul accepts F4; TDR re-copies the embed code; TDR's pace and next-step messages are entered on Live; tags are pushed for release v0.15.
Result: FINAL GO for build six at 3863e8bc193f3388a115704fa270a94db8d15a62.

### Change of plan (15/12/2026, about 17:25): FINAL GO WITHDRAWN, status HOLD

Paul has ruled that F4 (voice speed) must be fixed in build six. The work is on claude/build6-speed, off 3863e8b. Targets: instant voice reply under 1 s, holding line heard within 1 s, checked answer under 2 s, voice start-up under 4 s.
The FINAL GO above is withdrawn. The merged speed release candidate needs a full audit.
F7 ruled a flaky test (QA log shows "no message"; the server invariant held; no booking code changed).
Speed audit focus:
- real measurements, not changed bench assumptions;
- holding lines that are real audio;
- no checks or prompt rules removed;
- tenant-safe, kill-switch-aware pre-warming;
- help that states only measured speeds.

### Zero-tolerance standard (Paul, 15/12/2026, about 18:16)

- No LOW is accepted by default. Each item is fixed or named to Paul with its risk.
- Flaky tests count as defects.
- Anything unverifiable is listed as "not verified", with the check it needs.

F7 re-ruled. F7-R, MEDIUM, a pre-existing product defect: MoveBookingDialog.jsx:52 shows the 409 "time has just been taken" error, then await load(date), and load() clears the error (line 44). The message vanishes once the times reload. The e2e passes or fails depending on that timing.
Fix:
- keep the error through the reload;
- make the e2e assert that the alert is still present after the reload.
Reopened as named items for Paul: 7 and 16 (tags and version subjects), QA F6 (old embed on phones), 9 (TDR Live set-up), plus the not-verified list.

### Early audit of claude/build6-f7-int at ace9d364 (15/12/2026, about 20:05)

Gates: test 1750/1750, workflows, typecheck, lint, build, e2e-features 237/237. Help file CRLF 1171/1171.
F7-R closed. The switch ("Let your team move bookings") is correct:
- an absent setting counts as on;
- only the owner or an admin can change it, with an audit entry;
- the server refuses moves before any read and checks again under the lock;
- the sweep ignores the switch.
Named for Paul:
- N1 LOW: an open tab shows Move booking until it reloads; the server refuses with the reason.
- N2 LOW, pre-existing: the global 'callback-create' lock is shared by all tenants (throughput).
Not verified: native date input format on Safari and phones.
Note: from 15/12, audit commits use labels v0.80 to v0.89 (coordinator allocation). Earlier audit commits on this branch carry no label, as agreed at the time.

### Release candidate aa11d4f (voice speed v0.16 to v0.22, plus Move booking): audit in progress (15/12/2026, about 20:15)

Batch 1 findings and the coordinator's dispositions:
- S1 MEDIUM: the holding sample was recorded at the server cue, not when heard. The voice builder is fixing it by recording cue and heard as separate samples, with heard reported by the widget.
- S2: the 1 s targets are missed on the bench at 650 ms silence (first heard p95 1.11 to 1.22 s, instant 1.05 s). ACCEPTED BY PAUL 15/12/2026. The 500 ms silence goes to a Dev trial, and speed work continues in build seven.
- S3: v0.21 browser-led holding is dead code, and the server trusted the client's holdingLed. It is being reverted with a labelled revert; the original is kept on a local branch.
- S4 NOT VERIFIED: clip start, barge-in and fallback on a real iPhone and Android, and the 500 ms against 650 ms trial. These are on the Wednesday Dev iPhone checklist.
- v0.20 and v0.22: two real product defects (Reset to default overwritten; stale 7-day report figures), now fixed in product code.
- N1 is being fixed on claude/build6-polish.
- N2 (global booking lock): PAUL DECIDED 15/12/2026 to fix it in build seven, after go-live. Named open item.
Gates on aa11d4f so far: pnpm test 1772/1772. The rest are running.
Gates on aa11d4f (complete): test 1772/1772, workflows, typecheck, lint, build pass; persona 256/256 identical (1,092 model requests).

### Final release candidate: polish d6c580d, voice fixes 920efc8, P1 fix beaefd6 (15/12/2026, about 22:00)

Polish v0.44 to v0.49 (d6c580d), code review:
- v0.44 "Saved." alone and v0.45 the Switch with a 44 px label: correct. The changed tests state their reasons.
- v0.46 link and N1: correct on Calendar, appointment leads and callback leads. A 403 opens the window straight onto the reason, with nothing to choose, and Move booking goes from the page. N1 CLOSED. The link reaches owners and admins only in practice: an agent_user never reaches WorkspaceConsole (Portal.jsx).
- v0.47 dates in words: UK form, impossible dates rejected, all 24 console date fields wrapped. Help matches the code; CRLF kept (1171/1171).
- v0.48 min-w-0 (QA F11): correct, with an e2e-staff overflow check at 1360 and 390 px.
- v0.49 Chromium in en-GB: fine.
Gates on d6c580d: install, test 1772/1772, workflows, typecheck, lint, build pass.

Voice fixes v0.23 to v0.25 (920efc8), code review:
- v0.23 revert of v0.21 browser-led holding: clean, nothing left in code or docs. S3 CLOSED.
- v0.24 S1: a cue is kept only as holding_cued. A clip counts as heard only on holdingStarted for the latest play cue, once per turn. A later report replaces the sample only if it is earlier, so no turn gets two samples. A failure takes back only a sample that came from a clip report. The one changed engine assertion states its reason. The dashboard detail and the help say a recorded line counts from when it starts playing. S1 CLOSED.
- v0.25 switch-off timing: the 10 s cache is shorter than the 15 s re-check, so the worst case is about 15 s for new code and about 20 s for older code, matching the help and GO-LIVE.md. The chat's detent:off is accepted only from the snippet's own frame and origin. There is no echo, so code copied earlier cannot start a loop (switchOff is ref-guarded).
Gates on 920efc8, all pass:
- install, test 1771/1771 (the v0.21 test was removed with the revert), workflows, typecheck, lint, build;
- persona 256/256 identical;
- kill-browser 55, e2e-features 247/247 twice, next-step 69, widget-branding 84, widget-layout 731, e2e-staff 649, portal 457.

Finding P1 LOW (pre-existing; three-front-ends rule): the visitor wedding date box (EnquiryForm.jsx:8 and :17) showed the browser's own format with no UK words. Fixed in v0.51 (beaefd6) in EnquiryForm, BdCallbackForm (box and review step) and RequestDetailsEditor, with 4 customer-ui checks. P1 CLOSED.
Targeted gates on beaefd6, as asked, with no repeat full run: customer-ui, typecheck, lint, build pass. The v0.51 diff touches only those three widget files and the test file.

Open HIGH 0. Open MEDIUM 0. Verdict waits for QA's report (due 23:00).

### FINAL verdict on beaefd675c464a612bea46a6b34f28fc14aa64a2 (15/12/2026, about 22:50)

QA: GO on beaefd6 (docs/BUILD6-QA.md, claude/build6-qa 4576648).

QA's 43.2 s launcher time is an artefact of the QA script, not a product defect, and it does not block. In qa/build6-scenarios.mjs, section 4:
- The launcher pages are polled only after the open-chat steps have finished. Those steps are:
  - the typed-chat wait (13.2 s);
  - `obox.fill('Are you still there?')` on the question box, which is disabled once the chat is switched off. Playwright waits its default 30 s for the box to become enabled, then the `.catch` swallows it;
  - a screenshot and a context close.
- `gone()` then reports the time of its first poll: 13.2 + 30.0 = 43.2 s. So the figure is when polling began, not when the launcher went. That is why new and old code read exactly the same.
- The launcher pages in that block are also 1280x800 desktop pages, not phone pages.
- From the code: the 10 s cache is shorter than the 15 s re-check, the server cache is revalidated each second, and an opened launcher does a fresh check. The worst case is about 15 s for new code and 20 s for old. test:kill-browser measures this directly (55/55, 15.1 s and 20.1 s).
- The QA script should start polling the launcher pages before the open-chat steps (or drop the fill). Not blocking; QA can fix it.

Result: FINAL GO for build six at beaefd675c464a612bea46a6b34f28fc14aa64a2. Open HIGH 0, open MEDIUM 0.

Named open items for Paul (decided or for decision):
- N2: the global booking lock is shared by all tenants. Paul decided: fix in build seven.
- S2: the 1 s voice targets are missed on the bench at 650 ms (first heard about 1.1 s). Accepted by Paul; the 500 ms Dev trial follows.
- Checked Live voice answers: bench p95 2.37 s (QA) against Paul's acceptance of about 2.3 s, behind a holding line heard by about 1.04 s. Paul to confirm it on the Dev measurement.
- QA F6: old embed code on phones; TDR should copy the code again.
- TDR Live set-up: pace and the six next-step messages entered through the console on Live.
- Tags (7 and 16): to be pushed from a machine that can push tags; only the release commit is tagged.

Not verified here, with the check needed before go-live:
- Real iPhone (Safari) and Android: holding clip start, barge-in, clip fallback, and the 500 ms against 650 ms silence trial (S4). Use the Wednesday Dev iPhone checklist.
- Safari and WebKit native date fields with the new UK words, in the console and the widget: check on a real iPhone.
- Real model latency and Live voice end to end with a real key: measure on Dev.
- Switch-off timing on Dev with a stopwatch: two tabs, one with the chat open, each within 60 s (expected about 15 s).
- Dev and Live deployment, and the help refresh after deploy.
