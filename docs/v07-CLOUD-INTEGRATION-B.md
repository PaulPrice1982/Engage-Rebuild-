# Detent Engage v0.7: cloud integration B (release candidate 2)

| | |
|---|---|
| Branch | `claude/v07-cloud-int-b`, started from `claude/v07-cloud-base` at `cb043be` |
| Window | 07/12/2026 22:37 UTC to 08/12/2026 00:11 UTC |
| Streams merged | bridal, e2e-widget, guide, scope-audit, review-live, review-booking, review-staff |
| Not merged here | scale, security, e2e-voice (integrator A); the local streams (pre-merger) |
| Method | `git merge --no-ff` per branch, no rebase or force-push. After each merge: lint, typecheck, the three UI gates and the stream's own tests, then push |
| Result | Every stream merged cleanly. No conflicts, no reverts, no migrations |

Final validation was run early, from 00:04 UTC on 08/12 and the branch heads re-checked at 00:11 UTC, more than an hour after the last stream push (23:10 UTC on 07/12).

## Per branch

| Branch | Head merged | Merge commit(s) | Conflicts | Reverts | What came in |
|---|---|---|---|---|---|
| `claude/v07-guide` | `4e73bfd` | `e1b04f9` (669ebe0), `cb9bfc2` (4e73bfd) | None | None | Charges label "Allowance protected by the conversation cap" in money, replies and minutes; plain day-one portal wording; Calendar names the next free time; help to match; `docs/customer/GETTING-STARTED.md` with 10 screenshots |
| `claude/v07-scope-audit` | `3882a0e` | `409f6eb` | None | None | Report only: `docs/v07-SCOPE-AUDIT.md` |
| `claude/v07-review-live` | `539f91d` | `a220d0b` | None | None | Report only: `docs/reviews/REVIEW-LIVE.md` |
| `claude/v07-review-booking` | `3d1dac2` | `952a15e` | None | None | Report only: `docs/reviews/REVIEW-BOOKING.md` |
| `claude/v07-review-staff` | `0601a8d` | `e4651d8` | None | None | Report only: `docs/reviews/REVIEW-STAFF.md` |
| `claude/v07-e2e-widget` | `11b7599` | `24c105a` (421c15b), `da6e020` (11b7599) | None | None | Nine visitor widget fixes (no console sign-in wait, 16px inputs on touch devices, per-field form errors, Try again on network failure, switched-off line while open, screen-reader announcements and Escape, logo fallback, no device storage until the chat opens); CSP help; `tests/server/e2e-widget.test.ts`; the on-demand real-browser run in `docs/widget-e2e/` |
| `claude/v07-bridal` | `f27f02d` | `7d25530` | None | None | Bridal sector preset (persona, safeguarding, qualification, appointment types), journeys, instant-replies workbook, knowledge template, best-seller evaluation, Tony's setup guide, `tests/server/bridal.test.ts` |

Net change from `cloud-base`: 60 files, 5,350 insertions, 78 deletions.

### Judgement calls

1. **Retirement-gate allowlist (bridal).** `tests/server/spec31-retirement.test.ts` lists every server file allowed to read behaviour-update records. Bridal added `shared/sector-preset.ts` to that list with a review note: it only writes the Bridal starter guidance as ordinary adopted guidance, and the assistant still receives it through `persona.ts`. The test still fails on any other new reader, so I treated this as a reviewed extension, not a weakening. Bridal owns its sector, so its change stands.
2. **Guide test edits.** `tests/spec31-ui.mjs` assertions changed from "Value covered by Detent" to the new Charges label. The new checks are stricter: they also assert the old wording is gone. Guide owns copy and labels.
3. **Help JSON.** `server/content/engage-help.json` was changed by guide, e2e-widget and bridal and merged automatically each time. After every merge I re-serialised it with `json.dumps(arts, ensure_ascii=False, indent=2)` and CRLF, and it was already byte-identical. 135 articles, no duplicate keys, CRLF kept.
4. **Navigation counts.** No stream changed workspace sections, so the `tests/workspace-navigation.mjs` counts were not recomputed (182 checks pass).
5. **Commit versions.** AGENTS.md asks for a version tag on every commit. This run was told to push no tags, so the merge commits follow the plain style already used on `cloud-base`.

## Validation

Final run on `da6e020` (the last merge), 08/12/2026, Node 22.23.5, pnpm 11.25.0.

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm lint` | Pass |
| `pnpm typecheck` | Pass |
| `pnpm build` | Pass (chunk-size warning only); `dist` removed afterwards |
| `pnpm test` | 966 tests: 956 pass, **0 fail**, 10 cancelled |
| `node scripts/test-workflows.mjs` | Pass (exit 0) |
| `tests/server/bridal.test.ts` | 11/11 |
| `tests/server/e2e-widget.test.ts` | 3/3 |
| `tests/customer-ui.mjs`, `spec31-ui.mjs` (202), `workspace-navigation.mjs` (182) | Pass |

The 10 cancellations are all known Node 22 noise ("Promise resolution is still pending but the event loop has already resolved"): answer-streaming 2, mode-switch 4, voice-streaming 4. A pre-run on the same commit at 23:45 UTC gave 960 pass, 0 fail, 6 cancelled (answer-streaming and mode-switch only). AT64 and P2-07 did not flake in either run. `pnpm test` exits 1 because of the cancellations alone.

Open widget issues reported by the e2e-widget run, not fixed: the callback form squeezes the conversation on iPhone 14, and the conversation is hidden at 200% zoom.

## Combined go-live risks

Built from the scope audit's top 15, the Live review's F1 to F15, the booking review's first 15 rows (B1 to L3) and the staff review's top 10. Where reports overlap, the items are merged and every source is cited. Ranked by risk to the bridal customer's testing from Thursday 10/12/2026.

Source key: **SA** scope audit, **RL** Live review, **RB** booking review, **RS** staff review.

### Blockers

| # | Risk | Sources |
|---|---|---|
| 1 | The customer's persona, instructions, tone, sector style and boundaries never reach Live, typed or voice. Every customer gets the same generic assistant, which defeats the "best seller" proposition and makes the bridal preset inert on Live | SA1, RL-F2 |
| 2 | Visitor facts reach the Live prompt as the literal text `[object Object]` and contact facts are dropped, so Live asks again for what the visitor already said | SA2, RL-F1 |
| 3 | Live voice runs no visitor guard (safeguarding, minors, sector policy, stop), speaks before any check, and saves spoken card numbers in the transcript (AT50 breach) | SA3, RL-F3, RL-F4 |
| 4 | Appointments never book into Outlook (`LIVE_BOOKING_IMPLEMENTED=false`). Appointment requests become enquiries; Outlook only receives anonymous callback blocks | SA4, RB-B1 |
| 5 | Double booking: appointments confirmed by staff in Engage and Outlook callbacks never see each other | RB-B2 |
| 6 | All daily maintenance is Dev-only. In production nothing is anonymised, purged or expired, no allowance alert is sent and no pending plan change is settled. This breaks the stated retention policy | RS-1 |
| 7 | Hard 429 limits of 500 messages a day and 20 a minute per customer, and 60 per conversation, against "no hard limit". A busy shop's assistant stops mid-day | SA5 |
| 8 | A discount that ends mid-month splits the allowance and charges overage on usage that is under the allowance | RS-2 |

### High

| # | Risk | Sources |
|---|---|---|
| 9 | Day-one-off features (proactive messages, live handover, Detent Actions, shop and payments) are visible and can be switched on by customer admins; Detent Actions inject tools into Live | SA10, RS-5 |
| 10 | Owner-only staff controls (plans and prices, discounts, conversation cap, platform switch) are open to every administrator; a missing `staff_role` reads as owner; several staff actions are unaudited | SA13, RS-3 |
| 11 | Handover email has no contact details or conversation, is a fixed template, states a booked time when the reservation failed or is unconfirmed, and is never retried when stuck | SA8, RB-M2, RB-M6 |
| 12 | Live conversation continuity: a dropped text connection gives "Sorry, I can't reply just now"; Live does not see turns it did not answer; voice starts with no history | RL-F5, RL-F6 |
| 13 | Flows are advisory on Live, the Conversation Web loses the visitor's place, and instant replies never return the visitor to their route (none on voice) | SA11, RL-F7 |
| 14 | Booking UI on Live: buttons and time pickers vanish on the next turn; a callback form becomes an appointment form; times are shown when booking is off; voice asks for contact details while the form is on screen; typed chat can still ask for contact details | SA9, RL-F8, RL-F11 |
| 15 | Guard and claim rules bypassed on Live text: "answer only" mode set by a guard is ignored, the prompt-injection check never runs, and there is no "never say booked unless confirmed" rule | SA15, RL-F10 |
| 16 | `record_details` files the wrong facts into the form, and facts captured before Live starts are thrown away | RL-F9, RL-F12 |
| 17 | Outlook token refresh failure silently turns booking off with nobody told; "unknown" reservations are never reconciled and Graph 429/5xx is not retried | RB-H2, RB-H1 |
| 18 | The typed booking form offers only the 12 earliest 15-minute starts, all on one day | RB-H3 |
| 19 | Best-seller capture does not exist: tone transfer is the first example reply per step, 240 characters, figures removed | SA6 |
| 20 | Voice calls are cut off at 15 minutes with no warning, and the client timer is 5 minutes on one path | SA7 |
| 21 | Scale: 30 voice calls for the platform and 2 per customer behind one global lock and an unindexed lease scan; no cap on Live text sockets; the Realtime context grows without limit; polling load per visitor | SA12, RL-F14, RL-F15 |
| 22 | Purging an archived customer deletes its staff audit rows, breaking `verifyStaffAudit` platform-wide, and the purge is not audited | RS-4 |
| 23 | The GDPR export leaves out tables that hold personal data; export is tenant-wide only | RS-6, SA notes |
| 24 | Billing data gaps: Live voice minutes are lost on a process crash (billed as 0), Live text has no provider cost record, and the realtime rate is unpriced | SA14 |

### Medium

| # | Risk | Sources |
|---|---|---|
| 25 | Open redirect in the server-side OAuth `returnTo` | RB-M1 |
| 26 | Team calendars: voice offers one person's slots and books another's calendar; a member's own Outlook can be configured but never works | RB-M3, RB-M4 |
| 27 | Lead submit has no idempotency: concurrent submits create two leads and two team emails | RB-M5 |
| 28 | Staff cannot cancel an Outlook reservation while the workspace is paused or the host lost admin rights | RB-M7 |
| 29 | Plan changes: an unsettled pending change is dropped by the next staff save (always in production, because of #6); a backdated change rewrites closed months with no history; anonymised conversations are re-billed with the wrong reply count after a summary version bump | RS-7, RS-8, RS-9 |
| 30 | The Detent switch is changed outside the audited path at onboarding finish and customer creation | RS-10 |
| 31 | Voice turns can be attributed to the wrong question (plausible) | RL-F13 |
| 32 | Widget layout: the callback form squeezes the conversation on iPhone 14; the conversation is hidden at 200% zoom | e2e-widget run |

### Low

| # | Risk | Sources |
|---|---|---|
| 33 | Recovery trusts `transactionId` in `calendarView`; if it is missing, "resolve" releases a live event | RB-L1 |
| 34 | The public lead endpoint returns raw error text to visitors on a 500 | RB-L2 |
| 35 | The visitor gate fails open on a database error | RB-L3 |

### Reading the list

The scope audit and the Live and booking reviews agree that the build is not ready for customer testing on 10/12 as it stands. Items 1 to 3 are contained fixes in the Live prompt and voice path. Item 4 needs a decision rather than a fix this week: launch with callbacks into Outlook and appointments as enquiries, or with booking off (enquiry form only), and tell the customer which. Item 5 must be closed, or the Calendar page confirm forbidden for this workspace, before either option is safe. Items 6 to 8 sit in platform operations and billing rather than in the visitor conversation, but item 6 is a retention-policy breach from day one.
