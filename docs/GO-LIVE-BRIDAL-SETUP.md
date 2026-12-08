# Bridal customer setup checklist for Tony (Wednesday 09/12/2026)

The first customer is a bridal retailer. On Wednesday Tony sets up their workspace in production from their own material. The assistant stays off the customer's live website until every check in section 4 passes. The customer starts testing on Thursday 10/12.

Day-one scope: typed chat and Live voice chat (ChatGPT Live), bookings and callbacks. Shop and payments, Detent Actions, proactive messages and live handover to a person stay off for this customer.

## 1. What to collect from the customer (ask for it before Wednesday)

| Item | Ask for | Format that works best |
|---|---|---|
| Opening hours | Normal weekly hours, late nights, closed days, bank holidays and any closures in December and January | A short list or table |
| Appointment types and lengths | Each type (for example first bridal appointment, bridesmaids, alterations fitting, collection), how long it lasts, whether it is free or has a fee, how many guests may come, what to bring | One row per type in a spreadsheet |
| Services and prices | Dress price ranges, designers, sizes stocked, alterations, accessories, deposits. Whether each price includes VAT and whether it is a starting price | A spreadsheet: one product or service per row with its price and conditions on the same row |
| FAQs | The questions their staff answer every day, with the answers they give | A document or spreadsheet: question and answer |
| Policies | Deposits, payments, cancellations and rescheduling, returns, ordering lead times, alterations, privacy | A document |
| Best-seller transcripts | Two to ten real conversations from their best salesperson (chats, emails or a written-up phone call), with names, emails and phone numbers removed | A spreadsheet (one conversation per row, with a column for the type of enquiry) or Word/text files |
| Brand | Logo (PNG, JPEG, SVG or WebP, up to 1 MB), brand colour, the assistant's name, the tone they want (for example warm, calm, never pushy) | Files and a few lines of text |
| Website | The exact addresses of the pages that will show the assistant (test page first, then the live site), and who can add code to the site. Every page must be https: on a plain http page voice cannot start (the browser blocks the microphone) and visitors see "Voice needs a secure (https) page. You can keep typing here." | Addresses, each starting https:// |
| Diary | Who owns the Outlook diary that takes appointments, their Microsoft 365 email, and their Microsoft 365 administrator's contact (for admin consent) | Names and emails |
| People | Who in the business should have a sign-in, and who should receive callback and booking emails | Names and emails |

## 2. Where each item goes in the portal

Sign in as Detent staff, Command Centre, Customers, New customer (or open the customer if it already exists). Then:

| Item | Where | Notes |
|---|---|---|
| Business details, customer admin, allowed websites | New customer wizard: Business and Portal access | Allowed websites: the customer's test page first. Add the live site only when they are ready. Business sector: Bridal and wedding wear. Choosing it applies the bridal preset: the sector script (unless the customer already has one), starter assistant guidance and the bridal questions in the draft enquiry setup, which are published when you finish the wizard. It also adds and publishes the form questions Wedding date (if you know it) and Who is coming with you?, and the starter appointment types (including Alterations fitting). A question or type the customer already has is never replaced. |
| Opening hours (as facts) | Knowledge, Add knowledge, Text | Title "Opening hours". Include closed days and bank holidays. Approve. |
| Opening hours (for bookings) | Calendar, Working hours, Edit hours | Set every window, use two windows for a lunch break. Then Publish callback changes. |
| Appointment types and lengths | Knowledge (as facts) and Calendar, Appointment types (optional) | Knowledge: one source "Appointments" with each type, length, fee and what to bring. Calendar: the bridal preset already added the starter types (Bridal try-on appointment 90, Second or final fitting 60, Bridesmaid appointment 60, Accessories appointment 30, Alterations consultation 30, Alterations fitting 45), so do not add them by hand. Set each Length (minutes) to the customer's own, remove types they do not offer, and use Add appointment type only for a type of their own that is missing; visitors choose the type before they see times and the booking uses that length. Callbacks never ask the type. With types added, the length field becomes Callback length (minutes), for callbacks only. Then Publish callback changes. Do not add a separate appointment-type form question: with two or more types the form asks Appointment type itself. |
| Services and prices | Knowledge, Add knowledge, Upload file (the spreadsheet) | One product per row with its price and conditions on the same row. Check the extracted text, then approve. Every price the assistant says must come from approved knowledge. |
| FAQs | Knowledge (Text or Upload file), then Instant replies | After approval, Instant replies prepares answers to common questions. Review each, choose Mark as reviewed, or Edit to use the customer's exact wording. |
| Policies | Knowledge, Add knowledge, Upload file or Text | One source per policy, with clear titles. |
| Best-seller transcripts | Conversation Web, Transcripts (Upload conversations) | Engage removes personal details and turns each type of conversation into a step-by-step journey, shown as Not published. Review each journey, then Publish. Transcripts teach tone and order of questions only; they never become facts. Conversation Web, Set up from your knowledge and conversations does the same in four steps. In the Flow tab each step has a type: Ask a question, Give information, Decision, Offer an appointment, Arrange a callback, Send booking link, Take their details, Instant reply or End conversation. |
| Journeys from spreadsheets | Conversation Web, Transcripts | A spreadsheet with a Type, Category or Scenario group column gives one journey per type. |
| "Your best seller" | Your best seller | Upload the same best-seller conversations (text, Word or a spreadsheet; audio recordings are not supported yet) with the seller's name. Review the traits (edit or remove any), compare the Before and After samples, then Publish. It learns style only, the files are deleted once they have been read, and facts still come only from approved knowledge. |
| Assistant name, welcome message, colour, logo | Assistant, Identity and appearance | Upload logo, then Save assistant. Copy the installation code again afterwards. |
| Sector and tone | Assistant, Language and sector | Business sector Bridal and wedding wear. Style and boundaries: the tone in the customer's words, for example "Warm, calm and reassuring. Never pushy. Congratulate brides on their engagement." Save. |
| Sector policy | Staff, AI & voice, Sector policy | Retail (UK). |
| Voice | Staff, AI & voice (voice on) and Voice & region (voice, timezone Europe/London) | Leave Continuous voice, One voice and Small talk unticked. |
| How appointment requests are handled | Calendar, How appointment requests are handled (the same setting shows in Enquiry setup, How visitors book) | "Book into our Outlook diary" once Outlook is connected and tested (runbook section 16); until then "Enquiry form only", where visitors leave their details in the enquiry form and the team confirms a time. |
| Outlook diary | Calendar, Microsoft 365 / Outlook, Connect | Done by the diary owner, signed in with their Microsoft 365 email. Follow runbook section 16, part B exactly, including the test booking and cancellation. |
| Who gets emails, sign-ins | Team access (staff) and Enquiry setup, Team routing | Invite the customer's people with their own email addresses. |
| Handover email addresses | Connections, Handover email addresses | The addresses that get the handover email for every callback, appointment request and request to talk to a person. Add at least one. An address receives handovers only once someone clicks the link in its confirmation email, so confirm it before go-live; Leads warns while no address is confirmed. |
| Add to website | Add to website | Copy the installation code. Send it only to the customer's website person. It contains the public embed key, never a password or provider key. |

Keep these off for this customer: Proactive messages (no messages), Detent Actions (no actions), Live conversations, Live handover settings (off), Shop and payments (not offered).

## 3. Keep the assistant off the live website while setting up

- [ ] Allowed websites list only the customer's test page.
- [ ] If the code is already on their live site, switch the customer's assistant off with the Detent switch (runbook section 12) until section 4 passes.

## 4. Checks before the customer tests on Thursday

Run these in Try assistant, then on the customer's test page in a real browser, on a computer and on a phone.

Content
- [ ] Opening hours: asked two different ways, the answer is right, including Sunday and a bank holiday.
- [ ] Each appointment type: length and fee are right.
- [ ] Three prices: each is exactly as in their spreadsheet, with VAT and "from" wording kept.
- [ ] Two policies (deposit, cancellation): right and not softened.
- [ ] Something they do not offer (for example "Do you hire suits?"): the assistant says it will check with the team and does not invent an answer.
- [ ] Tone sounds like their best salesperson, not like a call centre.

Bookings and callbacks
- [ ] "I'd like to book an appointment": the assistant asks its questions, then shows the form or the times. In typed chat it never asks for name, email or phone in the chat.
- [ ] A test booking with Tony's details is saved; it appears in Leads (and in Outlook if connected); the customer's chosen people get the email. Cancel it afterwards and check it disappears from Outlook.
- [ ] "Can I talk to a person?": the callback route is offered (live handover is off).

Voice
- [ ] The test page address starts https:// (and the live page's too, once it is known). If voice shows "Voice needs a secure (https) page. You can keep typing here.", the page is http: the shop's web person must switch it to https before Thursday.
- [ ] A voice conversation on a phone and on a computer with a headset: greeting, an opening hours question, a price question, and asking to book. The assistant collects name, email and phone by voice and they appear in the form.
- [ ] Interrupting the assistant stops it speaking.

Safety and switches
- [ ] Typing a card number: refused and removed from the stored message.
- [ ] Detent switch off on the customer: the launcher disappears from the test page within a minute. Switch back on.
- [ ] Show the customer their own Assistant on website switch (Dashboard), and tell them they can switch it off at any time.

Housekeeping
- [ ] Close every test lead in Leads.
- [ ] The smoke test against Detent test passes on Wednesday evening (runbook section 11).
- [ ] Tell the customer what to test on Thursday, who to call, and that the assistant may be switched off by Detent at any time if something looks wrong.
