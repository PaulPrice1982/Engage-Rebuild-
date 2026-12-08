# v0.7 day-one journeys: four-surface QA

Run: 07/12/2026 22:55 to 08/12/2026 00:10 UTC, branch `claude/v07-fix-qa` (fix-qa feeder for release candidate 2).

Purpose: walk every day-one journey for the first customer (a bridal shop) on the closest thing to RC2, and check that
the website visitor widget, the customer portal (the customer's Command Centre) and the Detent staff Command Centre
show the same truth, with the backend and emails behind them.

## What was tested

**Code:** RC1 (`claude/elegant-brown-cys2p4`, 2026.12.07v0.8 plus patch 4b82e8d) with these feeders merged in order:

| Feeder | Result |
|---|---|
| `claude/v07-local-int` | Merged. Conflicts in `server/shared/live-chat.ts` (kept local-int's `requestType`, RC1's lazy import of `callbackSnapshot`) and `tests/server/e2e-portal.test.ts` (kept both sets of tests). |
| `claude/v07-cloud-int` | Merged. Conflicts in `server/app.ts` (kept the scale limiter and route metrics, RC1's sign-in limit that skips `me` and `logout`, and the handover-confirm routes), `server/runtime/live-voice.ts` (kept cloud-int's guard in the voice brain: `screen` and `saveGuard`), `server/shared/live-brain.ts` (RC1's `form`, `turn` and seller block plus cloud-int's `knownText` conversion) and the help library (both changes kept). |
| `claude/v07-cloud-int-b` | Merged. Conflicts in `KnowledgePanel.jsx` (both: `formatDateTime` and readable source types) and the help library (RC1 roles text, cloud-int-b conversation cap wording). |
| `claude/v07-rc2-local` | **Not merged.** 17 files conflict; it is built on a different base (none of RC1 or the other feeders are its ancestors). The RC2 assembler merges it first in its own order. |
| `claude/v07-live` | Merged. Its new commits are merges of `wip/v07-int`, already in the tree; the three conflicting files kept the tree's version (a superset), and one capitalisation fix in `conversation-state.ts` came in. |

The bridal starter pack (`claude/v07-bridal`, `docs/bridal`, Bridal sector preset) is not one of the listed feeders, so
it is not in this tree. The shop was seeded with `scripts/e2e-booking-seed.ts` (Ivory Lane Bridal, internal calendar,
Monday to Saturday, appointment type question) plus three approved knowledge sources with prices, designers, sizes,
lead times, deposits, alterations, address and parking. All data is synthetic.

**Stack:** the API on SQLite (`DB_ENGINE=sqlite`) with the provider stub (`ENGAGE_PROVIDER_STUB=on`), emails written to
the local outbox, the portal through Vite. Voice used the end-to-end test transport (`useLiveVoiceTransport`, as in
`tests/server/e2e-voice.test.ts`) with every request to openai.com, anthropic.com and ElevenLabs refused in the process,
and a browser stub for the WebRTC answer. No real provider key was used.

**Browser:** Chromium through Playwright, the real embed snippet (`buildSnippet`) on a host page, at phone width
(390 x 844) and desktop width (1366 x 900). Screenshots are in `docs/qa/` (JPEG, 37 files, 1.6 MB).

**Limits of this run.** The provider stub answers with the first sentence of the best matching passage. It shows that
answers are grounded, routed and recorded, but it cannot show the shop's voice, answer quality, or how Live words an
instant reply while a form is open. Those need a Dev run with the real key before Thursday.

## Results

Pass means the journey worked on that surface at both widths unless a width is named. W = widget, C = customer portal,
S = staff Command Centre, B = backend and email.

| # | Journey | W | C | S | B | Notes |
|---|---|---|---|---|---|---|
| 1 | Product and price questions, typed | Pass | Pass | Pass | Pass | Grounded answers with sources; no qualifying question after answers; usage counted the same on C and S. Answer quality not assessable with the stub (D15). |
| 2 | Appointment booking, calendar on | Pass with defects | Fail (D6, D7) | Fail (same views as C) | Pass after fix (D3, D4) | Form opens, typed chat never asks for name, email or phone, times offered (no Sunday), review, confirm, visitor and team emailed, Calendar shows it on C and S. Leads calls it an Enquiry; Conversations says no requests. Phone layout D9. |
| 3 | Booking switched off: enquiry form only | Pass (via Calendar only) | Fail (D2) | Pass | Pass after fix (D3) | Enquiry setup "Collect details for my team" does not switch booking off (D2). With Calendar provider set to Manual follow-up: request form only, assistant never asked for form details, request saved, team emailed, Leads and Calendar (Awaiting confirmation) show it. |
| 4 | Callback request | Pass | Pass with defects | Pass | Pass after fix | Calendar on: time reserved, both emailed, Leads shows Callback Scheduled. Manual follow-up: request saved, Leads shows Callback New "To arrange". D12, D13. |
| 5 | Instant reply mid-journey, then continue | Pass | Pass | Pass | Pass | Reviewed instant reply answered word for word before and after the booking; mid-form, the reply is handed to Live by design (`answerFirstBlocked`), the form and typed details stayed and the booking completed. |
| 6 | Voice: start, stop, safeguarding | Pass | Pass | Pass | Pass | Start voice, Listening, spoken answer shown, "I am 15" cancelled Live's reply and the fixed safeguarding wording was spoken and stored, End voice closed the provider connection. Voice conversations and minutes counted on C and S. |
| 7 | Customer switch off; Detent kill switch | Pass | Pass | Pass | Pass | Launcher removed from an open page within 7 seconds and not drawn on new pages for both switches; an open chat answers "Sorry, this chat has been switched off."; both switches audited. D11. |
| 8 | Staff: plan, usage, audit | n/a | Pass with defect (D8) | Pass with defect (D10) | Pass | Plan assigned by staff with a reason shows on customer Charges and Dashboard; usage (3 voice, 16 text, 2 voice minutes, 41 replies, 8 leads, 5 bookings) identical on C and S; switch and plan changes in the customer Audit, Notes and timeline and the global audit log. |
| 9 | Day-one-off features not offered | Pass (Talk to a person offers a callback) | **Fail (D1)** | Fail (D1) | n/a | Detent Actions, Proactive messages and Live conversations are usable by the customer; Shop and payments is in the menu. |

## Fixed on this branch

| Defect | Fix |
|---|---|
| D3 (High). The handover email and Conversations showed internal lines as the visitor's own words: "Reviewed callback details and gave consent for callback follow-up. Request reference <24-character id>." after every booking or callback, and "Reviewed callback request: {"name":...,"email":...}" (raw JSON) after every request form. | The saved line is now plain English, for example "Sent the appointment form with their name, email address and phone number, and agreed to share them and this conversation with the team." (`callback-service.ts`, `manageLeadRequest`, new `server/shared/form-evidence.ts`). In the handover email the line is shown as `Form:` rather than `Visitor:`, older conversations included (the raw JSON is never shown), and the stub brief no longer quotes it as something the visitor said. |
| D4 (Medium). The team email said "New appointment request" for an appointment already reserved in the calendar, and "New appointment request: Chloe, specialist callback" (the default service label) for appointment requests, with "Service: specialist callback" in the details. | Subject is "New appointment booked" or "New callback booked" when the calendar reservation is verified (status Scheduled), otherwise unchanged. The default "callback" service label is left out of appointment subjects and details; the chosen appointment type is used. |
| Merge interactions | `tests/server/e2e-portal.test.ts`: the sign-in limit test (RC1) used up the sign-in limit before local-int's shop test signed in (429); it now runs last. `tests/server/e2e-voice.test.ts` 2b expected the retired handoff summary (`handoff_summary_state`, "New appointment for ..."); it now checks RC1's handover email state and subject. `tests/server/handover.test.ts` asserted the "specialist callback" subject; it now asserts no callback label on an appointment. |

Help: `leads-detail` said the team email never holds contact details or the conversation; it now describes the
handover email (brief, prospect's details, conversation history), the booked and request subjects and the Form line.

## Defects to route

Each has steps to reproduce on a fresh local stack (seed above) unless stated.

**D1 Blocker (fix-gating).** Day-one-off features are offered to the customer.
1. Sign in to the portal as the shop owner. 2. Open Settings, Detent Actions: "Using 0 of 3 Detent Actions on your
plan", New Detent Action and MCP servers are usable. 3. Open Growth, Proactive messages: templates and New message
are usable. 4. Open Growth, Live conversations: "A workspace admin can switch it on below" and the settings are
editable. 5. Settings, Shop and payments is in the menu ("Ask Detent if you would like to try it"). Same in the staff
view of the customer. Screenshots `j9-*`. Matches scope audit item 10.

**D2 High (fix-booking).** Enquiry setup "Booking method: Collect details for my team" does not switch booking off.
1. Calendar provider Internal calendar, published. 2. Enquiry setup, choose Collect details for my team, Save enquiry
settings ("Enquiry settings saved"). 3. In the widget ask to book: the form still says Check appointment times and
books a slot. Cause: the widget and Live decide bookability from the published Calendar provider only
(`server/shared/live-chat.ts:61`, `src/components/widget/WidgetChat.jsx:522`). Only Calendar, Provider, Manual
follow-up gives the request form. Screenshots `j3-setup-off-phone`, `j3-calendar-off-phone`, `j3-form-phone`.

**D5 Medium (handover or qualification).** A confirmed booking is routed Researching, low priority.
1. Book an appointment in the widget. 2. The confirmation reads "Your appointment is booked for ... Thanks for
booking. Goodbye! There is no obligation. The team will only follow up about what you asked." (Goodbye mid-chat,
then more text; the chat carries on). 3. The brief's next step is "answer what the visitor asked. No pressure to
commit". Sources: `qualification-criteria.ts:82` (research route), `calendar.ts:64`.

**D6 Medium (Leads).** 1. Book two appointments and send two requests with booking off. 2. Leads: calendar bookings
show Type Enquiry, the Enquiry column is "–" (the appointment type is not shown), the time column is headed Callback
time; appointment requests awaiting confirmation have status Qualified and are not counted in To follow up (1 shown
for 6 leads, 3 of which need the team). The footer says "Dates use UTC" in a Europe/London workspace set to 24 hour,
and times are shown as am/pm. Screenshots `j2-portal-leads-desktop`, `j34-portal-leads-phone`.

**D7 Medium (Conversations).** After two calendar bookings, Settings, Conversations shows "Enquiries and booking
requests: No saved requests yet" (`LeadRequests.jsx` lists request-form leads only) and says "a request is not a
confirmed appointment". Screenshot `j2-portal-conversations-desktop`.

**D8 Medium (billing).** 1. Staff assign Tier 2 from 07/12/2026. 2. Customer Charges: "84 voice minutes and 840
replies" included. 3. Customer Dashboard: "2 of 68 minutes", "41 of 677 replies". The part-month proration is not
explained. Screenshots `j8-customer-charges-phone`, `j8-customer-dashboard-phone`.

**D9 Low (widget, phone).** At 390 x 844, when the booking form opens the conversation area shrinks to about 30
pixels and the Back to latest button sits over the header, covering the business name. Screenshots `j2-form-phone`,
`j2-times-phone`.

**D10 Low (staff audit).** Audit rows show raw codes (`kill_switch.customer.off`, `kill_switch.detent.on`,
`plan.assign`), and the Action filter has no kill switch or plan entries. Screenshot `j8-staff-audit-desktop`.

**D11 Low (copy).** Staff viewing a customer whose own switch is off read "You have switched the assistant off".
While the Detent switch is off, the customer dashboard shows "Assistant on website: Off" next to a Turn off button.
Screenshot `j7-customer-sees-staff-off-phone`.

**D12 Low (configuration).** The callback form requires "Appointment type: Bridal appointment or Fitting" even for a
callback about alterations, and the team subject then says "bridal appointment". The seed's question applies to both
forms; check the real bridal set-up.

**D13 Low (copy).** Calendar shows "Next callback: Tuesday 8 December at 12pm" before any callback exists (it is the
next free slot); the appointment length field is labelled Callback minutes; with Manual follow-up the callback form
button still says Check callback times.

**D14 Low.** With booking off, the request form has no appointment type or wedding date, and the team email uses the
visitor's browser time zone ("Time zone: UTC", "times in UTC") rather than the shop's.

**D15 Info.** Answer quality, the shop's voice and the wording of an instant reply while a form is open cannot be
judged with the provider stub. Run journeys 1, 2 and 5 on Dev with the real key before the customer tests.

Also seen, not defects: the assistant's line when the form opens ("Please add your details in the form below and
I'll pass them to the team.") is the same whether the visitor will pick a time or the team will confirm one; the
Business sector list has no Bridal option because the bridal preset is not in this tree.

## Validation

- `node --import tsx --test tests/server/qa-form-evidence.test.ts tests/server/handover.test.ts tests/server/callback-workflow.test.ts`: 22 passed.
- `node --import tsx --test tests/server/e2e-portal.test.ts tests/server/e2e-voice.test.ts`: 17 passed (both failed on the merged base before the test fixes).
- `pnpm test` (full, after the fixes, nothing else running): 1033 tests, 1023 passed, 0 failed, 10 cancelled. The 10 cancelled (`mode-switch`, `voice-streaming`, `answer-streaming`: "Promise resolution is still pending") are cancelled the same way on RC1 itself under Node 22 (the repository asks for Node 24). An earlier full run made while browsers were also running had one AT64 lock-timing failure, which passed on its own and in the clean run.
- `pnpm lint`, `pnpm typecheck`, `pnpm test:workflows` and `pnpm build`: all passed.
- `scripts/e2e-booking.mjs` (browser booking and callback): 20 passed on the merged tree before the fixes.
- Browser re-check after the fixes: booking on phone gave the subject "New appointment booked: Amelia, bridal appointment (Ivory Lane Bridal, ref 03066AD9)" and the history line "Form: Sent the appointment form with their name, email address and phone number, ...".
