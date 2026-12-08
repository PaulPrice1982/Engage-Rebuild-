# Detent test workspace: seed and setup checklist (production, Tuesday 08/12/2026)

An internal workspace in production, used to test real ChatGPT Live (typed and voice), callbacks, the calendar and the kill switch before any customer is switched on. It stays in production afterwards as the target of the daily smoke test (`scripts/smoke-prod.mjs`, runbook section 11). Every fact in it is invented and clearly about Detent, so nothing from it can be mistaken for a customer's information.

The name must contain "Detent test". The smoke test refuses to save callbacks or use the kill switch on any workspace whose name does not, which protects real customers.

Do this signed in as the Detent owner created in runbook section 9.

## 1. Create the workspace

1. [ ] Command Centre, Customers, New customer.
2. [ ] Business: Business name `Detent test`. Customer admin email: a Detent mailbox you can read (not a customer's). Business sector: Retail and e-commerce. Website: the test page address you will use (see step 3).
3. [ ] Allowed websites: one `https://` address Detent controls, for example a test page on Detent's own site. The smoke test sends this address as `SMOKE_HOST_ORIGIN`. Write it on the go-live sheet.
4. [ ] Portal access: no customer users. Detent staff can open it from Command Centre.
5. [ ] Save and continue through the wizard. On Review & finish choose Finish and keep paused for now.
6. [ ] Write the workspace id (in the address bar when the workspace is open) and the embed key (Add to website, in the installation code) on the go-live sheet.

## 2. Knowledge (Knowledge, Add knowledge, Text)

Add these three sources, then approve each one.

1. [ ] Title `Opening hours`. Text: `The Detent test showroom is open Monday to Saturday, 9am to 5pm. It is closed on Sundays and bank holidays.`
2. [ ] Title `Appointments`. Text: `A Detent test consultation lasts 60 minutes and is free. Consultations are by appointment only. Bring photos of anything you like.`
3. [ ] Title `Prices`. Text: `The Detent test standard package costs £100.00 including VAT. The premium package costs £250.00 including VAT. Prices are for testing only.`
4. [ ] Each source shows Approved.

## 3. Instant replies

1. [ ] Open Instant replies. After a minute or two, prepared replies appear for questions such as the opening hours. If the list is still empty after a few minutes, use Refresh likely answers in Staff, AI & voice.
2. [ ] Review the opening hours reply and choose Mark as reviewed.

## 4. Assistant settings

1. [ ] Assistant: assistant name `Sam`, welcome message `Hello, this is the Detent test assistant. What can I help you with?`, AI disclosure on.
2. [ ] Assistant, Language and sector: Business sector Retail and e-commerce; Style and boundaries `Friendly and brief. This is a Detent test assistant.` Save.
3. [ ] Staff, AI & voice: voice on, Sector policy Retail (UK). Leave Continuous voice, One voice and Small talk unticked.
4. [ ] Voice & region: timezone Europe/London, a voice chosen.

## 5. Bookings and callbacks

1. [ ] Calendar: Internal calendar. Working hours Monday to Saturday, 09:00 to 17:00. Call length 15 minutes. Publish callback changes.
2. [ ] Calendar, How appointment requests are handled: choose Book into our Engage calendar (this is how the console names the diary option once the provider is Internal calendar, step 1). It saves when chosen. The smoke test needs this: its "callback: open times listed" check expects free times from the calendar (scripts/smoke-prod.mjs, check 5) and warns when none are offered. Enquiry setup, How visitors book then shows Use How appointment requests are handled.
3. [ ] Optional, once runbook section 16 part A is done: connect a Detent test Outlook calendar to prove the Microsoft connection end to end before the customer does.

## 6. Day-one features stay off

1. [ ] Proactive messages: no messages.
2. [ ] Detent Actions: no actions.
3. [ ] Live conversations, Live handover settings: off.
4. [ ] Shop and payments: not offered (the environment does not allow it).

## 7. Switch on and test

1. [ ] Command Centre, Customers: Finish onboarding with Finish and activate, then make sure the Detent switch for Detent test is on.
2. [ ] Try assistant: ask "What are your opening hours?" The answer mentions 9am to 5pm.
3. [ ] Try assistant, voice: start a voice conversation with a headset, ask the price of the premium package (it must say £250.00 including VAT), then say you would like to book a consultation. The form appears.
4. [ ] Ask something not in the knowledge, for example "Do you sell shoes?". The assistant says it will check with the team and does not invent an answer.
5. [ ] Run the smoke test (runbook section 11) with `SMOKE_EXPECT=9`. It ends with PASS.
6. [ ] Leads: close the "Smoke Test" request and any test requests you made.
