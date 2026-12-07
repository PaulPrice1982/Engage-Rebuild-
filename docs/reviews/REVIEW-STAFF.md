# Detent Engage v0.7: staff console, account and billing review

Reviewer: independent code review (report only, no product code changed).
Base: `claude/v07-cloud-base` at `cb043be`. Date: 07/12/2026.

Scope: staff governance and audit, the three-level kill switch, customer lifecycle (suspend, reactivate, archive and 30-day purge, restore, legal hold, erasure, GDPR export), plan catalogue and per-customer plans, `server/shared/billing.ts`, provider cost and margin, the company record, notes and timeline, customer user controls, `AdminCustomers.jsx`, `ConsoleLayout.jsx`, `workspaceNavigation.js` and the customer Charges page.

## How the findings were checked

- `pnpm install --frozen-lockfile`, then the existing suites that touch this area (`billing`, `staff`, `staff2`, `staff-features`, `kill`, `customer-onboarding`, `export-production`, `audit-leak-recall`): 66 tests, 66 pass. None of them covers the defects below.
- I wrote three throwaway test files outside the repository (not committed) and ran them with `node --import tsx --test`. They import the real modules. Where a finding says "test", the output quoted is from those runs.
- Everything else is a code trace with file and line.

## Summary, ranked

| # | Severity | Finding |
|---|----------|---------|
| 1 | Blocker | All daily maintenance is Dev-only: in production nothing is ever anonymised, purged or expired, no allowance alert is sent and no pending plan change is settled |
| 2 | Blocker | A discount that ends mid-month splits the monthly allowance in two and charges overage on usage that is under the allowance |
| 3 | High | Owner-only controls (edit plans and prices, approve discounts, conversation cap) are open to every administrator |
| 4 | High | Purging an archived customer deletes its staff audit rows, which breaks `verifyStaffAudit` for the whole platform, and the purge itself is never audited |
| 5 | High | Day-one-off features (proactive messages, live handover, Detent Actions) have no platform switch: any customer admin can switch them on and they reach the live website |
| 6 | High | GDPR export leaves out tables that hold personal data |
| 7 | Medium | An unsettled pending plan change is silently dropped by the next staff save (always the case in production because of #1) |
| 8 | Medium | A backdated plan change rewrites closed, already-invoiced months and leaves no history entry |
| 9 | Medium | After a `SUMMARY_VERSION` bump, anonymised conversations are re-billed using a reply count that includes non-billable replies and test conversations |
| 10 | Medium | The Detent switch is changed outside the audited path at onboarding finish and customer creation |
| 11 | Medium | An administrator can clear a legal hold, which lets the purge erase an archived customer: an owner-only outcome without an owner |
| 12 | Medium | Billing and export writes are committed before their audit entry, so a failed audit write leaves an unaudited change |
| 13 | Medium | The audit hash chain is unkeyed and unanchored, so it is not tamper-evident against anyone with database write access |
| 14 | Low | Handover polling and proactive event recording ignore the customer and platform switches |
| 15 | Low | Staff copy on Usage and data describes the retired token-based alerts |

Top 10 is rows 1 to 10.

---

## 1. Blocker: all daily maintenance is Dev-only

**Where:** `server/runtime/daily-maintenance.ts:15`, `server/runtime/retention.ts:11` and `:14`, `server/runtime/retention.ts:21` (`reconcileErasureLedger`).

**Trace:** `startDailyMaintenance()` returns a no-op unless `PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk' && SQL_DATABASE==='Detent-Engage-Dev' && PORT===3003`. Both `server/index.ts:29` and `server/worker.ts:19` call it, so in production no job in the list at `daily-maintenance.ts:17-31` ever runs. `runRetentionMaintenance()` and `reconcileErasureLedger()` carry the same Dev-only gate as a second lock.

**Scenario (production, first customer):**
- Conversation transcripts are never anonymised at 30 days and the encrypted archive never expires at 90 days. This breaks the policy in `AGENTS.md` and `docs/DATA_RETENTION_AND_TELEMETRY.md`.
- A customer archived by an owner is told "Customer data is scheduled for deletion in 30 days" (`manageCustomer/entry.ts:29`, `AdminCustomers.jsx:56`). It is never deleted.
- The Charges page promises "We email the workspace owner when you reach 80%, 95% and 100%" (`ChargesPage.jsx:29`). `sendPlanUsageAlerts` is only called from this job list, so no alert is ever sent.
- `maintainBilling` never settles a pending plan change and never writes the `plan.change_applied` audit event. This feeds finding 7.
- A restore from backup never replays the erasure ledger, so erased tenants come back.

**Fix (minimal):** replace the hostname, database and port test with an explicit switch (for example `ENGAGE_MAINTENANCE=on`) in `startDailyMaintenance`, `runRetentionMaintenance` and `reconcileErasureLedger`. Set it on the production worker only, and make `PRIVACY_ERASURE_LEDGER` required when it is on. Keep the Dev-only gate for the Taylor Rose and help-refresh scripts, which really are Dev-only.

---

## 2. Blocker: a discount that ends mid-month splits the allowance and charges overage under it

**Where:** `server/shared/billing.ts:329-331` (segment key), `:341-343` (pro-rata allowance and per-part overage), `:351` and `:361` (the "plan changed" note).

**Trace:** `monthCharges` starts a new segment whenever `JSON.stringify(resolved)+'|'+discount` changes. When a discount's `discount_end_date` falls inside the month, the discount flag flips, so the month is cut into two parts. Each part gets `Math.round(included*days/total)` of the allowance and its own overage. Usage is never pooled back across the two parts. Because `discount_pct` is part of `part.plan`, the customer also sees the note "Plan changed to Tier 1 from 16/11/2026", although the plan did not change.

**Evidence (test):** Tier 1 (210 replies included), 10% discount ending 15/11/2026, 200 replies sent between 01/11 and 10/11:

```
parts: [{from:2026-11-01,to:2026-11-15,inc:105,used:200,over:95},
        {from:2026-11-16,to:2026-11-30,inc:105,used:0,over:0}]
included:210 used:200 overage:40.85
notes:["Plan changed to Tier 1 from 16/11/2026. ..."]
```

The customer is £40.85 over while the dashboard shows 200 of 210 replies used (95%). The forecast (`forecastMonth`, which works on whole-month totals) shows no overage. So the customer sees three numbers on the same screen that disagree with each other.

**Fix (minimal):** leave the discount out of the segment key. Inside one terms segment, work out the fee day by day: `fee += planMonthlyFee(r)/total * (discountActive(r,day) ? 1-pct/100 : 1)`. Allowance and overage then stay per terms segment. Leave `discount_pct` out of the `changes` comparison at line 351.

---

## 3. High: owner-only billing controls are open to every administrator

**Where:** `server/functions/manageBilling/entry.ts:18`, `:20`, `:69`. Compare `server/shared/staff-governance.ts:13` (`OWNER_ONLY` includes "edit plans and prices" and "approve discounts").

**Trace:** `manageBilling` decides with `staff=user.role==='admin'` and never calls `requireStaffRole(user,'owner')`. The only callers of the owner check are `manageCustomer` (archive), `manageCustomerExport` and `manageAdminAccess`.

**Scenario:** an administrator (`staff_role:'administrator'`) sends `{action:'saveSubscription',workspaceId,subscription:{tier_key:'tier-1',discount_pct:100}}`. The customer's plan fee drops to £0 and the change is accepted. The same administrator can send `saveTier` to reprice the whole catalogue, or `saveCap` to change the per-conversation cap for every customer.

**Fix:** in `manageBilling`, call `requireStaffRole(user,'owner')` for `saveTier`, `saveCap` and `saveSubscription`. A gentler option is to let administrators save dates and notes only, and refuse any change to `terms`, `discount_pct` or `discount_end_date` unless the user is an owner. Mirror the same check in the Plan and billing UI.

---

## 4. High: the 30-day purge deletes staff audit rows, breaking the platform audit chain, and is not audited

**Where:** `server/runtime/retention.ts:16` (`tenantEntities:Object.keys(schemas).filter(name=>schemas[name].properties.workspace_id)`), `server/shared/retention.ts:20-21`.

**Trace:** `StaffAuditEvent` has a `workspace_id` property, so it is in `tenantEntities`. The purge runs `deleteMany({workspace_id})` on it. The chain is global: events for different customers are interleaved and each one names the hash of the one before. Removing one customer's events leaves a gap, and `verifyStaffAudit` stops at the first event after the gap, permanently. The purge itself writes nothing to the staff audit log. Only the external erasure ledger records it. This loses the record of who archived the customer and why.

**Evidence (test):** four events alternating between customers A and B verify `ok:true`. After the rows for customer A are removed, the result is `{ ok:false, brokenAt:'e2', checked:0 }`.

**Fix:** remove `StaffAuditEvent` from `tenantEntities` and write a `customer.purged` event (actor `system`, tenant key only) before deleting. If audit detail holds personal data (for example emails in `customer.user_added`), redact the `detail` field in place and keep `hash` and `prev_hash`. Verification would then need a stored redaction marker. The simplest option is to keep audit rows, which is defensible under legitimate interest. Consider whether `CustomerSubscription` and `UsageDailySummary` should also survive for invoicing and dispute purposes.

---

## 5. High: day-one-off features can be switched on and triggered by customers

**Where:**
- `src/lib/workspaceNavigation.js:11`, `:14`, `:31`, `:36` and `PORTAL_GROUPS` at `:52-53`: Proactive messages, Live conversations, Detent Actions, and Shop and payments are in every customer's portal.
- `server/functions/manageProactiveMessages/entry.ts`, `server/functions/manageLiveHandover/entry.ts`, `server/functions/manageDetentActions/entry.ts:36`: authorised by `authorizeWorkspace` only, with no environment capability.
- `server/functions/getWidgetConfig/entry.ts:27`: serves `proactiveForWidget(...)` to the live website.
- `server/shared/detent-actions.ts:19`: `DEFAULT_MAX_ACTIONS=3` for every customer.

**Scenario:** on day one a customer admin opens Growth, then Proactive messages, adds and enables a message, and it appears on their live website at the next widget configuration read. The same admin can enable live handover in Live conversations, or create up to three Detent Actions that call their own HTTPS endpoints from the assistant. Commerce is the exception: it is gated server-side by `commerce_v1` in `ENGAGE_CAPABILITIES` (`server/shared/capabilities.ts:14-16`), which production does not set. But the Shop and payments link is still shown.

**Fix:** add environment capabilities (for example `proactive_v1`, `live_handover_v1`, `detent_actions_v1`) to `ENVIRONMENT_CAPABILITIES`. Check them server-side in each manage function, in `proactiveForWidget`, in the live handover decision (`shared/live-handover.ts:140`) and in `registerDetentActionTools`. Then filter `PORTAL_GROUPS` with the capabilities the server reports (`loadBackendCapabilities` already exists for staff). Hide `shop` when `commerce_v1` is off.

---

## 6. High: the GDPR export leaves out personal-data tables

**Where:** `server/shared/customer-export.ts:20-35` (`EXPORT_PARTS`, a fixed list of 14 entities).

**Trace:** the following entities have `workspace_id` and hold personal data, but are not in the archive:
- `LiveHandover`: `items` holds the visitor and team-member chat.
- `CommerceOrder` and `CommerceBasket`: `customer` and `customer_email_digest`.
- `CommunicationLog` and `ContentSend`: `recipient` email addresses and consent text.
- `ConversationAuditEvent`: consent records.
- `DetentActionRun`: `visitor_key` and redacted arguments.
- `PipelineEvent`: `visitor_key`.
- `PilotGrant`, `TeamPerson` and `TeamAvailability`: the customer's staff emails.
- `SupportRequest`, `CallbackActivity`, `CalendarConnection`, `AgentUsage` and `VoiceUsage`.

The README in the archive says "Each JSON file holds one kind of record for this customer", which reads as complete. A subject access request answered from this export would be incomplete.

**Fix:** build the list from the schemas: every entity with `workspace_id`, minus an explicit denylist (`ConversationArchive` ciphertext, `IdempotencyRecord`, `BackgroundJob`, `StaffNote` and `StaffAuditEvent` if they are judged internal). Keep `redact()` on every row. Add a test that fails when a new `workspace_id` schema is neither exported nor denylisted.

---

## 7. Medium: an unsettled pending plan change is dropped by the next staff save

**Where:** `server/shared/billing.ts:543-553` (`applySubscriptionChange`), `:556` (`settlePending`, only called from `maintainBilling`).

**Trace:** `termsOn` applies `pending_change` from its effective date, so charges are right while the change stays pending. When staff later save any other change effective today, `applySubscriptionChange` pushes `existing.terms` (the old plan) into history and sets `pending_change:null`. The pending terms are never folded in. In production `maintainBilling` never runs (finding 1), so every pending change is still unsettled when staff next save.

**Evidence (test):** Tier 1 from 01/10. A pending change to Tier 2 is set from 01/12. On 07/12 staff add a 10% discount. The result is `pending:null`, `termsOn('2026-12-03')` gives `tier-1`, and history is `['2026-10-01:tier-1']`. Tier 2 for 01/12 to 06/12 has vanished, and December's statement is recomputed at Tier 1.

**Fix:** at the start of the `saveSubscription` lock, fold any due pending change into `existing` with `{...existing,...settlePending(existing,today)}` before calling `applySubscriptionChange`. Do the same before `subscription` returns the record to the editor, so staff edit the terms that actually apply.

---

## 8. Medium: a backdated plan change rewrites closed months without history

**Where:** `server/shared/billing.ts:544-553`.

**Trace:** `effective_date` may be any day from `terms_from` up to today. When it equals `terms_from`, nothing is pushed to `history` and `terms` is replaced. Every stored daily summary for those days then has a different `pricing_key`. `ensureDailySummaries` (`:435-436`) therefore treats them as unusable and recomputes them, final rows included. Earlier statements change silently.

**Evidence (test):** Tier 1 from 01/10/2026. On 07/12 staff change to Tier 2 effective 01/10. October's plan fee goes from £100 to £295 and history length is 0.

**Fix:** refuse an `effective_date` before the first day of the customer's current month. If a restatement is truly needed, allow it only for owners with an explicit `restate:true` and a reason. In every case push the replaced terms to `history`.

---

## 9. Medium: recalculated summaries re-bill anonymised conversations with the wrong reply count

**Where:** `server/shared/retention.ts:36` and `:42`, `server/shared/billing.ts:186-191`.

**Trace:** at anonymisation, retention stores `agent_reply_count = messages.filter(role==='agent' && !clarification).length` and replaces the conversation with a fixed set of fields. That count includes handover notices and person-typed messages (`author_kind`), Live failure lines, errors and safeguarding replies. The replace also drops `test_harness` and `voice_used`. `classifyUsage` bills `agent_reply_count` as replies on the start day for any anonymised conversation not seen as voice. A `SUMMARY_VERSION` bump (or a `pricing_key` change, finding 8) makes `chargesStatement` recompute up to 13 months, and old months then come back inflated.

**Evidence (test):** a conversation with one billable reply, one handover message, one error and one safeguarding reply stores `agent_reply_count:4`, and after anonymisation it counts 4 replies (billable: 1).

**Fix:** at anonymisation, store `billable_reply_count = messages.filter(billableReply).length` (with the voice-conversation rule) and keep `test_harness` and `voice_used`. Make `classifyUsage` read `billable_reply_count` when it is present. As a safety net, do not recompute a `final` summary whose day is older than the retention cutoff; keep the stored row across version bumps.

---

## 10. Medium: the Detent switch is changed outside the audited path

**Where:** `server/functions/manageCustomerOnboarding/entry.ts:60` (`status: body.activate===true ? 'active' : 'paused'`), and the earlier save at `:54` (`status:'paused'`). `server/functions/adminConsole/entry.ts:30-36` (`Workspace` create with `status:'active'`).

**Trace:** `Workspace.status` is the per-customer kill switch (`shared/kill-switch.ts:2-4`). Changes to it are meant to go through `setDetentSwitch`, which writes `kill_switch.detent.*` to the audit log. Onboarding writes `status` directly and audits nothing (the file has no audit call). So does the console customer create.

**Scenario:** an administrator finishes onboarding with Activate ticked. The assistant goes live on the customer's website, and nothing in the staff audit log or the customer's timeline says who switched it on or when.

**Fix:** at onboarding finish, call `setDetentSwitch(service,ws,{actor,on:activate,confirm:true,staff:true,reason:'Onboarding finished'})` after the onboarding update (status left as is), or call `auditStaff` with `kill_switch.detent.on`. Audit `customer.created` in both create paths.

---

## 11. Medium: an administrator can clear a legal hold and so cause erasure

**Where:** `server/functions/manageCommercial/entry.ts:16` (administrator check), `:27` (`legal_hold:raw.legal_hold===true`). `server/shared/retention.ts:9`.

**Scenario:** a customer was archived by an owner more than 30 days ago and is on legal hold. An administrator saves Usage and data with the hold unticked. At the next retention run (once finding 1 is fixed) the tenant is erased. Archiving and erasing are owner-only (`OWNER_ONLY`). Clearing the hold is the step that erases, but anyone on staff can take it. The change is audited, but not prevented.

**Fix:** in `manageCommercial`, require `requireStaffRole(user,'owner')` whenever `legal_hold` goes from true to false.

---

## 12. Medium: changes commit before their audit entry

**Where:** `server/functions/manageBilling/entry.ts:77-85` (and the `saveTier` and `saveCap` branches at `:23-40`). `manageBilling` and `manageCustomerExport` are in `UNLOCKED` (`server/runtime/lock-policy.ts`), so there is no request transaction.

**Trace:** the subscription is written and committed inside `lock('billing:'+id)`, and only afterwards does `recordStaffAudit` run, in its own transaction. If the audit write fails (lock timeout, database error) the handler returns 500, the plan change stays, and there is no audit row. `staff-governance.ts:51` says "a failed audit write rolls the change back", which is only true for locked functions.

**Fix:** move `recordStaffAudit` inside the same `lock(...)` callback as the write, so they commit or roll back together. `exclusive()` nests correctly inside an open transaction (`store.ts:61-66`).

---

## 13. Medium: the audit chain is not tamper-evident against a database writer

**Where:** `server/shared/staff-audit.ts:8` (`auditHash` = plain SHA-256), `:36` (`verifyStaffAudit` starts from `''`).

**Evidence (test):** a forged two-event history built with `auditHash` verifies `ok:true`. Deleting the newest N events also verifies, because the head is not anchored anywhere.

**Scenario:** anyone with write access to `[engage].[StaffAuditEvent]` (a DBA, a leaked SQL credential, or a restore from backup) can rewrite or truncate the log and the console's Verify button still says it is intact.

**Fix:** use HMAC-SHA-256 with a key held outside the database (for example `STAFF_AUDIT_KEY` in the service environment). Periodically write the current head hash and count somewhere the database writer cannot reach, such as the application log or the erasure ledger directory, and check against it in `verify`.

---

## 14. Low: handover polling and proactive events ignore the customer and platform switches

**Where:** `server/functions/visitorLive/entry.ts:13` (checks only `ws.status!=='active'`). `server/shared/proactive.ts:138-142` (`assistantSwitchedOff` ignores `assistant_on_website` and the platform switch). Neither function is in `VISITOR_FUNCTIONS`.

**Scenario:** a customer switches the assistant off on their website during a live handover. The visitor's open chat keeps polling and still receives the team member's messages. `recordProactiveEvent` keeps counting. This does not start a new assistant turn, but the "switched off" promise covers the whole chat.

**Fix:** replace both checks with `await assistantOffReason(service,ws)`, or add both functions to `VISITOR_FUNCTIONS`.

---

## 15. Low: stale alert copy on the staff Usage and data page

**Where:** `src/components/admin/CustomerDataSettings.jsx:12`: "Alerts use recorded model tokens for the UTC calendar month. Live audio usage is excluded."

**Trace:** customer alerts are now plan-based (voice minutes and replies, calendar month in the customer's time zone, `billing.ts:605-636`). Staff reading this page will tell customers the wrong thing.

**Fix:** update the copy, and the matching Ask Detent help article, to the plan-based rules.

---

## Checked and found sound

- `requireStaffRole` and `staffRole`. Pilot principals are `role:'user'`, so they never pass `user.role==='admin'`. Disabled native accounts are refused in `nativePrincipal`, and revoked or expired admin credentials in `adminPrincipal`.
- Staff management (`manageAdminAccess`): owner-only, last-owner protection, no self-change, sessions rotated on a role change, every change audited.
- The audit chain under concurrency: the head read and the write happen under `exclusive('staff-audit-chain')`, which is held to commit across processes on SQL Server. `chainHead` reads a 20-row window, so clock skew between processes does not fork the chain.
- The kill switch: the platform, per-customer and customer switches are all audited in `kill-switch-admin.ts`. Customers cannot turn the assistant back on over a Detent switch. Every listed visitor function is gated in `app.ts:83-84` and the voice paths re-check in `voiceAccess`. Widget configuration answers "off" for every reason.
- Suspend, reactivate, archive and restore: role checks and audit entries are in place. Archive is owner-only and rotates the embed key and access version.
- Customer user controls (`manageWorkspaceUsers`): staff only, and every add, remove, role change, invite, deactivation and transfer is audited.
- Company record, notes and timeline: staff only, revision-checked (the call runs under the workspace lock), and notes can only be edited by their author.
- Billing arithmetic in isolation: voice minutes round up per call (`61 s` gives 2, `60 s` gives 1). The £3 cap is applied once per billing conversation at overage prices, with a fractional unit at the crossing point (10 replies at £0.43 give 6.977 counted, £3.00 capped and £1.30 absorbed), and there is no hard stop. Handover notices, person-typed messages, Live failure lines and safeguarding replies are excluded from live data. London day boundaries are correct across the end of BST and at month end (`dayStart('2026-10-25')` is `2026-10-24T23:00Z`, and 23:30 UTC on 31/03 is 01/04 local).
- Currency: a mid-month currency change is refused, and there is no conversion on charges.
- Staff views: every cross-tenant list (`summaries`, `platform`, `requests`, audit list) is staff-only. Customer-facing billing actions go through `authorizeWorkspace`.
- Provider cost: staff-only (pilot and disabled users refused), and every rate, project and import change is audited. Note: `customerRevenue` and `billableUsage` (`billing.ts:470-492`) have no caller yet, so no margin figure is shown anywhere. That is not a bug, but the margin view in the spec is not built.
