# Detent Engage: specification v3.2

Usage, charges, margin, kill switches and console fixes

| | |
|---|---|
| Version | 3.2 draft 1, 07/12/2026 |
| Owner | Paul Price (product owner) |
| Build reviewer | Tom Haslett (CTO) |
| Baseline | Engage-Rebuild 2026.12.07v0.6, branch `claude/elegant-brown-cys2p4` |
| Status | Draft for sign-off. Nothing here is built unless marked "Done in v0.6". |

## 0. Summary

Ten changes, in five groups:

| # | Change | Who sees it | Size |
|---|---|---|---|
| A1 | Dashboard shows voice and text conversations, minutes, replies and overages instead of tokens | Customer, staff | M |
| A2 | Usage forecast for the month from yesterday, the last 7, 14 and 21 days | Customer, staff | S |
| A3 | Charges in money (GBP, EUR or USD), no token consumption shown to customers | Customer | M |
| B1 | Staff see each customer's price, provider cost and margin: total, per minute, per reply | Staff | L |
| C1 | Kill switch for the customer and for Detent that removes the assistant from the website | Customer, staff | M |
| D1 | Spaces cannot be typed in a step's "What visitors say" box | Customer, staff | XS (Done in v0.6) |
| D2 | A spreadsheet of conversations builds step-by-step Conversation Web journeys | Customer, staff | L |
| D3 | The assistant asks for name and phone in chat when the on-screen form already collects them | Visitor | M |
| D4 | Guardrails page shows "Page Not Found" in the Command Centre | Staff | XS (Done in v0.6) |
| E1 | Calendar laid out like Outlook: hours grid, closed hours, bookings in place | Customer, staff | M |
| E2 | Upload a logo file as well as giving a web address | Customer, staff | S |

Sizes: XS under half a day, S one day, M two to three days, L four days or more.

## 1. Decisions the product owner must make before build

The build cannot invent prices. These need an answer; my recommendation is given for each.

| # | Decision | Recommendation |
|---|---|---|
| P1 | What a "reply" is for billing | One assistant message to a visitor in a text conversation, excluding clarifications and errors. Instant replies count. Replies inside a voice call are not counted as replies; the call is billed in minutes. |
| P2 | What a voice "minute" is | Connected call time per voice conversation, rounded up to the next whole minute per call. This matches how customers think about calls and is simple to explain. |
| P3 | Plan contents per customer | Each customer has a plan: included minutes and included replies per calendar month, a monthly fee, an overage price per minute and per reply, and a currency (GBP, EUR or USD). Staff set these per customer. Figures come from the current price list, which is not in the code and must be supplied. |
| P4 | Which month counts | Calendar month in the customer's time zone (Europe/London by default), not a rolling 30 days. |
| P5 | Source of provider cost | Two sources, both shown: (a) estimated cost per customer from recorded usage and a maintained rate table; (b) actual OpenAI spend for the whole platform from the OpenAI Costs API, used to check the estimate. See B1. |
| P6 | Exchange rates | Customer charges are in the customer's own currency, set on the plan, so no conversion is needed for them. Provider cost (USD) is converted to the customer's currency at the daily ECB reference rate already used, and the rate date is shown. |

## 2. Current state (verified in the code, 07/12/2026)

- **Dashboard tiles:** Conversations, Visitor messages, Leads, Confirmed bookings, Measured tokens, Engagement. "Dashboard details" has Token usage and estimated cost, Consumption (tokens, model calls, voice sessions, voice minutes) and Allowance & upgrades. Costs are estimated provider cost in GBP, not what the customer pays.
- **No voice or text split of conversations.** Only tokens and cost are split by channel. Reply counts are calculated but never shown.
- **Voice minutes are undercounted.** One live voice path (`live_voice_session`) records call length without a channel, so its minutes fall into "Unclassified usage" and are not counted as voice.
- **No plans, prices, overages, invoices or margin anywhere.** The only commercial settings are a monthly token allowance, credit tokens, alert emails at 80, 95 and 100% of tokens, and upgrade or credit request links.
- **Provider rates are hard-coded in USD** in `server/shared/usage-cost.ts` and do not cover every voice model in use. Nothing is fetched from OpenAI.
- **Model usage records have no conversation or message id**, so cost cannot be traced to a conversation today.
- **Staff Overview** shows platform totals and a Top customers table by tokens, conversations and leads, with no cost, price or margin.
- **Pausing exists for staff only.** Pause assistant makes the widget configuration refuse with "This assistant is paused", but the launcher still appears on the website and opens an error. Customers have no off switch.
- **Spreadsheet import** makes one single-step journey per intent. Turn order is ignored and no steps are linked.
- **Booking form:** when the conversational form capability is on, text visitors are asked for their details one question at a time in chat, before the on-screen callback form is reached. Sector scripts also tell the assistant to ask for name and phone.
- **Calendar** is a strip of seven day cards with text lines; there is no hours grid.
- **Logo** is a web address field only (HTTPS, 500 characters). There is no image upload or public file serving.

## 3. Requirements

### A1. Dashboard: conversations, minutes, replies and overages

**Customer dashboard tiles** (replace the current six):

| Tile | Definition |
|---|---|
| Voice conversations | Conversations in the period with at least one voice turn |
| Text conversations | Conversations in the period with text turns only |
| Voice minutes | Billable minutes (P2) in the period |
| Replies | Billable replies (P1) in the period |
| Leads | Unchanged |
| Confirmed bookings | Unchanged |

- **Allowance bar** under the tiles for the current calendar month: minutes used of included, replies used of included, with the percentage.
- **Overage card:** overage minutes and overage replies this month, each with its charge in the plan currency, and the total overage charge. When there is no overage, say "No overage this month".
- Remove "Measured tokens" from the tiles and remove the "Token usage and estimated cost" and "Consumption" sections from the customer view. Staff keep a technical consumption view (see B1).
- Engagement moves into Dashboard details.
- **Acceptance:** for a test month with known seeded data (for example 12 voice calls totalling 47 minutes 10 seconds across calls, and 300 replies), the tiles, allowance bar and overage card show exactly the expected numbers and charges; tokens appear nowhere in the customer portal.

### A2. Forecast for the month

Replace "Token usage and estimates" with **"Expected usage this month"**:

- Four rows: based on yesterday, the last 7 days, the last 14 days and the last 21 days.
- For each row: average minutes per day and replies per day over that window, projected to the end of the calendar month (used so far plus average per day times days remaining), the projected overage in minutes and replies, and the projected overage charge in money.
- Windows only use complete days (yesterday back), in the customer's time zone. If the workspace has fewer days of history than the window, show "Not enough history yet" for that row.
- One sentence under the table: the forecast is an estimate from recent use and is not a bill.
- **Acceptance:** with seeded daily usage, each row matches a hand calculation to the minute and the penny; month boundaries and the BST change are covered by tests.

### A3. Charges in money

- **New customer page "Charges"** under Settings (or a section of the dashboard; recommend a page). It shows this month so far and the last 12 months:
  - plan fee;
  - included minutes and replies;
  - overage minutes and replies with their charges;
  - the total in the plan currency (GBP, EUR or USD, symbol and two decimals).
- Customers never see tokens, model names or provider cost.
- The existing allowance alerts move from tokens to minutes and replies (80, 95 and 100% of included), and add an alert when overage spend passes a customer-set amount.
- This is a statement of charges, not an invoice. Invoicing stays outside Engage unless decided otherwise.
- **Acceptance:** charges match the plan and the usage figures in A1 for every month shown; currency follows the plan; a plan change mid-month applies from the change date and the page says so.

### B1. Staff: price, cost and margin per customer

**Plan editor** (staff only, in the customer's Staff group, "Usage & data"): plan fee, included minutes, included replies, overage price per minute, overage price per reply, currency, start date. Every change is audited (who, when, old and new).

**Provider cost per customer:**

- Record a `conversation_id` (and, where available, message id) on every usage record so cost can be traced to a customer, conversation and channel. Fix the `live_voice_session` path so its minutes count as voice.
- **Estimated cost** = recorded usage times the rate table. Move the rate table out of code into a staff-editable table (provider, model, unit, rate in USD, valid from). Cover every model actually used, including the Live voice model and ElevenLabs. Any usage with no rate is shown as "Unpriced" with a count, never as zero.
- **Actual OpenAI spend:** read the OpenAI organisation Costs API daily with an admin key held in the environment (never in a log, prompt or the database in plain text). Show platform actual against platform estimated for each day and month, so staff can see how accurate the estimates are. Pulling actual cost per customer needs each customer on its own OpenAI project; recommend that from now on, as it makes per-customer actual cost exact. Until then, per-customer cost is the estimate.

**Margin view** (Command Centre, new "Margins" page, and on each customer):

| Column | Meaning |
|---|---|
| Revenue | Plan fee plus overage charges for the month |
| Provider cost | Estimated (and actual where a per-customer project exists) |
| Margin | Revenue minus cost, in money and as a percentage |
| Per voice minute | Revenue per minute, cost per minute, margin per minute |
| Per reply | Revenue per reply, cost per reply, margin per reply |

- Totals across all customers, sortable, filter by month, export to CSV.
- Customers with a negative margin are highlighted.
- Fixed costs (hosting, staff) are out of scope for this view and are stated as excluded.
- **Acceptance:** with two seeded customers on different plans and currencies, every figure matches a hand calculation; the actual-cost import is tested against a recorded OpenAI Costs API response; no key appears in logs.

### C1. Kill switch

Two independent switches. Either one turns the assistant off.

| Switch | Who | Where |
|---|---|---|
| Assistant on website: On / Off | Customer owner and customer administrators | Settings, Add to website (and a prominent button on the dashboard) |
| Detent kill: per customer | Detent staff | Staff controls on the customer, and the Customers list |
| Detent kill: whole platform | Detent super admins | Command Centre, Platform settings |

When off:

- The embed script receives "off" from the widget configuration and **does not draw the launcher at all**. Visitors see nothing; no error, no empty box.
- Every chat, voice and form endpoint refuses new turns for that workspace.
- Voice calls in progress end within 5 seconds with one short spoken and written line: "Sorry, this chat has been switched off." Wording to be confirmed.
- Takes effect on the website within 60 seconds. The widget configuration is cached for no more than 60 seconds, and the launcher re-checks the configuration on open.
- Turning it off needs one confirmation. Turning it back on is immediate. Every change is audited: who, when, which switch, and an optional reason.
- A customer cannot turn on an assistant that Detent has switched off; they see "Switched off by Detent" and a contact line. Detent can see and override both switches.
- Leads, bookings, history and settings are untouched.
- The existing staff "Pause assistant" becomes the Detent per-customer switch, so there is one concept, not two.
- **Acceptance:** an end-to-end browser test on a page with the embed snippet shows the launcher disappear within 60 seconds of each switch, chat and voice endpoints refuse, an open voice call ends, and switching back on restores it.

### D1. Spaces in "What visitors say" (Done in v0.6)

- **Cause:** the box rebuilt its text on every keystroke and trimmed each line, so a typed space at the end, and any new empty line, was deleted immediately.
- **Fix:** the box keeps the text exactly as typed while you edit. Lines are tidied only when the step is saved. A test types "can I book" and a new line and checks both stay.

### D2. Spreadsheet builds step-by-step journeys

- When conversations are uploaded (spreadsheet, Word or text, by the customer or by Detent), each conversation type becomes **one Conversation Web journey with linked steps in the order the conversation happens**, from its first step.
  - Each visitor turn type becomes a step: what visitors say, the purpose, and the details asked for.
  - Arrows join each step to the next.
  - Where real conversations branch (for example booking versus price question), the branch is kept with its condition, taken from what visitors said.
- **Merging:**
  - Conversations of the same type merge into one journey.
  - Steps that mean the same thing merge.
  - Rare variations (under 10% of that type, configurable) become examples on the nearest step rather than new branches.
- The result is a draft only, laid out tidily on the Flow tab, and shown in the Conversation Web list as "Not published". Nothing goes live until it is reviewed and published with the existing checks.
- No fact is taken from the conversations. Facts still come only from approved knowledge, and steps that need a missing fact are marked.
- **Acceptance:** the TDR 300 and Bridal 100 sample scripts each import into journeys whose step order matches the scripts. A test checks a 5-turn sample produces 5 linked steps in order.

### D3. The assistant must not ask for details the form collects

- When the booking method is "Collect details for my team" (since v0.7: Calendar, How appointment requests are handled, "Enquiry form only"; "Collect details for my team" remains only as a Conversation Web step outcome) and the on-screen form is about to be or is being shown in a text conversation:
  - the assistant does not ask for name, email or phone in chat;
  - it says once: "Please add your details in the form below and I'll pass them to the team."
- The conversational form (asking one question at a time) is used **only in voice calls**, where there is nothing to type into. It is not used for text.
- Sector scripts and voice prompts that say "ask for the visitor's name and phone" are made conditional on there being no on-screen form.
- If the visitor types their details anyway, they are put into the form for the visitor to check, not asked for again.
- **Acceptance:** a text conversation that reaches the booking step shows the form and contains no assistant question asking for name, email or phone; a voice call still collects them by voice; this is tested for each sector script.

### D4. Guardrails "Page Not Found" (Done in v0.6)

- **Cause:** the menu showed Guardrails whenever the server allowed it, but the page was only included in Dev builds.
- **Fix:** the page is now included in every build, and the server still refuses where Guardrails is off. A regression test is added.

### E1. Outlook-style calendar

- **Layout:** Day, Work week and Week views with an hours grid (default 07:00 to 21:00, scrollable to 24 hours) and a "Today" line.
  - Opening hours are white. Closed hours are shaded grey, from the working hours and closed days.
  - Existing bookings are drawn as blocks at their time and length, labelled with the name and service, and coloured by status (confirmed, awaiting confirmation, cancelled shown faded).
  - Blocked time is drawn as a hatched block.
  - Busy time from connected calendars is drawn as a grey block with no details.
- **Actions:**
  - Click an empty slot to add a booking or block time.
  - Click a booking to open it.
  - Previous, Today and Next move through the calendar.
  - A month mini-calendar is used to jump to a date.
- On a phone, the Day view is the default.
- **Acceptance:** with seeded working hours, a closed Sunday, two bookings and one block, a screenshot comparison shows each item in the right place, and the existing booking and block actions still work.

### E2. Upload a logo

- In Assistant, Identity and appearance: an "Upload logo" button **and** the existing Logo URL field. Either can be used; an uploaded file takes priority.
- **File rules:**
  - PNG, JPEG, SVG or WebP, up to 1 MB.
  - Resized to 256 by 256 for the chat avatar and launcher.
  - SVG is sanitised.
  - A preview is shown before saving.
- Uploaded logos are stored per workspace and served from Engage over HTTPS with long cache headers. The address changes when the logo changes.
- Remove logo returns to the default.
- **Acceptance:** upload, preview, save, widget shows it, URL fallback still works, oversized or wrong-type files are refused with a clear message, and SVG with script is rejected or cleaned.

## 4. Non-functional requirements

- Credentials (OpenAI admin key and others) only in the environment; never in a log line, prompt, response or plain-text database field.
- All new data is tenant-scoped through `server/runtime/store.ts`; no cross-customer reads except in staff margin views, which require Detent super admin.
- Usage and charge calculations run in the background or from daily summaries. They never slow a visitor's reply.
- Help articles in `server/content/engage-help.json` are updated for every change. Each user-visible change ships with tests; one test file per CI gate.
- UK English, no em dashes, dates DD/MM/YYYY, money with currency symbol and two decimals.

## 5. Suggested delivery order

1. **C1 Kill switch.** Contingency comes first, and it is self-contained.
2. **D3 Booking form fix.** It affects live visitors now.
3. **P1 to P6 decisions, then A1, A2, A3 and B1.** These share one usage and charges model, so build them together: usage records with conversation id, daily summaries, plan table, rate table, then the screens.
4. **D2 Spreadsheet journeys.**
5. **E1 Calendar, then E2 Logo.**

D1 and D4 are already fixed in v0.6.

## 6. Out of scope

Invoicing and payment collection, tax, fixed-cost allocation, and changes to how replies are generated (other than D3).
