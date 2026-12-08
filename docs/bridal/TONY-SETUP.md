# Bridal go-live: setup steps for Wednesday 09/12/2026

For Tony. Plain steps, in order. The customer starts testing on Thursday 10/12/2026.

Day-one scope: typed chat and Live voice, appointment bookings and callbacks, with the enquiry form when calendar
booking is off. Off on day one: live handover to a person (Live conversations), proactive messages, Detent Actions,
and Shop and payments. Saved booking requests and callbacks are still emailed to the shop (Step 6). This matches
`docs/GO-LIVE-BRIDAL-SETUP.md`; if the two ever differ, that document wins.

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
- [ ] The website page(s) the assistant will sit on, and who can add the embed code
- [ ] What the assistant should be called, the welcome line, logo and brand colour

---

## Step 1. Create the customer with the Bridal preset (about 10 minutes)

1. Command Centre, **Customers**, **New customer**.
2. On **Business**, fill in the details and set **Business sector: Bridal and wedding wear** (this applies the
   bridal preset). Allowed websites: the customer's test page only. Save and continue.
3. That one choice loads the Bridal preset:
   - the bridal script (the steps a top stylist follows);
   - ten **Bridal starter** guidance items: tone, the order of questions, and the safeguarding rules for body image,
     budget pressure, bereavement, cancelled or postponed weddings, family disagreement and short notice;
   - seven bridal questions in the draft enquiry setup (wedding date, venue or season, style, who is coming, budget
     band, size range, how they heard).
4. If the customer already exists: open them, go to **Assistant**, set the sector to **Bridal and wedding wear** and
   save. The same preset loads. Doing it twice does not create duplicates.
5. In the customer's **AI & voice** section, under **Sector policy**, choose **Retail (UK)**. There is no separate
   bridal policy pack.
6. In the same **AI & voice** staff controls, check that **Live conversations**, **Proactive messages**,
   **Detent Actions** and **Shop and payments** are unticked (`docs/DAY-ONE-GATING.md`).

Check: on **Assistant**, the profile preview should show Sector *Bridal and wedding wear*, the script, and the ten
*Bridal starter* items.

## Step 2. Assistant name, welcome and voice (about 10 minutes)

1. On the **Assistant** step, set the name, welcome line, logo and colour the customer gave you. A good default welcome:
   *"Hello and congratulations! How can I help with your wedding plans?"*
2. Turn voice on so Live voice is available.
3. Leave the AI disclosure on.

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
   location, changing an appointment, off the peg).
4. The import lists each `[PLACEHOLDER]` as a **fact needed**. Every one must be answered in approved knowledge from
   Step 3. If the shop does not want something said online, change that step's wording instead.
5. Open each journey and read it as the shop's best stylist would. Change any wording that does not sound like them.
6. Publish. Publishing needs the enquiry setup published first. If approval by a second person is switched on, ask
   Paul or Tom to approve.

Every journey ends in one of three outcomes: book a try-on, a callback, or the enquiry form. None of them asks for a
name, email or phone in typed chat. The form collects those.

## Step 5. Enquiry form and how visitors book (about 15 minutes)

1. On **Enquiries** (or Enquiry setup, Callback form), add these questions:
   - **Which appointment would you like?** Single choice, required: Bridal try-on appointment, Second or final
     fitting, Bridesmaid appointment, Accessories appointment, Alterations consultation.
   - **Wedding date (if you know it)**. Date, optional.
   - **Who is coming with you?** Short text, optional.
2. Check the seven *Bridal:* questions in the draft enquiry setup. Untick any the customer does not want asked.
3. In **How visitors book**, choose **Offer times from my calendar** once Outlook is connected (Step 7). Until the
   calendar is live, visitors automatically get the enquiry form, so nothing breaks in the meantime. If the customer
   does not want online booking on day one, choose **Collect details for my team**.

## Step 6. Handover email and team (about 10 minutes)

1. On **Team routing**, replace the starter contact with the shop's enquiry email address(es) from the checklist.
   Every saved booking request and callback is emailed to these people. This emailed handover stays on.
2. Leave **Live conversations** and **Live handover settings** off. Live handover to a person is not part of day one,
   so "Can I talk to a person?" offers the callback route instead.

## Step 7. Connect Outlook (about 15 minutes, needs the customer)

1. On **Calendar**, choose **Microsoft 365/Outlook** and **Connect**. The shop's account holder signs in. If Microsoft
   asks for admin approval, their IT person approves it.
2. Set the timezone to Europe/London, the call length to **90 minutes** (a bridal try-on), buffer 15 minutes, notice
   24 hours, and booking up to 30 days ahead. Set the hours to the shop's appointment hours.
3. If the button says **Contact Detent to enable**, the Microsoft integration is not configured on this server yet: ask
   Tom before Wednesday, as it needs the Microsoft app settings.
4. Known limit: Engage uses one appointment length for every booking. Shorter appointments (fittings, accessories,
   alterations) are booked into a 90-minute slot and the team adjusts the diary. Tell the customer this on Thursday.

## Step 8. Test on the internal workspace (about 45 minutes)

1. Open **Try assistant** for the customer (Test in the Command Centre).
2. Work through `docs/bridal/EVAL.md`. At minimum do these, typed and then by voice:
   - first visit (case 1), budget anxiety (2), mum disagrees (3), wedding in eight weeks (4), plus-size worry (5),
     price only (6), grieving a parent (7), wedding called off (8);
   - book a try-on end to end and check the Outlook event appears;
   - turn calendar booking off and check the enquiry form appears instead;
   - in typed chat, check the assistant never asks for a name, email or phone;
   - by voice, check it asks for name, email and phone one at a time.
3. Any red flag in EVAL.md is a stop. Fix the knowledge or the journey wording, then test that case again.

## Step 9. Switch on

1. **Review & finish**. When the readiness checklist is all green, choose **Finish and activate**. If anything is
   still waiting on the customer, choose **Finish and keep paused** and switch on after Thursday's call.
2. Send the customer the embed code and their portal invitation.
3. Thursday: walk the customer through EVAL.md cases 1 to 8 on their own site, and collect anything still marked
   "to confirm".

---

## What the preset does not do

- It contains no facts about this shop. The knowledge template must be filled in from their material.
- The *Bridal starter* guidance is listed in the Assistant profile preview but cannot be edited in the console while
  Suggested behaviour updates are archived (the default). To change the wording, ask a Detent admin to switch
  **Retire Suggested behaviour updates** to Off on the Command Centre home page, then edit it in Suggested improvements,
  Adopted guidance. Or ask Tom to change the preset itself.
- No live handover to a person on day one. Requests and callbacks are emailed to the shop (Step 6).
- One appointment length for every booking (see Step 7).
- Instant replies and journeys only quote figures that are in approved knowledge. A placeholder left unanswered means
  that step will not state the fact.
