# Engage v0.7 booking, callback and Outlook review

Reviewer: independent code review (report only, no product code changed).
Date: 07/12/2026. Base: `claude/v07-cloud-base` at `cb043be`.
Go-live context: UK bridal retailer, diary in Microsoft 365 Outlook. Day-one scope is appointment bookings and callbacks, plus an enquiry form when booking is switched off.

## How this was checked

- Read every file in scope: `server/shared/calendar.ts`, `callback-calendar.ts`, `callback-service.ts` (the real booking engine both callers use), `team-calendars.ts`, `appointment-mail.ts`, `handoff-summary.ts`, `internal-calendar.ts`, `qualification-criteria.ts`, `kill-switch.ts`, `server/runtime/oauth.ts`, the `atomic()` lock in `server/runtime/store.ts`, the functions `manageCallbacks`, `manageLeadRequest`, `calendarBooking`, `calendarRecovery`, `manageCalendar` (gated parts only), `manageInternalCalendar`, the voice/conversational path in `converseWithAgent`, and the widget components `BdCallbackForm`, `EnquiryForm`, `BdBookingReview` and the form switch in `WidgetChat`.
- `pnpm install --frozen-lockfile` passed. The existing booking-related suites pass: `booking-actions`, `calendar`, `callback-access`, `callback-workflow`, `e2e-booking`, `handoff`, `internal-calendar`, `unified-leads` (38 tests, 38 pass, 0 fail). The full `pnpm test`, `pnpm test:workflows` and `pnpm build` were not run.
- I wrote local probe tests (kept outside the repository, not committed) for slot generation across both 2026/27 clock changes and for the slot offer size, and a Node check of the OAuth `returnTo` handling. Results are quoted under each finding.
- Not tested against a live Microsoft tenant. Anything that depends on real Graph behaviour is marked as such.

## Verdict

Not ready for the stated day-one scope. Callbacks into Outlook are reasonably engineered (durable intent before the external write, a cross-process lock, Graph `transactionId`, paging, a "not yet confirmed" message on any uncertainty). Appointment booking into Outlook does not exist in this build: appointment requests become enquiries, and staff-confirmed appointments go into a separate Engage calendar that Outlook availability never sees. That second point is a real double-booking path.

Two ways to go live safely this week:

1. Go live as "callbacks into Outlook, appointments as enquiries" and say so to the customer, after fixing B2 (or forbidding the Calendar page confirm for this workspace) and H1 to H3.
2. Or go live with booking switched off (enquiry form only), which works today (see the last section), and ship Outlook appointments in a follow-up.

## Findings, ranked

| # | Severity | Area | One line |
|---|---|---|---|
| B1 | Blocker | Scope | Appointments never book into Outlook; Outlook only gets anonymous "Callback reservation" blocks |
| B2 | Blocker | Double booking | Staff-confirmed Engage appointments and Outlook callbacks never see each other |
| H1 | High | Recovery | Nothing reconciles "unknown" reservations automatically; no Graph retry on 429/5xx |
| H2 | High | OAuth | Outlook refresh failure silently turns booking off, with nobody told |
| H3 | High | Availability | The typed form offers only the 12 earliest 15-minute starts, all on one day |
| M1 | Medium | Security | Open redirect in the server-side OAuth `returnTo` |
| M2 | Medium | Team notice | Handoff email states a booked time when the reservation failed or is unconfirmed |
| M3 | Medium | Routing | Voice path offers one person's slots, then books another person's calendar |
| M4 | Medium | Routing | A team member's own Outlook can be configured but never works |
| M5 | Medium | Enquiry | Lead submit has no idempotency; concurrent submits create two leads and two emails |
| M6 | Medium | Team notice | A handoff email stuck in "sending" or "failed" is never retried |
| M7 | Medium | Cancel | Staff cannot cancel an Outlook reservation while the workspace is paused or the host lost admin |
| L1 | Low | Recovery | Recovery trusts `transactionId` in `calendarView`; if absent, "resolve" releases a live event |
| L2 | Low | Leakage | Public lead endpoint returns raw `error.message` to visitors on 500 |
| L3 | Low | Kill switch | Visitor gate fails open on a database error; handlers only check `status` |
| L4 | Low | Time zone | Slot list and chat confirmation omit the time zone |
| L5 | Low | Qualification | Word matching is prefix-based: "not now" and "nowhere" count as ready |
| L6 | Low | OAuth | Microsoft account must match the sign-in email exactly (alias trap) |

---

### B1. Blocker. Appointments never book into Outlook; Outlook only receives anonymous callback blocks

Files: `server/shared/voice-form.ts:51`, `server/shared/voice-form.ts:57`, `server/shared/callback-service.ts:29`, `src/components/widget/WidgetChat.jsx:522`, `server/shared/callback-calendar.ts:59-61`, `server/shared/calendar.ts:9`, `server/functions/calendarBooking/entry.ts:47`.

Scenario: a bride asks the assistant for a bridal appointment. The workspace's calendar provider is Outlook.

Evidence (code trace):
- Typed widget: when `bd.requestType==='appointment'`, `WidgetChat.jsx:522` renders `EnquiryForm` (heading "Appointment request ... Nothing is booked until confirmed"), which posts to `manageLeadRequest`. That function creates a `LeadRequest` only ("No calendar event is created here", line 5).
- Voice/conversational form: `calendarForm()` (`voice-form.ts:51`) is true for an appointment only when `config.provider==='internal'`, and `bookInCalendar` (`voice-form.ts:57`) is set only for `internal`. With Outlook, an appointment goes down the `manageLeadRequest` branch (`converseWithAgent/entry.ts:231`).
- `createCallback` marks a request as an appointment only when `config.provider==='internal'` (`callback-service.ts:29`).
- The legacy appointment engine is hard-disabled: `LIVE_BOOKING_IMPLEMENTED=false` (`calendar.ts:9`), so `calendarBooking` answers 503 for every action (`calendarBooking/entry.ts:47`).
- What does reach Outlook is the callback form. Its event is `subject:'Callback reservation · Engage'`, `sensitivity:'private'`, body "Engage callback reference <id>. This is a callback reservation, not a meeting invitation." (`callback-calendar.ts:59-61`). No visitor name, phone, service or notes. The visitor is told "Your callback is scheduled for ... This is a callback reservation." (`publicResult`, `callback-service.ts:18`) and gets an email titled "Your callback with ... is confirmed".

Impact: the customer's day-one promise ("appointment bookings into Outlook") is not met. Shop staff looking at Outlook see private blocks with no name and must open Engage to know who is coming.

Minimal fix: decide the go-live scope with the customer now. If Outlook appointments are required this week, the smallest change is to let `calendarForm`/`bookInCalendar`/`createCallback` treat `appointment` as bookable for `outlook` too (drop the `provider==='internal'` condition), route the typed appointment request to `BdCallbackForm` rather than `EnquiryForm`, and put the visitor's first name and service in the Outlook subject and body (still `sensitivity:'private'`). That needs its own tests and a live Graph test before go-live; it is not a one-line change.

### B2. Blocker. Staff-confirmed Engage appointments and Outlook callbacks never see each other

Files: `server/shared/internal-calendar.ts:32`, `server/shared/callback-service.ts:9-11`, `server/shared/callback-service.ts:22-24`, `server/functions/manageInternalCalendar/entry.ts:41`.

Scenario: the visitor's appointment request lands as a lead (B1). A shop manager opens the Calendar page and confirms it for Saturday 10:00 (`manageInternalCalendar` action `confirm`). An hour later another visitor uses the callback form; the workspace's callback calendar is Outlook. Saturday 10:00 is offered and reserved in Outlook. Two customers, one slot.

Evidence (code trace):
- `confirmInternalAppointment` always writes `provider:'internal'`, `host_account_id:'internal:'+workspace.id` and checks holds only for that host (`internal-calendar.ts:32`). It never calls Graph, so the appointment is not in Outlook.
- Outlook availability uses `activeHolds(config.host_account_id)` where the host is the Outlook account id, plus Outlook busy times (`callback-service.ts:9-11`, `:24`). Internal appointments have a different `host_account_id`, so they are invisible. Workspace-wide `blockedTimes` only covers manual "unavailable" periods.
- The reverse also holds: the internal confirm only checks `internal:` holds, so it can confirm on top of an Outlook callback reservation.

Minimal fix: make holds workspace-wide for the shop's diary. In `activeHolds` (used by `offerSlots` and `createCallback`) and in `confirmInternalAppointment`, filter by `workspace_id` across all non-cancelled reservation states rather than by `host_account_id` when the workspace has one shared diary; and when the published callback provider is Outlook, have the Calendar page confirm write through `calendarClient(config).reserve` (or refuse with a clear message). A regression test: create an internal appointment, then assert `offerSlots` for an Outlook config excludes that time and `createCallback` returns 409.

### H1. High. No automatic reconciliation of "unknown" reservations; no retry on Graph 429 or 5xx

Files: `server/shared/callback-service.ts:90-94`, `:96-104`; `server/functions/calendarRecovery/entry.ts:33`; `server/shared/callback-calendar.ts:12-16`; `server/functions/manageCallbacks/entry.ts:90`.

Scenario: Graph returns 429 (throttling) or 503, or the POST times out after 20 seconds, while the visitor confirms Saturday 11:00. The request moves to `reservation_state:'unknown'`, status "Needs follow-up". The visitor is told the time is not yet confirmed (correct). Nothing ever retries it.

Evidence (code trace):
- `call()` throws on any non-2xx with no retry and no `Retry-After` handling (`callback-calendar.ts:12-16`).
- `reserveCallback`'s catch keeps the hold and sets `unknown` (`callback-service.ts:90-94`). That is the right safety choice, but the only caller of `recoverCallback` is the signed-in staff action `recover` (`manageCallbacks/entry.ts:90`). `grep` finds no scheduler for `CallbackRequest`.
- `calendarRecovery` only handles the legacy `Booking` entity (`calendarRecovery/entry.ts:33`), which is unused while `LIVE_BOOKING_IMPLEMENTED=false`.
- Consequence: the 11:00 slot stays held (blocks every other visitor) until a human presses Recover. If the Graph POST had actually succeeded, the Outlook event exists but the visitor got no confirmation and no email.

Minimal fix: add a scheduled job (same `onlyOne` lease pattern as `commerce-schedule.ts`) that calls `recoverCallback` for rows in `unknown`/`processing` whose `next_attempt_at` has passed and whose `start` is in the future, and emails the owner when `attempts` reaches the limit. In `call()`, retry once on 429/503/504 honouring `Retry-After` (capped at a few seconds) before failing.

### H2. High. Outlook token refresh failure silently turns booking off, with nobody told

Files: `server/runtime/oauth.ts:25`, `server/runtime/oauth.ts:10`, `server/functions/manageCallbacks/entry.ts:34`, `server/shared/callback-service.ts:22-24`.

Scenario: the host changes their Microsoft password, an M365 admin revokes consent, or the refresh token lapses after inactivity. The next refresh returns `invalid_grant`.

Evidence (code trace): `tokenRequest` fails with 502 "Identity provider rejected the connection." (`oauth.ts:10`), `callbackCalendarToken` does not mark the `OAuthConnection` as broken (`oauth.ts:25`), and `offerSlots` throws. `manageCallbacks` catches it and shows every visitor "Live availability could not be checked. You can request manual follow-up." and logs `callback_availability_failed` with no reason (`manageCallbacks/entry.ts:34`). A booking already in flight becomes `unknown` (H1). No email goes to the host or owner, and the settings page still shows the calendar as connected (it only checks that a row exists, `manageCallbacks/entry.ts:45`). No booking is lost, but booking stops quietly until someone notices.

Minimal fix: on a refresh failure, record `needs_reconnect:true` and the time on the `OAuthConnection`, include it in the `connections()` response so the settings page shows "Reconnect", email the workspace owner once per day while it persists, and log the provider error code (not the body) in the warning.

### H3. High. The typed form offers only the 12 earliest 15-minute starts, all on one day

Files: `server/shared/callback-service.ts:24`, `server/shared/callback-calendar.ts:67-75`, `src/components/widget/BdCallbackForm.jsx:14`.

Scenario: a bride on Monday wants a Saturday appointment. She presses "Check callback times".

Evidence (local probe test, Tuesday hours 10:00 to 17:00, 60 minutes plus 15 buffer, horizon 30 days): `freeSlots(candidateSlots(cfg, now), [], [])` returned exactly 12 slots, all "Tuesday 8 December", 11am, 11.15am, 11.30am ... 1.45pm. The test asserting 12 slots on a single day passed. `candidateSlots` steps every 15 minutes (`callback-calendar.ts:68`) and `offerSlots` caps at 12 when no range is passed (`callback-service.ts:24`); `BdCallbackForm` never passes a range (`BdCallbackForm.jsx:14`). "Refresh times" returns the same list. Her only route to Saturday is "None of these suit me", which turns the booking into manual follow-up.

Minimal fix: step candidates by `duration+buffer` from each window start (or by 30 minutes), and return up to a few slots per day across the horizon (for example 3 per day, 30 in total) or add a day picker that passes `range`. Add a test that the offer spans more than one day.

### M1. Medium. Open redirect in the server-side OAuth `returnTo`

File: `server/runtime/oauth.ts:9` (stored), used as `Location` at `oauth.ts:12-13`.

Scenario: an attacker sends a link that starts Google sign-in with `returnTo=/.//evil.example`. After a genuine Google sign-in, the browser is redirected off-site, a classic phishing hand-off.

Evidence (Node check with the same logic): `new URL('/.//evil.com', origin)` is same-origin, and `pathname+search` is `//evil.com`; likewise `/..//evil.com` and `https://app.example.com//evil.com`. The server stores that as `return_to` and later sends `Location: //evil.com`, which browsers treat as protocol-relative. The front end's `src/lib/authReturnTo.js` already guards exactly this case, but the server does not.

Minimal fix: in `oauthStart`, after building the path, reject it (fall back to `/portal`) if it starts with `//` or contains a backslash, mirroring `safeReturnTo()`.

### M2. Medium. Handoff email states a booked time when the reservation failed or is unconfirmed

File: `server/shared/handoff-summary.ts:70`.

Scenario: the Outlook busy check finds a clash (`reservation_state:'none'`, "Selected time is no longer available") or Graph times out (`unknown`). The expert's email still says "Time: Saturday 12 December 2026 at 11:00 (Europe/London)".

Evidence: `handoffSummaryText` prints `row.start` whenever it is set, regardless of `reservation_state` (`handoff-summary.ts:70`). `createCallback` stores `start` from the chosen slot before reserving (`callback-service.ts:53`), and `manageCallbacks` passes the final row into `routeHandoff` (`entry.ts:41`).

Minimal fix: print the time only when `reservation_state==='reserved'`; otherwise print "Requested ... (not booked: <reason>). Arrange a time with the visitor."

### M3. Medium. With team calendars on, the voice path offers one person's slots, then books another person's calendar

Files: `server/functions/converseWithAgent/entry.ts:42`, `:110`; `server/functions/manageCallbacks/entry.ts:29`; `server/shared/team-calendars.ts:124-133`.

Scenario: team routing is enabled. In a voice conversation, slots come from `conversation.callback_config || callbackSnapshot()` (the workspace calendar), but the submit goes through `manageCallbacks`, which applies `routedCallbackConfig` and books in the routed person's calendar.

Evidence: `eligibleForm` builds `callback` from the snapshot with no routing (`converseWithAgent/entry.ts:42`) and `checkAvailability` offers from it (`:110`). `manageCallbacks` routes at submit (`entry.ts:29`). The routed person's working hours are never checked at reservation; only their busy times are (`reserveCallback`, `callback-service.ts:71`). A slot outside the person's hours can be booked. If the person's busy check clashes, the visitor gets "not booked" after confirming.

Minimal fix: call `routedCallbackConfig` in `eligibleForm` before offering, and in `createCallback` reject a `start` that is not in `candidateSlots(config)` for the config actually used.

### M4. Medium. A team member's own Outlook can be configured but never works

Files: `server/shared/team-calendars.ts:159-163`, `server/shared/callback-calendar.ts:39`.

Scenario: a stylist who is a workspace member (not owner or admin) connects their Outlook, and the admin sets them as a team calendar person with "own calendar".

Evidence: `accountFor` accepts `member_emails` (`team-calendars.ts:160`), but `calendarClient` refuses any host who is not the owner, in `admin_emails`, or a platform admin: "Callback host access was revoked." (`callback-calendar.ts:39`). Every availability check for that person fails and visitors see "Live availability could not be checked."

Minimal fix: in the `callback-calendar.ts:39` check, also accept `member_emails` when the config came from team routing (or align `accountFor` to owners and admins and say so in the settings UI).

### M5. Medium. Lead submit has no idempotency; concurrent submits create two leads and two team emails

File: `server/functions/manageLeadRequest/entry.ts:68-90`, `:112`.

Scenario: a double tap on a slow mobile connection, or a voice submit racing a typed submit, sends two `submit` calls for the same conversation at once.

Evidence (code trace): both read `conversation.lead_id` as empty (`:68`), both `LeadRequest.create` (`:90`), both run `routeLeadHandoff`, so two handoff summaries go out. Only the voice path wraps the call in `atomic('team-handover:'+workspace.id)` (`converseWithAgent/entry.ts:231`); the typed `EnquiryForm` and `BdBookingReview` do not. There is no idempotency key in the lead path, unlike `createCallback`.

Minimal fix: wrap the create-or-update block in `atomic('lead-submit:'+conversation.id, ...)` and re-read `conversation.lead_id` inside it.

### M6. Medium. A handoff email stuck in "sending" or "failed" is never retried

File: `server/shared/handoff-summary.ts:93-99`.

Scenario: the process restarts during the SMTP call (deploy, app pool recycle), or SMTP is down for a minute.

Evidence: `sendHandoffSummary` treats `sending` as done forever (`:93`), has no lease expiry (unlike `appointment-mail.ts`, which uses a 5-minute lease), and `failed` is never retried. The send runs after the visitor response (`void ...` in `manageCallbacks/entry.ts:114`). The team is then never told about that lead except by checking Leads.

Minimal fix: add `handoff_summary_until` as a lease like `appointment-mail.ts`, and let the scheduled job from H1 retry `failed` and expired `sending` rows a few times.

### M7. Medium. Staff cannot cancel an Outlook reservation while the workspace is paused or the host lost admin rights

Files: `server/shared/callback-calendar.ts:39`, `server/functions/manageCallbacks/entry.ts:100-102`.

Scenario: Detent pauses the workspace (kill switch) or the host is removed from `admin_emails`. A customer phones to cancel. Staff set the request to Cancelled in Leads.

Evidence: `calendarClient` throws "Callback host access was revoked." unless `ws.status==='active'` and the host is still an owner or admin (`callback-calendar.ts:39`). The `status` action then fails with 409 "Cancellation could not be verified" (`manageCallbacks/entry.ts:102`) and the row cannot be cancelled at all, so the Outlook block remains. The kill-switch spec says bookings are never touched while off; that should not stop staff managing them.

Minimal fix: pass `{probe:true}`-style allowance for staff cancel (allow `paused`), and when the host has lost access, let staff mark it Cancelled with an activity note "remove the Outlook event by hand".

### L1. Low. Recovery trusts `transactionId` in `calendarView`; if absent, "resolve" releases a live event

Files: `server/shared/callback-calendar.ts:52-57`, `server/functions/manageCallbacks/entry.ts:91-95`.

Evidence: `find` matches `e.transactionId===identity` on `calendarView` results. If Graph does not return `transactionId` there for this tenant, `find` is always null, the recovery busy check then sees Engage's own event as a clash (`callback-service.ts:72-73`), and the staff `resolve` action records "Host verified that no callback reservation exists" and releases the hold while the Outlook event still exists. Not reproduced: needs a live tenant check.

Minimal fix: before go-live, create one event with a `transactionId` on the customer's tenant and confirm `calendarView?$select=transactionId` returns it. As belt and braces, also match on subject plus the request reference in the body.

### L2. Low. Public lead endpoint returns raw error text to visitors

File: `server/functions/manageLeadRequest/entry.ts:215`.

Evidence: the catch returns `detail: String(error?.message || error)` to an unauthenticated visitor. Database and validation messages (table names, field names) can leak. No tokens are involved; I found no token or Authorization header written to logs anywhere in scope, and stored tokens are AES-256-GCM encrypted (`oauth.ts:6`).

Minimal fix: drop `detail` from the response and log it server-side without personal data.

### L3. Low. Visitor gate fails open on a database error

File: `server/app.ts:84`.

Evidence: if `visitorGate` throws (database blip reading `PilotSettings`), the catch calls `next()`. `manageCallbacks` and `manageLeadRequest` then only check `ws.status==='active'`, not the customer switch (`assistant_on_website`) or the platform switch. A paused workspace (`status:'paused'`) is still refused, so the exposure is limited to the customer and platform switches during a database fault.

Minimal fix: return 503 from the gate on error for the visitor functions.

### L4. Low. Slot list and chat confirmation omit the time zone

Files: `src/components/widget/BdCallbackForm.jsx:30`, `server/shared/callback-service.ts:18`.

Evidence: slot labels are rendered in the workspace zone (correct, and DST-safe; see below) but the list shows "Saturday 12 December at 11am" with no zone; only the review step adds "· Europe/London". The chat confirmation also omits it. A visitor in Dublin is fine; one in Dubai booking a fitting before travelling can misread it. The confirmation email does include the zone.

Minimal fix: add "UK time" (or the zone) to the time-step heading and to `publicResult`.

### L5. Low. Qualification words match as prefixes

File: `server/shared/qualification-criteria.ts:47`.

Evidence: `mentions` accepts `text.includes(' '+word)`, so "not now" and "nowhere near" match the ready word "now"; "not today" matches the urgent word "today". The route and priority on the lead and the expert email can be wrong. It never blocks contact.

Minimal fix: match whole words (`' '+word+' '` only) and skip a word preceded by "not".

### L6. Low. Microsoft account must equal the Engage sign-in email

File: `server/runtime/oauth.ts:13`.

Evidence: the callback compares `mail || userPrincipalName` to the Engage account email exactly. If the shop owner signs in to Engage as `info@` but their M365 mailbox is `sarah@`, the connection is refused with "Connect the calendar matching your sign-in email." Not a bug, but a go-live trap.

Minimal fix: none in code; check the host's Engage sign-in matches their M365 primary address before onboarding.

---

## Checked and found sound

- Concurrency: `atomic()` uses SQL Server `sp_getapplock` inside a transaction, so it holds across IIS worker processes. Two visitors confirming the same Outlook slot are serialised on `callback-create`; the second gets 409 "That time was just taken" (`callback-service.ts:44`). Retries with the same form reuse the idempotency key and return the original row (`:35-36`).
- Graph creation uses `transactionId` derived from the request id, and recovery looks before it writes (`reserveCallback` calls `find` first). Paging follows `@odata.nextLink` up to 10 pages and refuses foreign page URLs (`callback-calendar.ts:48`).
- Time zones: `candidateSlots` walks UTC instants and tests local wall time. My probe across the 25/10/2026 and 28/03/2027 changes found every slot inside local opening hours and after the notice period, and no slot spanning the change. Past times are refused at submit (`callback-service.ts:42`) and at reservation (`:70`). Outlook times are requested and parsed in UTC (`Prefer: outlook.timezone="UTC"`).
- Paused workspace and kill switch: all visitor booking and enquiry endpoints are in `VISITOR_FUNCTIONS` and refused while any switch is off; handlers also require `status==='active'`.
- Tenant isolation: every staff action checks `row.workspace_id===ws.id`; a host can only delegate their own connection (`manageCallbacks/entry.ts:59`), and publishing re-checks the host is an owner or admin. OAuth state is random, single use, 10-minute expiry, cookie-bound, PKCE S256, and the Outlook connection must be completed by the same signed-in account.
- Confirmation email: claimed under a lock with a 5-minute lease and a token check (`appointment-mail.ts`); sent once in normal operation. Visitor resend refuses when already sent.
- Lead and callback rows always carry `conversation_id`; `manageLeadRequest` refuses to attach a lead from another conversation (`:69`).

## Enquiry form with booking switched off

Works, by code trace and the passing `unified-leads` and `handoff` suites. With provider `manual` the callback form offers no times and saves a "manual follow-up" request; with an appointment request the typed widget shows `EnquiryForm`, which saves a `LeadRequest` with the conversation link, the visitor's browser time zone and consent, records answers, emails the handoff summary and shows "Your appointment request has been saved. The team will confirm a time." Caveats: M5 (double submit), M6 (email retry), L2 (error detail). The visitor must first have told the assistant which service they want; otherwise the endpoint answers "Tell the assistant which service you'd like to discuss before arranging a call." That is by design but worth knowing when testing.

## What the visitor sees on each failure

| Failure | Visitor sees | Correct? |
|---|---|---|
| Graph or token error while listing times | "Live availability could not be checked. You can request manual follow-up." | Yes, but see H2 |
| Slot taken by someone else first | 409 "That time was just taken. Refresh availability to choose another." | Yes |
| Offer older than 10 minutes | 409 "These times have expired..." | Yes |
| Outlook busy at reservation | "Your callback request has been saved. The team will contact you to arrange a time." | Yes; team email wrong (M2) |
| Graph 429/5xx/timeout at reservation | "...the calendar reservation is not yet confirmed..." | Yes; never auto-recovered (H1) |
| Server 500 | "The callback request could not be completed. Please retry." Retry is idempotent | Yes |
| Confirmation email fails | Appointment: "I couldn't send a confirmation email..." | Yes |
| Assistant switched off | "Sorry, this chat has been switched off." | Yes |

## Process note

AGENTS.md and docs/COMMIT_VERSIONS.md ask for an annotated version tag with every commit. This review was instructed to push the branch only, with no tags, so the commit carries the version in its subject but no tag. CI may flag the missing tag on this branch.
