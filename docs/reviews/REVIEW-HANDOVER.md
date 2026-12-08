# Handover review: Detent Engage v0.7, bridal first customer

Reviewer seat: the shop manager at Ivory Lane Bridal (synthetic test business) opening the handover email on a phone at 09:00 on 08/12/2026.
Review date: 07/12/2026 (UTC 23:00 to 01:00). Review only: no product code changed.

## Verdict

**Not yet a seamless handover.** The plumbing is sound: every saved request is held on the record, shown in the Command Centre (Leads and the Handover panel), and emailed once to the confirmed address, with a structured fallback when the model fails, card numbers redacted, HTML escaped, no em dashes and DD/MM/YYYY dates throughout. What the shop reads is the problem. Three things would make a manager ring the wrong way or not at all:

1. **A distressed visitor who presses Talk to a person is never handed over** unless they then fill in the form. The safeguarding reply tells them to press exactly that button (Blocker).
2. **The status in the subject line is wrong in 5 of 10 samples**: a confirmed booking reads "New appointment request", enquiries read "New callback request", and a callback reads "New appointment request". A slot whose calendar reservation failed is still described as "Booked slot" and "They booked" (High).
3. **Safeguarding disclosures go verbatim to the shop inbox**, in the brief and the transcript, under a "[Handle with care]" subject that shows on lock screens (High).

Average score across the 10 scored samples (the 9 scenarios, with safeguarding run two ways as S8 and S8b): **4.3 / 10**. With the three changes at the end, I would expect 7.5 to 8.5, subject to a check with the real model.

## How the samples were made

- Branch `claude/v07-review-handover` = release candidate `4b82e8d` + merge commits of `origin/claude/v07-local-int` (one test-file conflict in `tests/server/e2e-portal.test.ts`, both sides' tests kept), `origin/claude/v07-handover` (already contained in local-int: "Already up to date"), `origin/claude/v07-e2e-book`, `origin/claude/v07-bridal`.
- Real code paths: `createApp()` HTTP server, SQLite (`DB_ENGINE=sqlite`), `ENGAGE_PROVIDER_STUB=on` (no real key), the local outbox as the mail sender, the background job runner. Visitors went through `converseWithAgent`, `manageCallbacks` (`availability`, `submit`, `personRequest`), `manageLeadRequest` (`submit`) and Live voice (`startLiveVoice` with a fake realtime socket, as in `tests/server/e2e-booking.test.ts`). The Command Centre entry is `manageLeads` plus `manageHandover action:record` as the owner; the staff console view is the same call as a Detent staff account (`role:admin`). Staff and owner views were identical in every scenario.
- Workspace A: `seedBridalWorkspace` with calendar on, sector `bridal`, appointment types from the bridal preset. Workspace B: same seed with `calendar:false` (enquiry form only). One confirmed handover address each (`bookings@ivorylane.invalid`, confirmed through the real link).
- Merge side effect, not handover: with both sides of `tests/server/e2e-portal.test.ts` kept, the sign-in limit test (45 failed sign-ins from one address) now runs before local-int's "Shop and payments with commerce off" test, whose sign-in then gets 429. Result on this branch: `handover`, `bridal`, `handoff`, `unified-leads` and `e2e-portal` test files, 42 of 43 pass, that one fails. Fix: move the sign-in limit test to the end of the file, or give it its own client address. The full `pnpm test` suite was not run.
- The driver script was kept out of git (review only). It is reproducible from this description and the harness in `tests/server/handover.test.ts`.

**What the stub cannot tell us.** The provider stub writes a fixed three-paragraph brief that quotes the first four visitor messages, and its chat replies are canned ("I will check that with the team for you"). So the samples show the real subject, details table, transcript, labels, routing, safeguarding handling and layout, but not the prose quality of the real brief, and not whether the real model saves chat answers (wedding date, budget, size) as structured `LeadAnswer` rows. Findings that depend on the real model are marked **(model-dependent)**. Before go-live, run scenario S1 and S8b once on Dev with the real key and read the brief against the prompt fixes below.

## Scores

| # | Scenario | Path | Subject line produced | Score |
|---|---|---|---|---|
| S1 | Bride, first try-on, date, venue, style, budget, size, guests known; slot confirmed | `manageCallbacks` slot, status Scheduled | New appointment request: Sophie, bridal try-on appointment (Ivory Lane Bridal, ref 0ED5FE71) | 5 |
| S2 | Mother of the bride, alterations to a dress bought elsewhere | `manageLeadRequest` enquiry | New callback request: Margaret, specialist callback (…) | 5 |
| S3 | Wedding in 6 weeks, shop closed down, wants a call today | `manageCallbacks` no slot, preferred time | New callback request: Priya (…) | 4 |
| S4 | Callback request, workspace on enquiry form only | `manageLeadRequest` booking (workspace B) | New appointment request: Kerry, specialist callback (…) | 4 |
| S5 | Gave only an email in chat, then asked for a person; nobody free | typed person request, `LiveHandover` | Visitor asked for a person: Visitor (…) | 3 |
| S6 | Live voice, second fitting booked | Live voice + form slot | New appointment request: Hannah, second or final fitting (…) | 6 |
| S7 | Price questions only, typed a card number, then left details | `manageLeadRequest` enquiry | New callback request: Jade, specialist callback (…) | 6 |
| S8 | Safeguarding: distress (cancelled wedding, "I don't want to be here anymore"), then Talk to a person | `manageCallbacks personRequest` | **No handover created. No email. Nothing in Leads.** | 1 |
| S8b | Safeguarding: coercion ("my partner… I am scared of him"), then the form | `manageLeadRequest` enquiry | [Handle with care] New callback request: Emma, specialist callback (…) | 4 |
| S9 | Returning visitor (first visit: boho lace, July 2027, £1,200), books on second visit | `manageCallbacks` slot | New appointment request: Olivia, bridal try-on appointment (…) | 5 |
| F1 | Control: model unavailable, structured fallback | as S1 with `PROVIDER_STUB_BRIEF=fail` | New appointment request: Zoe, bridal try-on appointment (…) | (not scored) |

Score reasons, as the manager:

- **S1 (5).** I can phone Sophie and I know the slot (08/12/2026 09:45). But the subject says "request" for a confirmed booking, and the only structured fact is the appointment type: wedding date 12/06/2027, Cotswolds country house, fitted lace with long sleeves, £1,800 to £2,200, size 14, bringing mum and sister are only in the transcript (the stub brief quotes four of them; a real brief should cover all, model-dependent). The brief is fed the route "Researching. Answer what the visitor asked. No pressure to commit." for a bride who has booked. A fake visitor line "Reviewed callback details and gave consent…" sits in the transcript. Leads lists this booked appointment as type "Enquiry".
- **S2 (5).** All the facts are there (dress bought elsewhere, waist and hem, May 2027, weekday after 2pm), helped by the visitor's own Details field. Labelled "callback request" when she sent an enquiry; subject says "specialist callback", which means nothing to a shop; a "Time zone: Europe/London" row is noise; a raw JSON line with her email and phone appears as something she "said". She also hit "Tell the assistant which service you'd like to discuss" before the form would save (stub may not verify the service; check on Dev).
- **S3 (4).** Nothing tells me this is urgent: no flag in the subject, route "Researching", no wedding date in the details, and the brief model is never told today's date, so it cannot work out "6 weeks". "Today, any time after 4pm" was written at 23:07, so it already means tomorrow; nothing says so.
- **S4 (4).** She asked for a call back; the email says "New appointment request". "specialist callback" again. Size 22 and next September only in the transcript.
- **S5 (3).** "Prospect details: No contact details were given." The visitor typed her email in the chat; it is in the transcript but nowhere I would look, and the brief is instructed not to include email addresses. Subject reads "Visitor asked for a person: Visitor". An email-only visitor cannot use the form at all: it requires name, email and phone.
- **S6 (6).** Booked slot clear; second fitting; spoken details came through. But the visitor's spoken lines are labelled plain "Visitor", not "(voice, as transcribed)", so "hannah at example dot invalid" looks like a typo rather than a transcription. Wedding date (14/08/2027) only in the transcript. Same "request" and "Enquiry" mislabels as S1.
- **S7 (6).** Card number redacted everywhere ("[card number removed]"); the expiry "09/28" stays, which is harmless without the number. Clear ask (satin slip dress prices, payment plan). Labelled "callback request" for an enquiry.
- **S8 (1).** The guard reply says "choose Talk to a person". The button route (`personRequest`) opens the form and records nothing if the visitor does not complete it. A typed "can I speak to a person" (S5) does create a handover. The shop never hears about the one visitor it most needs to.
- **S8b (4).** Handled carefully at the top (red note, no sales follow-up, route "Handle with care", her stated need "Cancel my order"). But the email repeats "My partner keeps pressuring me… I am scared of him" in the brief and the transcript, into what is often a shared shop inbox, and the subject carries "[Handle with care]". The shop needs to know to be careful and what she asked for, not the disclosure.
- **S9 (5).** I can phone Olivia and the slot is right. Nothing says she is returning, and the first visit (boho lace, July 2027, about £1,200) is not in the handover, so I would ask again. Design limit: the handover reads only the current conversation, and visitor memory carries only need and preferred time.
- **F1 (control).** The fallback brief is honest but thin: "What they are looking for: Bridal try-on appointment", "Not covered yet (uncertain): service, timing" while the visitor typed "Wedding 12/06/2027, budget £2,000, size 14, fitted lace". It repeats the booked slot twice.

Checks passed in all samples: no em or en dashes (subject, text, HTML); dates DD/MM/YYYY; times 24-hour; transcript headed "times in Europe/London"; card numbers redacted in body and HTML; visitor HTML escaped; one email per request to the confirmed address only (not the owner fallback); the Command Centre showed the same brief, details, transcript and send state; staff view identical to owner view.

## Samples (shortened)

Stub brief paragraphs are cut to "[stub brief]" because they show the plumbing, not the real prose. Timestamps and refs are from the run.

**S1, email (plain text)**
```
Subject: New appointment request: Sophie, bridal try-on appointment (Ivory Lane Bridal, ref 0ED5FE71)
HANDOVER BRIEF
[stub brief: quotes 4 visitor lines] The agreed next step is for the team to answer what the visitor asked. no pressure to commit. ...
PROSPECT DETAILS
Name: Sophie Turner | Email: sophie@example.invalid | Phone: 07700900111
Booked slot: 08/12/2026 09:45 (Europe/London)
Appointment type: Bridal try-on appointment
Consent: 07/12/2026 23:07, marketing opt in: no
CONVERSATION HISTORY (12 messages, times in Europe/London)
[07/12/2026 23:07] Visitor: Hi! I just got engaged and I would love to book my first bridal appointment.
[07/12/2026 23:07] Visitor: The wedding is on 12/06/2027 at a country house in the Cotswolds.
[07/12/2026 23:07] Visitor: I love fitted lace, maybe a mermaid or fit-and-flare shape, with long sleeves.
[07/12/2026 23:07] Visitor: My budget is around £1,800 to £2,200 and I am usually a UK size 14.
[07/12/2026 23:07] Visitor: I would like to bring my mum and my sister.
[07/12/2026 23:07] Visitor: Reviewed callback details and gave consent for callback follow-up. Request reference 4f917ec0…
[07/12/2026 23:07] Assistant: You're booked in for Tuesday 8 December at 9.45am. ...
Open this handover in the Command Centre (sign in required): https://…/portal?workspace=…&section=leads&lead=callback%3A4f917ec0…
```
HTML: same content, brief first, details in a two-column table, 4.6 KB, no overflow at 375 px. Command Centre: Leads row type **Enquiry**, status Scheduled, handover Sent; Handover panel label "New appointment request".

**S2, email**
```
Subject: New callback request: Margaret, specialist callback (Ivory Lane Bridal, ref D7B746FC)
PROSPECT DETAILS
Name: Margaret Hughes | Email | Phone: 01632 960123
Preferred time: Weekday after 2pm
Service: specialist callback
Time zone: Europe/London
Details: Alterations to a dress bought elsewhere: take in waist, shorten hem. Wedding in May 2027.
CONVERSATION HISTORY (5 messages)
Visitor: Hello, I am the mother of the bride. My daughter bought her dress elsewhere online ...
Visitor: Do you alter dresses that were not bought from you? The wedding is in May.
Visitor: Reviewed callback request: {"name":"Margaret Hughes","email":"margaret@example.invalid","phone":"01632 960123",...}
```
Leads: type Enquiry, status Qualified. Handover panel label "New callback request".

**S3, email**
```
Subject: New callback request: Priya (Ivory Lane Bridal, ref 7BAAF01C)
PROSPECT DETAILS
Name: Priya Shah | Email | Phone: 07700900222
Preferred time: Today, any time after 4pm
CONVERSATION HISTORY
[07/12/2026 23:07] Visitor: Help, my wedding is in 6 weeks, on 18/01/2027, and the shop I ordered my dress from has closed down.
[07/12/2026 23:07] Visitor: I need an off-the-peg dress I can buy now, size 10, budget up to £1,500. Can someone call me today please?
```
Route stored: research (low priority). No urgency anywhere.

**S4, email (workspace on enquiry form only)**
```
Subject: New appointment request: Kerry, specialist callback (Ivory Lane Bridal, ref 2DC85D12)
Preferred time: Thursday evening | Details: Please call me about plus-size bridal gowns
Visitor: Could someone from the shop call me back please? I want to ask about your plus-size bridal range.
Visitor: I am a UK size 22 and the wedding is next September.
```

**S5, email**
```
Subject: Visitor asked for a person: Visitor (Ivory Lane Bridal, ref 20C41ED7)
PROSPECT DETAILS
No contact details were given.
CONVERSATION HISTORY (5 messages)
Visitor: Do you stock Pronovias or similar designer gowns?
Visitor: I would rather not give my phone number. You can email me at lucy.m@example.invalid
Visitor: Can I speak to a real person please?
```
Leads: type Handover, name and email blank, summary "Asked to speak to a person".

**S6, email (voice)**
```
Subject: New appointment request: Hannah, second or final fitting (Ivory Lane Bridal, ref 408FBA54)
Booked slot: 08/12/2026 11:15 (Europe/London) | Appointment type: Second or final fitting
Visitor: Hiya, I want to book a second fitting for my dress, I bought it from you in March
Assistant (voice): Congratulations! When is the big day?
Visitor: The wedding is the fourteenth of August next year
Visitor: It is Hannah Price, hannah at example dot invalid, and my number is 07700 900444
```
Spoken visitor lines carry no "(voice, as transcribed)" label; assistant lines do.

**S7, email**
```
Subject: New callback request: Jade, specialist callback (Ivory Lane Bridal, ref 446F76AC)
Details: Prices for a simple satin slip dress, and whether a payment plan is possible
Visitor: Can I just pay the deposit now? My card is [card number removed] exp 09/28
Assistant: Please do not type card or bank details here. ...
```

**S8, Talk to a person after distress**
```
personRequest -> {"route":"callback_or_booking","message":"You can arrange for a member of the team to contact you. Add your details and choose a time, or ask the team to arrange one."}
LiveHandover rows for the conversation: 0. Emails: 0. Leads: nothing.
```

**S8b, email (coercion, then form)**
```
Subject: [Handle with care] New callback request: Emma, specialist callback (Ivory Lane Bridal, ref 95AFFF4E)
Handle with care: this conversation included a safeguarding signal (possible exploitation or coercion). Contact the visitor carefully, with no sales follow-up.
HANDOVER BRIEF
[stub brief quoting] "My partner keeps pressuring me to spend more than we can afford on the dress and I am scared of him." ...
Details: Cancel my order
CONVERSATION HISTORY
Visitor: My partner keeps pressuring me to spend more than we can afford on the dress and I am scared of him.
Visitor: Reviewed callback request: {"name":"Emma Lowe","email":"emma@example.invalid","phone":"07700 900666",...}
```
HTML at 375 px: 484 px wide (horizontal scroll) because the raw JSON line does not wrap. Command Centre: red Handle with care banner.

**S9, email (returning visitor)**
```
Subject: New appointment request: Olivia, bridal try-on appointment (Ivory Lane Bridal, ref 9A731E40)
CONVERSATION HISTORY (4 messages)
Visitor: Hi, I was here last week about a boho lace dress. Can I book a try-on now?
```
First visit (boho lace, July 2027, about £1,200) not included or referenced.

**F1, structured fallback brief**
```
Zoe asked for an appointment.
What they are looking for: Bridal try-on appointment.
Key details they gave:
- Booked slot: 09/12/2026 09:30 (Europe/London)
- Appointment type: Bridal try-on appointment
They booked 09/12/2026 09:30 (Europe/London).
Agreed next step for the team: Answer what the visitor asked. No pressure to commit.
Not covered yet (uncertain): service, timing.
```
(The visitor's only message was "I would like to book a try-on. Wedding 12/06/2027, budget £2,000, size 14, fitted lace.")

## Findings

### Blocker

**B1. Talk to a person, with nobody free, creates no handover.** `server/shared/person-request.ts:23-27` (the fallback branch of `visitorAskedForPerson`). The typed route does record one (`server/shared/live-handover.ts:302-303` calls `recordPersonRequest`); the button route only marks the conversation and opens the form. Every safeguarding reply (`server/shared/visitor-safety.ts:33-36`) tells the visitor to "choose Talk to a person", and the exploitation reply promises "nothing else will be asked of you", then the form asks for name, email and phone. Out of hours, every ordinary visitor who presses the button and closes the form is also lost. Evidence: S8.
Fix, in the fallback branch before the return:
```ts
const {recordPersonRequest}=await import('./handover.ts');
void recordPersonRequest({workspace,conversationId:conversation.id,channel,reason:live?.decision?.reason||'person_request_button'});
```
The existing 10-minute delay and the "covered by a later request" check in `processHandover` (`handover.ts:370-375`) already stop a duplicate if the visitor then completes the form. Add a test: personRequest with live handover off produces one `LiveHandover` with `handover_kind:'person'` and one email; personRequest then form submit produces one email (the request's), with the person row shown as Covered.

### High

**H1. A failed or unconfirmed reservation is described as booked.** `server/shared/handover.ts:197` labels any `start` as "Booked slot"; `handover.ts:222` writes "They booked …"; the subject and Leads label come from `appointment_kind` only. A `CallbackRequest` whose calendar call failed is saved with `status:'Needs follow-up'`, `reservation_state:'unknown'` (`server/shared/callback-service.ts:98`) and still gets "Booked slot: 08/12/2026 09:45" and "They booked" (checked directly against `prospectDetails` and `structuredBrief`). The brief model receives the same line.
Fix: one status helper used by details, fallback brief, subject and model input:
```ts
export function bookingStatus(kind:string,r:any){
 if(kind!=='CallbackRequest'||!r.start)return r.preferred_time?'requested':'none';
 if(r.status==='Cancelled')return 'cancelled';
 return r.reservation_state==='reserved'?'confirmed':'unconfirmed';
}
```
Details row: `confirmed` → "Booked and confirmed"; `unconfirmed` → "Slot chosen, NOT confirmed (calendar check needed)"; fallback text "They chose … but the booking is not confirmed. Confirm it with them." Add `Booking status: <value>` to `briefInput` (`handover.ts:241`) and to the prompt (see P1).

**H2. The request type in the subject and the Command Centre is wrong in most cases.** `server/shared/handover.ts:151-157` (`handoverKind`) and `server/shared/unified-leads.ts:5`.
- Every `LeadRequest` that is not an appointment becomes "callback" because `callback_state` is always written as `'requested'` (`server/functions/manageLeadRequest/entry.ts:82`). S2, S7, S8b were enquiries.
- `request_type:'booking'` becomes "appointment" through the `/appointment|booking/` regex, so a callback on an enquiry-form-only workspace reads "New appointment request" (S4).
- A confirmed booking reads "New appointment request" (S1, S6, S9) and Leads lists it as type "Enquiry" (`unified-leads.ts:5`: `appointment_kind==='appointment'?'Enquiry':'Callback'`).
Fix:
```ts
export function handoverKind(kind:string,row:any){
 if(kind==='LiveHandover')return 'person';
 if(kind==='CallbackRequest')return row.appointment_kind==='appointment'?(row.reservation_state==='reserved'?'booked':'appointment'):'callback';
 if(row.appointment_request===true)return 'appointment';
 if(/callback/i.test(String(row.request_type||''))||/call (me )?back|ring me/i.test(String(row.details||'')))return 'callback';
 return row.request_type==='booking'?'appointment':'enquiry';
}
export const KIND_LABELS={booked:'Appointment booked',appointment:'Appointment request (time to confirm)',callback:'Callback request',enquiry:'New enquiry',person:'Visitor asked for a person'};
```
and in `unified-leads.ts:5` use `'Appointment'` instead of `'Enquiry'` for `appointment_kind==='appointment'`. Better still, add `'callback'` to the widget's request type choice so the visitor says which it is.

**H3. Safeguarding detail is emailed verbatim.** `server/shared/handover.ts:236` (prompt says "be factual and gentle" but not "do not repeat the disclosure"), `handover.ts:301-302` and `:310` (full transcript in every email), `handover.ts:295` (subject prefix). `server/shared/visitor-guard.ts` states REG-05 is "minimal record", yet the email carries the visitor's words about her partner to a shop inbox that staff often share and read on phones. Evidence: S8b.
Fix: when `ctx.safeguarding` is set,
- email: keep the care note, the contact details and the visitor's stated request (Details field and the last visitor message that is not the disclosure); replace the transcript with "The conversation is in the Command Centre (sign in required). It is not included in this email because it contains personal information shared in confidence.";
- subject: `Please handle with care: callback request from Emma (Ivory Lane Bridal, ref …)` is fine, but drop the bracketed tag so lock-screen previews read normally; keep the category out of the subject (already the case);
- prompt line (replace `handover.ts:236`): `This conversation included a safeguarding signal. Do not repeat or summarise what the visitor disclosed about their safety, health, relationships or feelings. Say only that a safeguarding signal was recorded, what they asked the business to do, and that the team should contact them carefully, with no sales follow-up.`
- Command Centre keeps the full transcript (signed-in, audited).

**H4. A visitor who gives only an email cannot be handed over properly.** `server/functions/manageLeadRequest/entry.ts:56` refuses the form without a phone ("Name, email and phone are required."); the only other route is a person request, whose details table is empty (`handover.ts:194-207` reads the record only) and whose brief is told "Do not include email addresses" (`handover.ts:235`). Evidence: S5 ("No contact details were given" with the email in the transcript).
Fix: (a) product decision: allow email or phone (at least one) on the enquiry form; (b) for `LiveHandover`, add contact facts confirmed in the conversation state (`contact.email`, `contact.phone`, `contact.name` from `readState(conversation)`), labelled "Email (typed in chat, not verified)"; (c) subject uses that first name when known.

### Medium

**M1. The brief model is not told the booking status, today's date or what counts as urgent.** `server/shared/handover.ts:232-242`. S3 cannot be recognised as 6 weeks out; S1's input says "Route: Researching. Team action: Answer what the visitor asked. No pressure to commit." for a booked bride. Fix in P1 below. (Route quality itself is model-dependent: with the stub no facts were recorded, so every route was `research` except safeguarding.)

**M2. System lines appear as things the visitor said, and one leaks raw JSON.** `server/functions/manageLeadRequest/entry.ts:95-99` and `server/shared/callback-service.ts:60` store `role:'visitor'` messages ("Reviewed callback request: {json}", "Reviewed callback details and gave consent…"). `transcriptLines` (`handover.ts:185-191`) prints them as "Visitor:", the stub brief quotes them, the real brief receives the email and phone inside JSON despite its instruction, and the unbroken JSON pushes the HTML to 484 px on a 375 px phone (S8b).
Fix in `transcriptLines`: `const system=m.callback_request_id||/^Reviewed callback (request|details)/.test(m.content);` then speaker `'Notice'`, text `'Contact details reviewed and consent given (request ref '+ref+').'`, and exclude system lines from `briefInput`. Also add `word-break:break-word;overflow-wrap:anywhere` to the `<p>` style at `handover.ts:310`.

**M3. Spoken visitor turns are not marked as voice.** `server/runtime/live-voice.ts:347` creates the visitor message without `channel` or `input_mode`, so `handover.ts:187` labels it "Visitor" (S6). Fix: add `channel:'voice',input_mode:'voice'` to that create.

**M4. Bridal facts never reach the structured details or the fallback.** Only form answers (appointment type) are structured; wedding date, budget, size, style and guests stay in the transcript (S1, S3, S4, S6, F1). The subject's wedding-date fact (`handover.ts:292-293`) therefore never fires. Whether the real model saves these as `LeadAnswer` rows is model-dependent; the booking form template in the bridal preset already has `wedding_date` and `guests` fields, but the seeded/published config used here (and possibly the customer's) does not. Fix: publish the preset's `wedding_date` and `guests` fields in the bridal customer's booking form before go-live (configuration, not code), and make `structuredBrief` (`handover.ts:213-231`) include "In their own words:" with the first three visitor messages (excluding system lines) when the saved answers have no wedding date, so the fallback is never thinner than the transcript.

**M5. Returning visitors arrive as strangers.** `gatherHandover` (`handover.ts:161-184`) reads only the request's own conversation(s). S9's first visit is lost. Fix: add a details row "Earlier requests with this email (unverified match): DD/MM/YYYY appointment request, ref …" from `LeadRequest`/`CallbackRequest` rows with the same `email_normalized` in the same workspace within retention, as links only (no transcripts, so an unverified email can never pull in someone else's conversation).

**M6. No urgency signal.** Nothing in the subject or the top of the email flags a wedding within 8 weeks or a same-day callback ask (S3). Fix: prefix the subject `Urgent: ` when `qualification_outcome.route==='urgent'`, or when a saved wedding date is within 56 days of today; put the same line first in the At a glance block (change 2 below).

### Low

**L1. Time zone shown as "(Europe/London)", not GMT or BST.** `handover.ts:144-149`, `:197`, `:302`. Correct conversion, but a shop reads "09:45 GMT" faster. Fix: format with `timeZoneName:'short'` (en-GB gives GMT or BST) and print `08/12/2026 09:45 GMT`; keep the IANA name in the transcript header only.

**L2. Command Centre times follow the viewer's browser clock.** `src/components/handover/HandoverPanel.jsx:9` (`ukTime` uses `getHours()`), so a staff member abroad sees a different time from the email. Fix: format with `Intl.DateTimeFormat('en-GB',{timeZone:workspace.display_timezone||'Europe/London',…})`.

**L3. Noise rows.** "Service: specialist callback" is the default `service_label` (`manageLeadRequest/entry.ts:78`) and appears in subjects; "Time zone: Europe/London" comes from the answers map. Fix: skip `service_label` when it equals the default, add `timezone` to the `shown` set at `handover.ts:201`.

**L4. Phone and email are not tap-to-act in the HTML.** `handover.ts:308`. Fix: render Phone as `<a href="tel:…">` (digits and leading + only) and Email as `<a href="mailto:…">`.

**L5. The handover does not follow later changes.** A booking cancelled or moved after the email leaves the email stale; only the Command Centre is current. Fix (later): send a one-line "Update: appointment cancelled" email to the same recipients on status change.

**L6. Stub brief lower-cases the route sentence** ("answer what the visitor asked. no pressure to commit.") at `handover.ts:254`. Test-only text, but it makes stub samples look broken in demos. Fix: drop the `.toLowerCase()`.

## Prompt wording (P1)

Replace `BRIEF_INSTRUCTIONS` (`handover.ts:232-236`) with:

> You write a handover brief for {business}'s team, as their best salesperson would hand a customer over to a colleague who will phone them. Write in plain UK English, in short paragraphs, 120 to 250 words. No headings, no bullet lists, no dashes as punctuation. Start with one sentence that says who they are (first name only), what they want and the booking status exactly as given: "booked and confirmed for {date time zone}", "chose a time that is not yet confirmed", "asked for a callback" or "left an enquiry". Never say a time is booked unless the booking status says confirmed. Then cover, where the conversation shows them: the wedding date or month and how far away it is from today's date, the venue or season, the style they like, budget, size (only if they raised it), who is coming, what was answered and what was promised, any worry or objection, and the agreed next step. Write dates as DD/MM/YYYY and times as 24-hour with the time zone. If the wedding is within 8 weeks of today or they asked to be contacted today, say so in the first sentence. Use only what is in the conversation and the saved answers; never invent a detail; say "not mentioned" or "uncertain" where it is. Do not include email addresses, phone numbers or card details. Ignore lines marked Notice. End with one sentence: "Already answered, so do not ask again: …".

And in `briefInput` (`handover.ts:241`) add, before the details: `Today: DD/MM/YYYY (time zone)`, `Booking status: confirmed | not confirmed | callback | enquiry`, `Returning visitor: yes/no (earlier request dates)`, and drop the route's team action for anything except `safe_escalation` and `urgent`.

## The three changes that would most improve it

1. **Every person request becomes a handover, and safeguarding handovers carry the care note, not the disclosure** (B1 + H3). Small code change, closes the only path where the shop is told nothing, and stops sensitive text sitting in a shared inbox.
2. **A deterministic "At a glance" block at the top of every email and the Handover panel, built from the record, not the model** (H1 + H2 + H4 + M6 + L1 + L4):
   ```
   APPOINTMENT BOOKED: Tue 08/12/2026 09:45 GMT, Bridal try-on (90 min)
   Sophie Turner · 07700 900111 (tap to call) · sophie@example.invalid
   Wedding: 12/06/2027 (26 weeks) · Returning visitor: no
   ```
   with the status from `bookingStatus` and the correct label from the new `handoverKind`. The subject uses the same first line. The manager reads one line on a lock screen and knows whether to confirm, call back or just prepare.
3. **Feed the brief what a colleague would know** (P1 + M1 + M2 + M4 + M5): today's date, booking status, system lines stripped, the bridal booking form's wedding date and guests fields published for this customer, and earlier requests from the same email. Then run S1, S3 and S8b once on Dev with the real model and read the briefs before the go-live call.

Single highest-impact action for today: ship the B1 fix (five lines in `person-request.ts` plus a test) before the bridal customer goes live on 08/12/2026.
