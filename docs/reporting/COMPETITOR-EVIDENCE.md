# Build seven, Phase 0: competitor reporting evidence

Internal document. Prepared 16/12/2026 for Paul Price against spec section 4.

## How this was gathered

- Pages were fetched on 16/12/2026 from the only competitor hosts this environment allows: `www.qualified.com`, `www.tidio.com` and `www.livechat.com` (and their bare domains). Each statement below is a paraphrase of text on the cited page on that date, with its evidence ID. Nothing has been added from memory.
- The other 17 competitors in spec section 4 could not be reached. Requests to `www.drift.com` and `www.intercom.com` were refused by the network proxy on 16/12/2026; the rest were not attempted because the same rule applies. They are marked "not verified in this phase, network blocked". No capability is claimed for them.
- Competitor marketing pages describe products in their own words. Where a page is marketing rather than product documentation, that is said.
- Customer-support-only reports (tickets, queues, staffing) are recorded where seen but are out of scope for Engage (spec section 2).

Verification date for every row: **16/12/2026**.

## 1. LiveChat

Two products are on `livechat.com`. The help centre articles describe **LiveChat**. The marketing feature and pricing pages now describe **Text**, which the pages say is "a separate product from the team behind LiveChat", with its own plans; LiveChat customers' plans are unchanged. Both are recorded, labelled separately.

### LiveChat (help centre)

| ID | Capability | Category | Source |
|---|---|---|---|
| LC-01 | Reporting is available on the Team plan and higher; Starter has none | Tier restriction | https://www.livechat.com/help/reporting-options-available-in-livechat/ |
| LC-02 | "Last 7 days" overview: total chats, queued visitors, goals, sales, chat satisfaction, each compared with the previous 7 days, with a day-by-day bar chart | Standard | same |
| LC-03 | Total chats by day and time of day | Standard | same |
| LC-04 | Chat engagement report: where chats come from, including chats started from campaigns | Standard, marketing | same |
| LC-05 | Missed chats report and heatmap by hour; click through to the chats | Standard | same |
| LC-06 | Campaigns conversion report, filterable, for testing campaign copy and triggers | Marketing, optimisation | same |
| LC-07 | Tags usage report: most common topics | Standard | same |
| LC-08 | Chat satisfaction from post-chat ratings; agents ranked by probability of a positive rating | Customer experience | same |
| LC-09 | Chat availability: how long chat was online on the site | Availability | same |
| LC-10 | Queued customers and queue conversion | Support (out of scope) | same |
| LC-11 | Achieved goals: a goal is a visitor reaching a chosen page after a chat, or an API call; an "Order placed" template | Commercial attribution | https://www.livechat.com/help/goals-set-up-and-use/ |
| LC-12 | Tracked sales: a Sales Tracker snippet on the post-purchase page attributes the sale value to the chat | Commercial attribution, e-commerce | https://www.livechat.com/help/sales-tracker/ and the reporting overview |
| LC-13 | Four extra reports on Business and Enterprise only, including chat duration, staffing prediction and agent activity | Advanced, tier restriction | https://www.livechat.com/help/reporting-options-available-in-livechat/ |
| LC-14 | Filters: date, agent, group (used for multiple websites), assignment, availability (online or offline), tags with match all or any | Filters, multi-site | same |
| LC-15 | CSV download of each report (Team and higher); raw data export on Business and Enterprise; raw exports can be scheduled daily, weekly or monthly by email; chat export limited to the latest 100,000 records | Export, scheduled | same |
| LC-16 | A help article explains why reports and chat lists can differ, for post-chat forms, goals and tracked sales | Data quality | https://www.livechat.com/help/discrepancies-in-livechat-reports/ |

### Text (livechat.com marketing pages)

| ID | Capability | Category | Source |
|---|---|---|---|
| TX-01 | "All Sales" counts orders placed during a chat or up to 30 days after; Shopify and WooCommerce connect directly, other stores use Sales tracker; order data syncs once a day | Attribution window, e-commerce | https://www.livechat.com/features/reports-and-analytics/ |
| TX-02 | AI Agent report: chats, CSAT, transfers to a teammate, resolutions; AI Agent Sales shows its revenue | AI performance | same |
| TX-03 | Compare conversion for AI Agent chats, teammate chats and visits with no chat; visitor funnel report | Attribution, funnel | same |
| TX-04 | Filter by teammate, tag, country, keyword; group by day or hour; save a filtered view; compare this week with last | Filters, saved views, comparison | same |
| TX-05 | CSV export and raw data export (100,000 records per export); scheduled reports by email on Enterprise | Export, scheduled, tier restriction | same |
| TX-06 | Chat, ticket and sales reports on every plan; Growth adds agent performance and activity; working hours on Growth or Enterprise | Tier restriction | same |
| TX-07 | Satisfaction split into AI Agent, teammate and mixed chats | Customer experience, AI | same |
| TX-08 | No separate Google Analytics integration; chat events can be sent to GA4 by a webhook step | Integration | same |
| TX-09 | Prices shown: $19 and $79 per user per month, Enterprise by quote | Pricing | https://www.livechat.com/pricing/ |

## 2. Tidio

| ID | Capability | Category | Source |
|---|---|---|---|
| TD-01 | New conversations over a chosen timeframe; when customers start conversations | Standard | https://www.tidio.com/analytics/ |
| TD-02 | Missed conversations compared with conversations started; response times | Standard | same |
| TD-03 | Flow analytics down to each node: whether users advance through the selling scenario, to find bottlenecks | Journey performance | same |
| TD-04 | Agent workload, time to solve, customer ratings and individual statistics | Team (largely support) | same |
| TD-05 | Busiest dates | Standard | same |
| TD-06 | "Oversee your sales funnels": leads and sales from chats and Flows, and where visitors drop off | Funnel, attribution | same |
| TD-07 | Plan differences: Starter has "Basic analytics", Growth "Advanced analytics", Premium "Custom analytics" and "Custom reporting" | Tier restriction | https://www.tidio.com/pricing/ |
| TD-08 | Lyro AI agent: resolution rates, satisfaction scores and conversation patterns; it "measures the helpfulness of its answers" | AI performance | https://www.tidio.com/lyro/ (the same page is served at https://www.tidio.com/ai-agent/) |

The analytics page is marketing; Tidio's help centre is on a host this environment does not allow, so metric definitions were not checked.

## 3. Qualified

| ID | Capability | Category | Source |
|---|---|---|---|
| QF-01 | "All plans include" Qualified Reporting and Analytics and Salesforce Reporting and Analytics; plans (Premier, Enterprise, Ultimate) are priced by quote | No tier restriction on reporting, CRM reporting | https://www.qualified.com/pricing |
| QF-02 | Track the AI agent's responses to buyer questions, give feedback, and see where it pulls information from | AI performance, knowledge | https://www.qualified.com/platform |
| QF-03 | Meetings booked during chat and after form or button submissions, routed to the right rep | Meetings | https://www.qualified.com/meetings |
| QF-04 | "Live Budgets" to track and adjust spend limits in real time | Consumption | https://www.qualified.com/piper-for-marketing |
| QF-05 | Signals: account-level buying intent combining website engagement, third-party intent and Salesforce data | Account intelligence (B2B) | https://www.qualified.com/signals |
| QF-06 | Customer quotes on influenced pipeline and ROI figures | Marketing claim only, not a product definition | https://www.qualified.com/signals |
| QF-07 | Built natively on the Salesforce platform | CRM architecture | https://www.qualified.com/platform |

Qualified's pages do not list individual report metrics. Its reporting detail is not public on the allowed host.

## 4. Not verified in this phase, network blocked

| # | Competitor | Status |
|---|---|---|
| 1 | Drift | Not verified in this phase, network blocked (proxy refused www.drift.com on 16/12/2026) |
| 3 | Intercom | Not verified in this phase, network blocked (proxy refused www.intercom.com on 16/12/2026) |
| 6 | Crisp | Not verified in this phase, network blocked |
| 7 | Gorgias | Not verified in this phase, network blocked |
| 8 | HubSpot Chat | Not verified in this phase, network blocked |
| 9 | Zoho SalesIQ | Not verified in this phase, network blocked |
| 10 | Landbot | Not verified in this phase, network blocked |
| 11 | Smartsupp | Not verified in this phase, network blocked |
| 12 | ManyChat | Not verified in this phase, network blocked |
| 13 | Podium | Not verified in this phase, network blocked |
| 14 | Zipchat | Not verified in this phase, network blocked |
| 15 | Chatbase | Not verified in this phase, network blocked |
| 16 | iAdvize | Not verified in this phase, network blocked |
| 17 | Leadster | Not verified in this phase, network blocked |
| 18 | Giosg | Not verified in this phase, network blocked |
| 19 | BotPenguin | Not verified in this phase, network blocked |
| 20 | Pipedrive (conversational lead generation) | Not verified in this phase, network blocked |

Tidio's and Qualified's own help centres, and Salesforce AppExchange listings, are also on hosts this environment does not allow.

## 5. What the verified evidence says against the spec

Only three of twenty competitors are evidenced, so none of this supports a parity claim (spec section 4: "Do not claim competitor parity until the comparison has been completed and evidenced").

1. **Tier restrictions are common.** LiveChat (LC-01, LC-13, LC-15), Text (TX-05, TX-06) and Tidio (TD-07) restrict reports, exports or scheduling to higher plans. Qualified says reporting is on all plans (QF-01). Engage's rule of equal reporting for every customer (spec section 2) is a real difference.
2. **Sales attribution uses a time window and a confirmed order.** LiveChat counts an order when the visitor reaches the post-purchase page after a chat (LC-11, LC-12); Text counts orders during a chat or up to 30 days after, synced daily from the store (TX-01). This supports spec RPT-010's configurable attribution window and RPT-011's "never complete because the AI thinks so".
3. **AI-versus-human comparison** appears in Text (TX-02, TX-03, TX-07) and in Tidio's Lyro (TD-08). Engage has no human agents in most conversations, so the comparable cut is assistant-only versus conversations with a live handover (RPT-017).
4. **Satisfaction comes from explicit post-chat ratings** in LiveChat and Text (LC-08, TX-07). Engage collects no rating today.
5. **Saved views and period comparison** (TX-04) and **scheduled email exports** (LC-15, TX-05) are offered, usually on upper plans.
6. **Data quality is explained to customers** (LC-16). This supports spec section 7's "data availability indicators" and section 16.
7. **Requirements seen in evidence but not in the spec's sales catalogue:**
   - Chat availability time (LC-09): partly covered by RPT-014 "Agent availability".
   - Missed chats by hour heatmap (LC-05): for Engage, the equivalent is unanswered or abandoned conversations by hour; add to RPT-004 as a view, not a new metric.
   - Exporting raw data with a stated record limit (LC-15, TX-05): add a stated export limit to the export design.
   - Live spend limits (QF-04): Engage has allowance alerts; a spend cap is a billing feature, not reporting, and is left out.
   - Account-level intent from third-party data (QF-05): needs a paid data supplier and is out of scope for build seven.
