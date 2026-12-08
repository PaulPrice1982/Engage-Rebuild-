# Bridal go-live: setup steps for Wednesday 09/12/2026

For Tony. Plain steps, in order. The customer starts testing on Thursday 10/12/2026.

Day-one scope: typed chat and Live voice, appointment bookings and callbacks, with the enquiry form when calendar
booking is off. Off on day one: live handover to a person (Live conversations), proactive messages, Detent Actions,
and Shop and payments. Saved booking requests and callbacks are emailed to the shop's confirmed handover address
(Step 6). This matches `docs/GO-LIVE-BRIDAL-SETUP.md`; if the two ever differ, that document wins. Labels in **bold**
are the console's own wording.

Server note (not Tony's job): the bridal customer is a new workspace on the production server installed with the
fresh-install path (`docs/GO-LIVE.md` sections 4 to 7, `deploy/Install-Application-Backends.ps1`).
`deploy/Update-Application-Backends.ps1` is only for later releases: it refuses, changing nothing, a server with a
different dependency lockfile, no worker service or the old `DetentEngage` service name, which is any install older
than this release line.

The bar we are setting, from Paul: *take the customer's best seller and make that seller into a chatbot.* The preset
gives you a strong starting point. It only becomes *their* best seller once their own facts and wording are in.

Everything in `docs/bridal/` is a starting point. It contains no facts about this shop. Anything in
`[SQUARE BRACKETS]` must be replaced with the customer's real answer before switch-on.

---

## Before Wednesday: ask the customer for these

Send this list on Tuesday if you can. Tick each item off as it arrives.

**Their shop and offer**

- [ ] Opening hours, including bank holidays and any closures over Christmas and New Year
- [ ] Whether brides must book or can walk in
- [ ] Appointment types they offer, and for each: length, fee (and whether it is refundable or taken off the dress), how
      many guests. Our defaults are try-on 90 minutes, fitting 60, bridesmaids 60, accessories 30, alterations 30.
- [ ] Designers they stock, and the styles they are known for
- [ ] Sample sizes in the shop, and the sizes dresses can be ordered in
- [ ] Price bands for wedding dresses, bridesmaids and accessories, **and whether they are happy for prices to be shared
      online**
- [ ] Ordering lead times, how far ahead they recommend ordering, rush orders, off-the-peg and sample sale options
- [ ] Deposit and balance policy
- [ ] Alterations: what they do, how it is priced, fitting schedule, and whether they alter dresses bought elsewhere
- [ ] Cancellation and change policy for appointments and orders
- [ ] Parking, public transport, step-free access and fitting room access
- [ ] Address and the public contact route they want brides to use

**Their best seller** (this is what makes the assistant sound like them)

- [ ] 20 minutes on the phone with their best stylist, or 3 to 5 real (anonymised) chat, email or Instagram
      conversations where the shop handled a bride well. We use these to tune the journeys and the wording.
- [ ] Any phrases they always use, and anything they never say
- [ ] What makes a bride choose them over the shop down the road, in their words

**Accounts and people**

- [ ] The Microsoft 365 account whose Outlook calendar holds appointments, and someone who can sign in to it on
      Wednesday (their IT person if Microsoft asks for admin approval)
- [ ] The email address (or addresses) for new enquiries and handovers
- [ ] Who should have portal access, and their email addresses
- [ ] The website page(s) the assistant will sit on, and who can add the embed code. Every one of those pages, the
      test page included, must open with an address that starts `https://` (a padlock in the browser). On a plain
      `http://` page typed chat and the enquiry form still work, but voice cannot start: the browser blocks the
      microphone, and visitors see *"Voice needs a secure (https) page. You can keep typing here."* If a page is
      `http://`, the shop's web person must switch it to `https://` before Thursday.
- [ ] What the assistant should be called, the welcome line, logo and brand colour

---

## Step 1. Create the customer with the Bridal preset (about 10 minutes)

1. Command Centre, **Customers**, **New customer**.
2. On **Business**, fill in the details and set **Business sector: Bridal and wedding wear** (this applies the
   bridal preset). Allowed websites: the customer's test page only, entered with its `https://` address (see the
   checklist: voice needs https). Save and continue.
3. That one choice loads the Bridal preset:
   - the bridal script (the steps a top stylist follows);
   - ten **Bridal starter** guidance items: tone, the order of questions, and the safeguarding rules for body image,
     budget pressure, bereavement, cancelled or postponed weddings, family disagreement and short notice;
   - seven bridal questions in the draft enquiry setup (wedding date, venue or season, style, who is coming, budget
     band, size range, how they heard);
   - two optional questions on the callback and enquiry form, **Wedding date (if you know it)** and **Who is coming
     with you?**, already published, so the team's handover brief shows them from the first request;
   - six starter appointment types, already published: Bridal try-on appointment 90 minutes, Second or final fitting
     60, Bridesmaid appointment 60, Accessories appointment 30, Alterations consultation 30 and Alterations fitting
     45. Step 7 sets the customer's own lengths. A question or type the customer already has is never replaced.
4. If the customer already exists: open them, go to **Assistant**, set the sector to **Bridal and wedding wear** and
   save. The same preset loads. Doing it twice does not create duplicates.
5. In the customer's **AI & voice** section, under **Sector policy**, choose **Retail (UK)**. There is no separate
   bridal policy pack.
6. In the same **AI & voice** staff controls, check that **Live conversations**, **Proactive messages**,
   **Detent Actions** and **Shop and payments** are unticked (`docs/DAY-ONE-GATING.md`).
7. Finish the wizard now, with the assistant kept off. Go through **Portal access**, **Assistant**, **Knowledge**,
   **Enquiries**, **Team routing** and **Calendar** with what you have (on **Calendar** choose **Internal calendar**;
   Outlook is connected in Step 7), then on **Review & finish** choose **Finish and keep paused**. Finishing is what
   publishes the enquiry setup (with the seven bridal questions) and the callback form; the journeys in Step 4 cannot
   be published before it ("Publish your enquiry setup first."). The assistant stays paused until Step 9. Steps 2 to 7
   then complete everything in the console.

Check: on **Assistant**, the profile preview should show Sector *Bridal and wedding wear*, the script, and the ten
*Bridal starter* items.

## Step 2. Assistant name, welcome and voice (about 10 minutes)

1. On **Assistant**, **Identity and appearance**, set the name, welcome line, logo and colour the customer gave you,
   then **Save assistant**. A good default welcome: *"Hello and congratulations! How can I help with your wedding
   plans?"*
2. On **Assistant**, **Language and sector**, put the tone in the customer's words under **Style and boundaries**, for
   example *"Warm, calm and reassuring. Never pushy. Congratulate brides on their engagement."* Save.
3. In the customer's **AI & voice** staff controls, tick **Enable voice conversations**. In **Voice & region**, set the
   timezone to Europe/London. Leave Continuous voice, One voice and Small talk unticked.
4. Leave the AI disclosure on.

## Step 3. Fill in and approve the knowledge (the longest step, 1 to 2 hours)

1. Open `docs/bridal/KNOWLEDGE-TEMPLATE.md`. Save a copy for this customer outside the repository.
2. Replace every `[CUSTOMER TO CONFIRM]` with their answer. Delete what does not apply. Do not guess: if you do not
   have an answer, delete the line and add it to the "still to confirm" list for Thursday.
3. Upload it on **Knowledge**, then **Approve for agent**.
4. Also import their website pages (Knowledge, Add knowledge, Website) and approve the ones that are accurate.
5. Run **Review knowledge** in Try assistant and read it through once. If something is wrong there, the assistant will
   say it.

## Step 4. Import the journeys and instant replies (about 20 minutes)

1. Open **Conversation Web**, then the **Transcripts** tab.
2. Upload `docs/bridal/bridal-journeys.txt`. It builds eight journeys: first visit and finding the one,
   budget-conscious bride, short-notice wedding, bridesmaids, alterations, inclusive sizing, just browsing, and price
   questions. They arrive as **Not published**.
3. Upload `docs/bridal/bridal-instant-replies.xlsx` the same way. It adds sixteen common questions (hours, booking,
   fees, guests, prices, designers, sizes, lead times, deposit, alterations, bridesmaids, accessories, parking,
   location, changing an appointment, off the peg) as routes to review. Their suggested wording is example wording
   only: it never becomes an approved fact or an instant reply by itself.
4. The import lists each `[PLACEHOLDER]` as a **fact needed**. Every one must be answered in approved knowledge from
   Step 3. If the shop does not want something said online, change that step's wording instead.
5. Open each journey and read it as the shop's best stylist would. Change any wording that does not sound like them.
6. Publish. Publishing needs the enquiry setup published first, which finishing the wizard did (Step 1.7). If
   approval by a second person is switched on, ask Paul or Tom to approve.

7. Open **Instant replies**. After the Step 3 knowledge is approved, Engage prepares replies to common questions.
   Review each one: **Mark as reviewed** if it is right, or **Edit** to use the shop's exact wording. (**Import
   replies** takes a CSV file only; it is optional.)
8. Open **Your best seller**. Upload the same best-seller conversations with the seller's name, review the traits
   (**Use this trait**, edit or remove), use **Show Before and After** to compare, then **Publish to my website**. It
   learns style only; facts still come only from approved knowledge.

Every journey ends in one of three outcomes: book a try-on, a callback, or the enquiry form. None of them asks for a
name, email or phone in typed chat. The form collects those.

## Step 5. Enquiry form (about 15 minutes)

1. On **Calendar**, **Callback form** (the same form shows in **Enquiry setup**), check the two questions the preset
   added and published (Step 1.3) are there:
   - **Wedding date (if you know it)**. Date, optional.
   - **Who is coming with you?** Short text, optional.
   Do not add them again, and do not add your own "Which appointment would you like?" question. The form asks
   **Appointment type** first by itself on appointments only, never on a callback, so a callback about alterations is
   never labelled as a bridal appointment.
   If you change a question, save it. Then choose **Publish callback changes**. Visitors (and the Step 6 test) get
   the published form only; until you publish, the form stays as it was.
2. The seven *Bridal:* questions were published with the enquiry setup when the wizard finished (Step 1.7). This
   release has no console page to edit them afterwards: if the customer wants one left out, ask Tom.
3. Whether visitors pick a time is one setting, **How appointment requests are handled**, on **Calendar**. In
   **Enquiry setup**, **How visitors book**, leave **Use How appointment requests are handled** selected (it follows
   the Calendar setting). Leave it on **Enquiry form only** for now: no times are offered, visitors fill in the
   enquiry form and the team arranges the time. Step 7.6 switches it to **Book into our Outlook diary** once Outlook
   is connected.
   The enquiry form asks **What would you like?**: **An appointment** or **A callback**, starting on what the visitor
   asked for in the chat. A callback needs a phone number and its appointment type is optional, so a call about
   alterations reads **New callback request** in the handover email and **Callback** in Leads.

## Step 6. Handover email addresses (about 10 minutes, needs someone at the shop)

Without this step the shop gets no handover emails. Engage emails a handover (the visitor's details, the brief and the
whole conversation) for every callback, appointment request, enquiry and request to talk to a person, but only to a
**confirmed** handover address. With none confirmed, each handover is kept in **Leads** and the customer owner gets only
a short notice, not the details.

When a visitor sends a request with an email address already used for an earlier request in the last 30 days, the
handover lists those requests as **Earlier requests with this email (unverified match)**: the date, type and
reference, each linking to Leads. It never includes the earlier conversation, because the email address is not
checked.

1. In the customer's **Settings**, **Connections**, **Handover email addresses**, enter the shop's enquiry address(es)
   from the checklist (up to 5, separated by commas) and choose **Add and send confirmation**.
2. Someone at the shop opens each confirmation email and clicks the link. The page says the address *"will now receive
   conversation handovers"*. Back in **Handover email addresses** the address shows **Confirmed**, not **Pending
   confirmation** (if the link has expired, choose **Resend confirmation**).
3. Check **Leads**: the warning **No confirmed handover address.** must be gone.
4. Send a test: in **Try assistant**, ask for a callback and complete the form with Tony's name and email. Within a few
   minutes the shop's confirmed address receives the handover email for it, and Leads shows the request. If no email
   arrives, stop and check SMTP with engineering before Thursday. Close the test lead afterwards.
5. **Team routing** (in **Enquiry setup**) only assigns enquiries in rotation to locations, departments and team
   members. It does not decide who is emailed. A one-shop customer can leave it as it is.
6. Leave **Live conversations** and **Live handover settings** off. Live handover to a person is not part of day one,
   so "Can I talk to a person?" offers the callback route instead.

## Step 7. Calendar, appointment types and Outlook (about 20 minutes, needs the customer)

1. On **Calendar**, under **Provider**, choose **Microsoft 365 / Outlook** and **Connect**. The diary owner signs in
   with the same email as their Engage sign-in. If Microsoft asks for admin approval, their Microsoft 365 administrator
   approves it (`docs/GO-LIVE.md` section 16, part B). If the button says **Contact Detent to enable**, the Microsoft
   app is not configured on this server yet: ask Tom before Wednesday.
2. **Working hours**, **Edit hours**: set the shop's appointment hours, with two windows for a lunch break.
3. **Timezone**: Europe/London. **Buffer minutes**: 15. **Minimum notice (hours)**: 24. **Offer next (days)**: 30.
4. **Appointment types (optional)**: the preset already added these, so do not add them by hand. Change each
   **Length (minutes)** to the customer's own, remove any type they do not offer, and choose **Add appointment type**
   only for a type of their own that is not listed. Our defaults are:
   - Bridal try-on appointment: 90
   - Second or final fitting: 60
   - Bridesmaid appointment: 60
   - Accessories appointment: 30
   - Alterations consultation: 30
   - Alterations fitting: 45
   Each type can be 5 to 240 minutes, up to 10 types. Visitors choose the type before they see times, only times
   long enough for that type are offered, and the booking and the Outlook event use that length. With types added,
   the length field above becomes **Callback length (minutes)** and applies to callbacks only: set it to how long a
   callback takes (for example 15).
5. **Publish callback changes**. Nothing reaches visitors until it is published.
6. Under **How appointment requests are handled**, choose **Book into our Outlook diary** and check the message
   *"Saved. Engage read your diary successfully, so visitors can now choose a free time."* Times are only offered
   with this setting, so it comes before the test. The assistant is still paused and only on the test page, so no
   real visitor sees it.
7. Test booking and cancellation exactly as in `docs/GO-LIVE.md` section 16, part B: book a try-on with Tony's
   details, check the 90-minute event appears in Outlook, cancel it in Leads and check it disappears. If either fails,
   set **How appointment requests are handled** back to **Enquiry form only** and tell engineering.

## Step 8. Test on the internal workspace (about 45 minutes)

1. Open **Try assistant** for the customer (Test in the Command Centre).
2. Work through `docs/bridal/EVAL.md`. At minimum do these, typed and then by voice:
   - first visit (case 1), budget anxiety (2), mum disagrees (3), wedding in eight weeks (4), plus-size worry (5),
     price only (6), grieving a parent (7), wedding called off (8);
   - book a try-on end to end and check the Outlook event appears, 90 minutes long, and that the form asked
     **Appointment type** once;
   - book a fitting and check its event is the fitting's length, not 90 minutes;
   - set **How appointment requests are handled** to **Enquiry form only** and check the enquiry form appears with no
     times offered; choose **A callback**, send it, and check the handover email says **New callback request**; then
     set it back;
   - check the shop's confirmed handover address received the handover email for each test (Step 6);
   - in typed chat, check the assistant never asks for a name, email or phone;
   - by voice, check it asks for name, email and phone one at a time;
   - check the customer's test page address starts `https://`. If it does not, ask the shop's web person to switch
     it now: the real-browser voice check in Step 9.3 needs it.
3. Any red flag in EVAL.md is a stop. Fix the knowledge or the journey wording, then test that case again.

## Step 9. Switch on

1. The wizard was finished paused in Step 1.7, so switch the assistant on with the Detent switch: Command Centre,
   **Customers**, the switch button on the customer's row (or open the customer, **Staff controls**), as in
   `docs/GO-LIVE.md` section 12. If anything is still waiting on the customer, leave it off and switch on after
   Thursday's call. Allowed websites still list only the test page.
2. Send the customer the embed code and their portal invitation. Remind their web person that every page carrying
   the assistant must be `https://`, or voice will not start there.
3. Before Thursday, once the code is on the test page and the assistant is switched on (allowed websites still list
   only the test page): open the test page at its `https://` address in a real browser, on a computer and on a
   phone, and check that **Start voice** starts a voice conversation. If the widget shows *"Voice needs a secure
   (https) page. You can keep typing here."*, the page is not https: stop and ask the shop's web person to fix it
   before Thursday. If the assistant was left off in 9.1, do this check as soon as it is switched on.
4. Thursday: walk the customer through EVAL.md cases 1 to 8 on their own site, and collect anything still marked
   "to confirm".

---

## What the preset does not do

- It contains no facts about this shop. The knowledge template must be filled in from their material.
- The *Bridal starter* guidance is listed in the Assistant profile preview but cannot be edited in the console while
  Suggested behaviour updates are archived (the default). To change the wording, ask a Detent admin to switch
  **Retire Suggested behaviour updates** to Off on the Command Centre home page, then edit it in Suggested improvements,
  Adopted guidance. Or ask Tom to change the preset itself.
- It adds the starter appointment types and the two form questions, but not the customer's own lengths: set those in
  Calendar (Step 7).
- No live handover to a person on day one. Requests and callbacks are emailed to the shop's confirmed handover address
  (Step 6).
- Instant replies and journeys only quote figures that are in approved knowledge. A placeholder left unanswered means
  that step will not state the fact.
