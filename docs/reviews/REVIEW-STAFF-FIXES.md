# Staff review: fix status (branch claude/v07-fix-staff, 08/12/2026)

Findings refer to `docs/reviews/REVIEW-STAFF.md`. Findings 5, 10 and 14 (feature gating) belong to another stream.
Tests: `tests/server/staff-billing-audit.test.ts`.

| # | Status | What changed |
|---|--------|--------------|
| 1 | Verified, extended | The security stream runs retention outside Dev when `ENGAGE_RETENTION=on` and `PRIVACY_ERASURE_LEDGER` is set. That switch now also runs billing maintenance (daily summaries, scheduled plan changes, voice record reconciliation), the plan usage alerts and the audit checkpoint. Website learning and Detent Memory stay Dev-only. |
| 2 | Fixed | A discount is no longer part of the month segment key. The fee is worked out day by day; the allowance and overage stay whole per plan. No "Plan changed" note for a discount ending. |
| 3 | Verified, reconciled | Two feeder tests disagreed. Now: catalogue and cap edits are owner-only; administrators may only assign a valid catalogue plan at catalogue prices (or re-save prices an owner approved); discounts, customer prices, invalid input and restating need an owner. |
| 4 | Fixed | `StaffAuditEvent` is never purged (`KEPT_ON_PURGE`). A `customer.purged` event (actor system, tenant key) is written first, in the same lock. |
| 6 | Fixed | `EXPORT_PARTS` is built from the schemas: every `workspace_id` table is exported unless listed in `EXPORT_EXCLUDED` with a reason. Adds `users.json`. The test fails when a table with personal-data columns is neither exported nor an agreed exclusion. |
| 7 | Fixed | A due pending change is folded in before a staff save and in the staff view; a later pending change survives a change dated today. |
| 8 | Fixed | A change dated before the customer's current month is refused unless an owner ticks Restate closed months and gives a reason (`plan.restated`). Replaced terms are always kept in history (`superseded` entries are ignored for charges). |
| 9 | Fixed | Retention stores `billable_reply_count` and keeps `test_harness` and `voice_used`; `classifyUsage` prefers the exact count. Final summaries older than 31 days survive `SUMMARY_VERSION` bumps. |
| 11 | Fixed | Only an owner can lift a legal hold, with a reason, audited as `customer.legal_hold_lifted`. The UI locks the box for administrators. |
| 12 | Fixed | `manageBilling` (cap, tier, alerts, subscription), `maintainBilling` settlement and the export request write the change and its audit entry under one lock (one transaction on SQL Server). |
| 13 | Partly fixed | See below. |
| 15 | Fixed | Usage and data copy describes the plan-based alerts; the dead token alert checkbox is removed. Help updated. |

Scope audit gap 14: Live voice call length is written every 15 seconds; billing maintenance closes records still open 30 minutes after they started at their last written length. Live text responses now record provider tokens. gpt-realtime-2 text and audio token rates are seeded from OpenAI's published prices; the per-minute voice rate is still entered by staff. `BILL_SAFEGUARDING_REPLIES` stays false.

## Finding 13: what is covered and what remains

Covered tonight:
- `STAFF_AUDIT_KEY` (32+ characters, service environment only): new events are HMAC-SHA-256. A database writer without the key cannot forge or edit a keyed event that verifies.
- Checkpoints every 15 minutes: count and head hash appended to `STAFF_AUDIT_ANCHOR_FILE` (default next to the erasure ledger), written to the server log, and emailed once a day to `STAFF_AUDIT_ANCHOR_EMAIL`. Verify chain checks every checkpoint, so deleting the newest events is caught.

Remains:
- Events written before the key was set are plain SHA-256 and can still be rewritten together with everything after them, until the first checkpoint covers them.
- Someone with access to the server (key, anchor file and database) can rewrite all three. Only the emailed checkpoints, held off the server, show that. A proper fix is an external write-once store (for example immutable blob storage) or a third-party timestamp.
- Changes in the 15 minutes before a checkpoint are only as safe as the key.
- Operators must set the three settings on the production worker; without them Verify reports that no checkpoints are saved.
