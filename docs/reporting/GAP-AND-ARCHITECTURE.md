# Build seven, Phase 0: gaps, architecture and approvals

Prepared 16/12/2026 for Paul Price. Branch `claude/build7-phase0`. Read with `EXISTING-AUDIT.md` (what exists), `TRACEABILITY.csv` (one row per metric) and `COMPETITOR-EVIDENCE.md` (what competitors publish).

This is a proposal. Nothing here has been built. Every change below is additive: new tables, new columns inside existing JSON `data`, new background tasks and new screens. No existing table is dropped, renamed or rewritten, and no released figure changes without Paul's approval (approval D1).

## 1. Gap list

### 1.1 Counts

487 metric rows from RPT-001 to RPT-027: **53 Met, 252 Partial, 182 Missing.**

- Met: calculated and shown to the customer today, with a definition that matches the spec.
- Partial: shown with a different definition, staff-only, or captured but not calculated.
- Missing: the data is not captured at all.

| Report | Rows | Met | Partial | Missing | Main gap |
|---|---|---|---|---|---|
| RPT-001 Executive performance dashboard | 22 | 2 | 13 | 7 | No visitor, revenue or ROI figures; periods fixed at 7, 30 or 90 days; no targets |
| RPT-002 Website visitor analytics | 18 | 0 | 5 | 13 | No page views, sessions, sources or devices stored (approval A2) |
| RPT-003 Visitor engagement | 19 | 3 | 8 | 8 | No launcher impressions; "Engagement rate" means something else today |
| RPT-004 Conversation analytics | 20 | 2 | 16 | 2 | Data captured, but most breakdowns not calculated or limited to 90 days |
| RPT-005 Text and voice performance | 20 | 1 | 17 | 2 | Mode split exists for volume only, not for outcomes |
| RPT-006 Lead generation | 17 | 4 | 10 | 3 | No source or campaign on leads; no CRM status |
| RPT-007 Lead qualification | 19 | 2 | 16 | 1 | Pipeline "Qualified" counts every lead |
| RPT-008 Meetings and bookings | 20 | 1 | 17 | 2 | Attendance is marked by hand; no calendar or BridalLive read-back |
| RPT-009 Sales conversion funnel | 21 | 5 | 8 | 8 | Funnel stops at "won" marked by hand; no CRM stages |
| RPT-010 Sales and revenue attribution | 23 | 1 | 14 | 8 | No attribution window or model; revenue only from commerce orders |
| RPT-011 E-commerce and checkout | 21 | 1 | 15 | 5 | Orders reconcile, but no basket or checkout funnel report |
| RPT-012 Cross-sell and upsell | 15 | 0 | 4 | 11 | Recommendations not recorded as events |
| RPT-013 Product and service engagement | 14 | 1 | 6 | 7 | Product interest only in free text and baskets |
| RPT-014 AI agent performance | 21 | 5 | 13 | 3 | Grounded rate and response times exist; no per-version comparison |
| RPT-015 Knowledge base effectiveness | 15 | 2 | 10 | 3 | Unanswered questions found by background analysis, not reported |
| RPT-016 Customer experience | 15 | 0 | 4 | 11 | No satisfaction rating anywhere (approval A6) |
| RPT-017 Human sales handover | 13 | 1 | 11 | 1 | `LiveHandover` has the data; no report over it |
| RPT-018 Marketing campaign attribution | 20 | 0 | 0 | 20 | No campaign capture or cost storage |
| RPT-019 Out-of-hours performance | 16 | 4 | 10 | 2 | Business hours known; not used to split figures |
| RPT-020 Conversation journey performance | 13 | 0 | 8 | 5 | Journey paths only inside background analysis |
| RPT-021 A/B testing and optimisation | 17 | 0 | 5 | 12 | Only proactive message variants have A/B counts |
| RPT-022 Automated follow-up performance | 14 | 0 | 1 | 13 | No follow-up feature exists (supplier question card) |
| RPT-023 CRM and integration performance | 15 | 1 | 10 | 4 | No CRM code; integration attempts not stored as transactions |
| RPT-024 Subscription and consumption | 23 | 16 | 6 | 1 | Largely met by the billing engine |
| RPT-025 Commercial return on investment | 26 | 0 | 14 | 12 | Needs revenue, campaign cost and staff-time inputs |
| RPT-026 Compliance and responsible AI | 16 | 1 | 10 | 5 | Audit events exist; no report over them |
| RPT-027 Multi-website and divisional reporting | 14 | 0 | 1 | 13 | One website per workspace; no account grouping (approval A7) |

### 1.2 Gaps across all reports (spec sections 7 to 17)

| Area | Today | Gap |
|---|---|---|
| History (section 8) | Raw rows only; messages deleted at 30 days, conversation stubs at 90 days after last activity (`server/shared/retention.ts:75-107`) | No report can show more than about 90 days. The 90-day dashboard's "previous period" reads rows that retention has partly removed, so its % change is overstated. The pipeline cube is rebuilt over 400 days (`server/shared/pipeline.ts:13`) but the rows behind it are gone after about 90, so a rebuild loses older months. Previous year and rolling 12 months are impossible. |
| Periods (section 8) | 7, 30 or 90 days (`server/shared/telemetry.ts:8`) | No custom range, month to date, quarter, year, previous year |
| Filters (section 9) | Leads filter by type, status, date; pipeline by channel, entry page, person | No common filter bar (mode, page, source, device, campaign, agent version) |
| Custom dashboards (section 10) | None | Saved views and pinned tiles |
| Scheduled reports (section 11) | None | Scheduled email of a saved view |
| Alerts (section 12) | Allowance emails at 80, 95 and 100% (`server/shared/billing.ts:649-680`) | No metric alerts; spec suggests 50, 75, 90 and 100% and configurable |
| Definitions (section 13) | "Engagement rate" is engaged conversations over conversations (`server/shared/telemetry.ts:26`); pipeline "Qualified" is any lead (`server/shared/pipeline.ts:42-44`); dashboard conversations include test conversations (`server/shared/telemetry.ts:13`) | Three released figures use a different meaning from the spec (approval D1) |
| Events (section 14) | About half of the spec's events are captured somewhere (audit section 6) | No common event record with event ID, source, schema version and deduplication key |
| Exports | CSV for trend, pipeline and selected leads | No Excel or PDF. `jspdf` is already in `package.json` but not used |
| Data quality (section 16) | Billing reconciles with daily summaries; commerce orders reconcile against the shop | No data-quality panel explaining gaps, delays or estimates |
| Equal access (section 2) | Live conversations, Proactive messages, Shop and Detent Actions are switched on per customer (`src/lib/workspaceNavigation.js:47-50`) | Reporting for those features is hidden for customers without them (question Q6) |

## 2. Minimal enhancement architecture

### 2.1 Principles

1. Keep the stack: React and Vite, Node.js functions, SQL Server with JSON `data` columns and computed indexed columns, all access through `server/runtime/store.ts`.
2. Every new table is declared in `server/schemas/*.jsonc`, in a new numbered migration under `database/` (next free number after `025-catalogue.sql`), with a matching script in `database/rollback/`, and works on the SQLite local copy.
3. Migrations only add tables, columns and indexes. Nothing is dropped or rewritten. Rollback removes only what the migration added.
4. Reports read pre-built daily figures, never raw message rows, so a report cannot slow a live conversation (spec section 15).
5. Aggregation runs in the existing daily maintenance and job runner (`server/runtime/daily-maintenance.ts:32-38`, `server/runtime/job-runner.ts:36`), off the request path, in small batches.
6. Every reporting API calls `authorizeWorkspace` and filters by `workspace_id`, as the existing ones do (`server/shared/access.ts:1-7`).
7. No metric is shown as working until its data source is live. Where a source is missing, the tile says what it needs, rather than showing zero.

### 2.2 What is reused

| Existing piece | Reused for |
|---|---|
| `UsageDailySummary` and the billing engine | RPT-024 as is; consumption tiles on RPT-001 and RPT-025 |
| `PipelineSummary` cube and `server/shared/pipeline.ts` | RPT-006, RPT-007, RPT-008, RPT-009 funnel, once fed from durable facts rather than raw rows |
| `server/shared/responsiveness.ts` | RPT-014 response times, RPT-005 text against voice |
| Conversation analysis job | RPT-015 unanswered questions, RPT-020 journeys, RPT-004 topics |
| `LiveHandover` | RPT-017 in full, RPT-019 out-of-hours handovers |
| `ProactiveStat` | RPT-003 proactive prompts, RPT-021 A/B for proactive messages |
| `ConversationAuditEvent`, `DetentActionRun`, turn traces | RPT-026 compliance, RPT-023 action outcomes |
| `CommerceOrder`, `CommerceBasket`, commerce reconciliation | RPT-010 and RPT-011 confirmed revenue |
| Existing CSV download pattern | All exports; Excel and PDF added alongside |
| Existing SMTP sender (`server/runtime/integrations.ts:35`) | Scheduled reports and metric alerts to the customer's own team |
| Recharts | All new charts |
| Dashboard screen and detail panels | Kept where they are; the new Reporting group links to them rather than duplicating them |

### 2.3 New tables (all additive)

| Table | Purpose | Written by | Size |
|---|---|---|---|
| `ReportingDailyFact` | One row per workspace, local day and dimension set (mode, entry page, source, device, campaign, agent version) holding counts and sums. The durable history every report reads. Approval A1 | Daily maintenance, from raw rows before retention removes them; can be re-run for any day still held | Small: tens of rows per workspace per day |
| `ReportingEvent` | Append-only event record for the spec section 14 events not already stored elsewhere, with event ID, source, schema version, deduplication key and processing status | Existing server code at the point the event happens, as one extra insert; never on the voice audio path | Medium; kept for the same period as messages, then rolled into `ReportingDailyFact` |
| `IntegrationTransaction` | Each CRM, BridalLive, calendar and webhook attempt: target, operation, outcome, duration, error class. No payloads, no credentials | The integration code that already makes the call | Small |
| `CampaignCost` | Campaign spend by manual entry and CSV import (Paul's decision) | Customer, through a form or CSV upload | Very small |
| `CustomerFeedback` | Visitor rating at the end of a conversation, if approved. Approval A6 | Widget | Small |
| `ReportTarget` | Customer's monthly targets per metric | Customer | Very small |
| `SavedReport` and `ReportSchedule` | Saved views and their email schedules | Customer | Very small |
| `MetricAlert` | Customer-set thresholds and what fired | Customer and daily maintenance | Very small |

New fields in existing JSON `data` columns (no DDL change needed beyond optional computed indexes):

- `Conversation`: first-touch source, medium, campaign, referrer host, device class, and whether the conversation was out of hours. The embed script already reads UTM and referrer values in the browser (`src/lib/proactiveRuntime.js:304-306`); it would send them once when a conversation starts. `utm_term` is not read today and would be added.
- `LeadRequest` and `CallbackRequest`: the same first-touch fields, the qualification result, and the CRM record reference once synced.
- `Booking`: attendance from BridalLive or calendar read-back, alongside the existing manual mark.

### 2.4 Integrations

| Integration | Approach | Order (Paul's decisions) |
|---|---|---|
| HubSpot | Create or update contact and deal from leads, bookings and handovers; read back deal stage and amount for RPT-009, RPT-010 and RPT-025. Test account key is a network secret for `api.hubapi.com` | First, from 04/01/2027 |
| BridalLive | Create Engage bookings in the shop's diary, offer only free slots, create or update the contact, read back attended, no-show and purchases. Multi-shop: each retailer switches it on with its own credentials. QA sandbox only until Paul approves production. Day 1 confirms what the API allows. Needs `qa.bridallive.com` on the allowed list and TDR's QA credentials through environment settings | Alongside HubSpot, 04/01 to 07/01/2027, before Salesforce |
| Salesforce | Same scope as HubSpot. The network secret holds two Authorization header entries that clash between token exchange and data calls; the token-exchange design is decided on 04/01 and Paul gets exact steps to re-save the key and secret | After BridalLive (08/01/2027), or swapped in earlier if no BridalLive sandbox by 04/01 |
| Campaign costs | Manual entry and CSV import | With RPT-018 |
| Ad platform APIs | Later, not in this build | Later |
| Follow-up email | Dedicated email service, supplier chosen by Paul (question Q5) before any build | Only after Q5 is answered |

All credentials go through the environment's secure credential form or environment settings, never chat, code or logs. `IntegrationTransaction` stores outcomes, not payloads.

### 2.5 Screens

- A new "Reporting" group in the customer navigation (`src/lib/workspaceNavigation.js:68-72`) with one entry per report area. Existing screens (Dashboard, Pipeline, Leads, Calendar, Live conversations, Proactive messages, Charges) stay where they are and are linked from Reporting, not copied.
- One shared filter bar and period picker (custom range, previous period, previous year) used by every report.
- Excel export with an open-source spreadsheet writer (no licence fee; a new dependency, so listed for approval in section 3). PDF export with the `jspdf` package already in `package.json`.
- A data-quality note on every report: last update time, what is estimated, and which sources are not connected.

### 2.6 Protecting live performance

- Benchmark text and voice response times on Dev before the first batch and after each batch (spec section 15), using the existing responsiveness measures.
- Aggregation jobs run in small batches with a time budget, outside UK trading hours, and stop if the job runner reports a backlog.
- Report APIs read only `ReportingDailyFact`, `PipelineSummary`, `UsageDailySummary` and small tables, with date-range indexes, and page their results.
- A failed report or job never touches the conversation path: no shared transaction, no synchronous call.
- The load these jobs add to the production SQL Server has not been measured. That needs a test on a copy of production volumes before anything goes to Live.

## 3. Items needing Paul's approval

Costs are to Detent unless stated. Where a cost cannot be known from inside this session it says so; no figure has been guessed.

| ID | Item | Why it needs approval | Cost estimate |
|---|---|---|---|
| A1 | Durable daily reporting figures (`ReportingDailyFact`) built by daily maintenance | New table and job on the production database; the base for any history over 90 days | £0 new infrastructure. Extra SQL Server storage and job time; the hosting cost of that cannot be known here (current SQL Server plan and headroom not visible from this session) |
| A2 | Website-wide visit and launcher-impression counting from the embed script | Adds a write for every page view on every customer website; consent under PECR needs checking for any device storage | £0 new infrastructure. Write volume and database load unknown until measured on Dev with realistic traffic |
| A3 | HubSpot connection | New third-party integration | £0 to Detent for the test account. Customers use their own HubSpot subscriptions |
| A4 | Salesforce connection | New third-party integration | £0 for the Developer Edition org. Customers use their own Salesforce subscriptions |
| A5 | BridalLive multi-shop connection | New third-party integration; production calls risk TDR's API access if malformed | Per-location API fees paid by each shop direct (Paul's decision). Any partner or testing fee charged to Detent is unknown until BridalLive replies to the 16/12/2026 email, and goes to Paul as a question card |
| A6 | Visitor feedback prompt at the end of a conversation | Changes what every visitor sees in the widget | £0 |
| A7 | Account grouping for customers with several websites (RPT-027) | Adds a level above the workspace; substantial architecture change | £0 new infrastructure; development time only |
| A8 | AI-written sentiment and narrative summaries | Adds model calls per conversation, so a running cost | Cannot be known without volumes and a chosen model. Recommendation: do not use AI here; use rule-based sentiment flags and template narrative at £0 |
| A9 | Visitor location by IP address | New data source or supplier | Not verifiable here (network blocked). Recommendation: use browser time zone and language at £0 instead |
| A10 | Follow-up email supplier | New third-party service with a monthly cost (Paul's decision) | Not verifiable here (network blocked); a shortlist with verified UK prices goes to Paul as question Q5 |
| A11 | Excel export library | New dependency | £0 licence |
| A12 | Scheduled report and alert emails through the existing SMTP sender | Raises email volume on the current SMTP account | Depends on the current SMTP plan and its limits, which cannot be seen here |
| D1 | Correct three released definitions: rename "Engagement rate" to "Conversations with two or more visitor messages" and add the spec's engagement rate; pipeline "Qualified" to mean qualified leads only; exclude test conversations from dashboard counts | Changes figures customers already see, including TDR from 17/12/2026 | £0 |

Not recommended now: a read replica or separate reporting database (cost unknown; not needed while reports read daily figures), and ad platform APIs (Paul's decision: later).

## 4. Batch plan

Pace: six reports per day, each meeting the section 20 acceptance criteria, with QA and the auditor on every batch. Dev only. Nothing goes to Live without Paul's approval, and nothing during TDR's first days.

Before 04/01/2027: Paul answers the question cards in `PHASE0-SUMMARY.md`. TDR's BridalLive QA credentials and the `qa.bridallive.com` host are set up through environment settings. Nothing is built before then.

| Day | Date | Integration work | Reports | Depends on |
|---|---|---|---|---|
| 1 | Mon 04/01/2027 | Durable daily figures (A1) and `IntegrationTransaction` first. HubSpot contact and deal sync. BridalLive day 1: confirm what the API allows. Decide the Salesforce token-exchange design and send Paul the re-save steps | RPT-023 CRM and integration, RPT-006 Lead generation, RPT-007 Lead qualification, RPT-008 Meetings and bookings, RPT-017 Human handover, RPT-024 Subscription and consumption | A1, A3, A5, D1 for RPT-007 |
| 2 | Tue 05/01/2027 | HubSpot deal stage read-back. BridalLive bookings and free slots in QA | RPT-009 Sales funnel, RPT-004 Conversation analytics, RPT-005 Text and voice, RPT-014 AI agent performance, RPT-015 Knowledge base, RPT-019 Out-of-hours | A1, A3 |
| 3 | Wed 06/01/2027 | BridalLive contacts, attendance and purchases read-back in QA | RPT-003 Visitor engagement, RPT-002 Website visitor analytics, RPT-020 Journeys, RPT-021 A/B testing, RPT-016 Customer experience, RPT-026 Compliance | A2 for RPT-002 and RPT-003; A6 for RPT-016 |
| 4 | Thu 07/01/2027 | BridalLive finished and retested in QA. Campaign costs by manual entry and CSV | RPT-018 Campaign attribution, RPT-010 Revenue attribution, RPT-011 E-commerce, RPT-012 Cross-sell, RPT-013 Product engagement, RPT-025 ROI | A2 for campaign capture |
| 5 | Fri 08/01/2027 | Salesforce connection, then RPT-009, RPT-010 and RPT-023 retested with it. Saved views, schedules and alerts | RPT-001 Executive dashboard, RPT-022 Follow-up (only if Q5 is answered), RPT-027 Multi-website (only if A7 is approved) | A4, A7, A10, A12 |

If there is no BridalLive sandbox by 04/01/2027, Salesforce moves to days 1 to 4 and BridalLive moves to day 5 onwards (Paul's decision).

Where a dependency is not approved, the report is still built with the metrics that are available, and the unavailable ones are recorded as dependencies rather than shown.

## 5. Risks to this plan

1. Six reports a day assumes approvals are in by 04/01/2027. Days 1 to 4 each carry integration work as well as reports.
2. BridalLive access takes 3 to 5 business days from help@bridallive.com, and the API's limits are unconfirmed.
3. Reports with many Missing rows (RPT-002, RPT-012, RPT-016, RPT-018, RPT-021, RPT-022, RPT-027) need new capture first, and history only starts from the day capture goes live. Earlier history cannot be created.
4. Production database load from the new jobs and website counting is not measured.
5. Only 3 of the 20 competitors could be checked, so "parity" is evidenced against LiveChat, Tidio and Qualified only.
