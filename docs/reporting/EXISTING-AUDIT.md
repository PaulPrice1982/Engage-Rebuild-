# Build seven, Phase 0: existing reporting audit

Prepared 16/12/2026 for Paul Price against `docs/REPORTING-SPEC.md` (section 3, and the "CRITICAL INSTRUCTION: EXISTING APPLICATION ENHANCEMENT" block). Branch `claude/build7-phase0`, based on `claude/build7-int` at `e4fb30d`.

This is a read-only audit. No product code, schema or test was changed. Every statement below is taken from the code on this branch and cited as `file:line`. Where a figure is computed, the calculation is given as the code does it, not as the spec would like it.

## 1. Summary

Engage already has more reporting than its single "Dashboard" heading suggests. It is spread across eight places in the customer portal and three in the Command Centre, and it is built on two background summary stores (`UsageDailySummary` for billing and `PipelineSummary` for the funnel) plus on-request reads of the raw `Conversation`, `Message`, `LeadRequest`, `CallbackRequest` and `AgentUsage` rows.

What works well today:

- Consumption and charges reconcile with the billing engine because the dashboard, Charges page and alerts all read the same daily summaries (`server/shared/billing.ts:14-15`, `server/shared/billing.ts:464`).
- Response times are measured from the visitor's side for typed chat (time to reply on screen) and for voice (end of speech to first useful audio), with sample-size guards (`server/shared/responsiveness.ts:15`, `server/shared/responsiveness.ts:26-39`).
- Customers never see tokens, model names or provider cost (`server/functions/getAgentTelemetry/entry.ts:9-15`, `server/functions/getAgentTelemetry/entry.ts:40`).
- Test conversations, erased conversations and likely spam are excluded consistently (`server/shared/responsiveness.ts:110-113`, `server/shared/usage-hits.ts:19-21`, `server/shared/conversation-analysis.ts:56-70`).

The main structural limits:

- **History is short.** Messages are deleted after at most 30 days and anonymised conversation stubs after 90 days of inactivity (`server/shared/retention.ts:75`, `server/shared/retention.ts:96`, `server/shared/retention.ts:107`). Any report computed from raw rows cannot show more than about 90 days, and the 90-day dashboard's "previous 90 days" comparison reads a period that has largely been deleted (`server/functions/getAgentTelemetry/entry.ts:22`, `server/shared/telemetry.ts:9`).
- **No website-wide tracking.** Engage only knows about visitors who open the assistant. There are no page views, sessions, launcher impressions or traffic sources stored (section 5).
- **No CRM, no campaign data, no customer feedback.** There is no HubSpot, Salesforce or BridalLive code in the repository, UTM values are read in the browser for proactive targeting but never stored, and there is no satisfaction rating anywhere.
- **Period choice is fixed** to 7, 30 or 90 days (`server/shared/telemetry.ts:8`). There is no custom range, previous-year comparison, target, saved view, schedule or alert beyond the billing allowance emails.

## 2. Stack and where reporting lives

| Layer | What it is | Evidence |
|---|---|---|
| Frontend | React (Vite), served by IIS from `dist` | `AGENTS.md:2`, `vite.config.js` |
| API | Node.js functions under `server/functions`, shared logic in `server/shared` | `AGENTS.md:6` |
| Database | Microsoft SQL Server; each table stores a JSON `data` column with computed, indexed columns. SQLite copy for local and tests | `database/001-initial.sql:1278-1292`, `AGENTS.md:2`, `AGENTS.md:10` |
| Store access | All reads and writes go through `server/runtime/store.ts` | `AGENTS.md:6` |
| Background work | Daily maintenance tasks and a checkpointed job runner | `server/runtime/daily-maintenance.ts:32-38`, `server/runtime/job-runner.ts:36` |
| Charts | Recharts area chart | `src/components/TelemetryChart.jsx:1` |
| Email | Existing SMTP sender, used for alerts and notices | `server/runtime/integrations.ts:13`, `server/runtime/integrations.ts:35` |
| Customer isolation | Every reporting API calls `authorizeWorkspace` before reading, and filters by `workspace_id` | `server/shared/access.ts:1-7`, `server/functions/getAgentTelemetry/entry.ts:20-22`, `server/functions/getUsageHits/entry.ts:19-21` |

Schemas are declared twice: JSON schema files in `server/schemas/*.jsonc` and SQL Server DDL in `database/001-initial.sql`. A new reporting table needs both, and a matching SQLite path.

## 3. Screens

### 3.1 Customer portal

Navigation is defined in `src/lib/workspaceNavigation.js:1-45` and grouped for customers in `src/lib/workspaceNavigation.js:68-72` (Workspace, Growth, Settings). There is no "Reporting and Analytics" group.

| Screen | Where | What it shows | Evidence |
|---|---|---|---|
| Dashboard | Workspace > Dashboard | Period picker (7, 30, 90 days), Refresh, Export trend (CSV) | `src/components/TelemetryDashboard.jsx:82`, `src/components/TelemetryDashboard.jsx:75` |
| | | KPI tiles: Voice conversations, Text conversations, Voice minutes, Replies, Leads, Confirmed bookings, each with % change against the previous equal period | `src/components/TelemetryDashboard.jsx:13`, `src/components/TelemetryDashboard.jsx:77`, `src/components/TelemetryDashboard.jsx:87` |
| | | Allowance bars, overage card and month forecast | `src/components/TelemetryDashboard.jsx:88`, `src/components/billing/UsageAllowance.jsx:7-19` |
| | | "Activity over time" chart, day or week, with a figures table | `src/components/TelemetryDashboard.jsx:14`, `src/components/TelemetryDashboard.jsx:89-91` |
| | | Most popular sources (instant replies, Knowledge, Conversation Web routes) by month | `src/components/TelemetryDashboard.jsx:49-63`, `src/components/TelemetryDashboard.jsx:93` |
| | | Detail panels: Responsiveness, Conversation quality, Detent Memory, Engagement, Client interests and outcomes, Before and after Engage, Allowance and upgrades | `src/components/TelemetryDashboard.jsx:95-103` |
| Pipeline | Dashboard, below the figures | Funnel (opened, conversations, qualified, booked, held, won), split by week or month and by channel, entry page or person; CSV download; mark meetings held or no-show and leads won or lost with a value | `src/components/WorkspaceConsole.jsx:121`, `src/components/handoff/PipelineSection.jsx:18`, `src/components/handoff/PipelineSection.jsx:39-64` |
| Conversations | Settings > Conversations | List of 50 at a time with Load more, server-side search over visitor details and message text, transcript with source labels, booking link outcome, delete | `src/components/conversations/ConversationsPanel.jsx:14-20`, `src/components/conversations/ConversationsPanel.jsx:183-196` |
| Leads | Growth > Leads | Unified list of enquiries, callbacks, appointments and handovers; search, type, status and date filters; CSV of selected leads | `src/components/leads/LeadsInbox.jsx:18-22`, `src/components/leads/LeadsInbox.jsx:43`, `src/components/leads/LeadsInbox.jsx:50-56` |
| Calendar | Growth > Calendar | Bookings with state (awaiting calendar, in calendar, move to apply, cancelled, failed) and booking health | `src/components/calendar/BookingsList.jsx:6-12`, `src/components/calendar/BookingHealthBanner.jsx` |
| Live conversations | Growth > Live conversations (entitlement `live_handover_v1`) | Waiting, live and recent handovers with status (waiting, live, handed back, nobody accepted, closed, nobody available) | `src/components/handoff/LiveConversations.jsx:12`, `src/components/handoff/LiveConversations.jsx:59`, `src/lib/workspaceNavigation.js:50` |
| Proactive messages | Growth > Proactive messages (entitlement `proactive_v1`) | Per message and A/B variant: impressions, opens (with %), replies, leads | `src/components/proactive/ProactiveMessagesPanel.jsx:143` |
| Instant replies, Knowledge, Conversation Web | Workspace | "N hits this month" per reply, source and route | `server/functions/getUsageHits/entry.ts:1-4` |
| Charges | Settings > Charges | This month so far and the last 12 months: plan fee, voice minutes and replies used against included, overage; allowance alert settings | `src/components/billing/ChargesPage.jsx:6-14`, `server/functions/manageBilling/entry.ts:59-68` |

Note on entitlements: Live conversations, Proactive messages, Shop and Detent Actions are switched on per customer by Detent staff (`src/lib/workspaceNavigation.js:47-50`). The spec requires all reporting to be available to every customer (spec section 2). Reports built on these features must show "not in use" rather than hide behind a plan gate.

### 3.2 Command Centre (Detent staff only)

| Screen | What it shows | Evidence |
|---|---|---|
| Overview | Platform telemetry across customers, top customers by tokens and activity, recurring revenue | `src/pages/AdminHome.jsx:1`, `src/pages/AdminHome.jsx:23`, `src/components/TelemetryDashboard.jsx:108-117` |
| Customer dashboard (staff view) | As the customer's, plus measured tokens, estimated provider cost and consumption | `src/components/TelemetryDashboard.jsx:99-100` |
| Operations | Error rate, voice failures, response-time breaches, provider outages per customer, computed in the background | `server/shared/operations.ts:1-12` |
| Customer health | Red, amber, green score with reasons | `server/shared/customer-health.ts:1-8` |
| Orders (per customer) | Assistant orders, audit trail and reconciliation exceptions | `src/components/commerce/CommerceOrdersPanel.jsx:5-9`, `src/components/WorkspaceConsole.jsx:154` |
| Provider costs and rates | Internal cost data | `src/components/ConsoleLayout.jsx:101` |

These staff views hold internal cost and margin data. The spec forbids showing that to customers (RPT-024). None of it should move into customer reporting.

## 4. APIs

| Function | Purpose | Notes | Evidence |
|---|---|---|---|
| `getAgentTelemetry` | Dashboard figures, trends, responsiveness, quality, topics, stages | Reads raw rows for the current and previous window (up to 50,000 per entity, `truncated` flag), strips tokens for customers | `server/functions/getAgentTelemetry/entry.ts:16-41`, `server/shared/telemetry.ts:62-63` |
| `getUsageHits` | Hits per instant reply, Knowledge source and route, for one Europe/London month | Read-only, owner and staff | `server/functions/getUsageHits/entry.ts:1-26` |
| `managePipeline` | Funnel report and CSV from the stored cube; mark outcomes; settings | Reads `PipelineSummary`; outcome changes are audited | `server/functions/managePipeline/entry.ts:11-18` |
| `manageBilling` | Overview (allowance, overage, forecast), Charges statement, alert settings, staff plan editor | | `server/functions/manageBilling/entry.ts:25-83` |
| `manageLeads` | Unified leads list and actions | | `src/components/leads/LeadsInbox.jsx:34` |
| `getWorkspaceData` (action `conversations`) | Conversation list and search | | `server/functions/getWorkspaceData/entry.ts:44` |
| `manageLiveHandover` | Inbox, detail, accept, send, hand back, availability, settings | No aggregate figures | `server/functions/manageLiveHandover/entry.ts:13-20` |
| `recordProactiveEvent` | Public: impression, open, reply, lead per proactive message and variant | Counts only | `server/functions/recordProactiveEvent/entry.ts:1-30` |
| `visitorLive` (action `open`) | Public: visitor opened the assistant, once per visitor per day | Writes `PipelineEvent` | `server/functions/visitorLive/entry.ts:18`, `server/shared/pipeline.ts:137-144` |
| `recordBookingLinkClick` | Public: visitor clicked the business's Book button | Sets `booking_link_clicked_at` once | `server/functions/recordBookingLinkClick/entry.ts:33-34` |
| `recordDisplayTiming` | Public: reply drawn on screen, for typed response time | | `docs/RESPONSIVENESS.md` (table, row 1) |
| `manageCommerce` | Staff: orders and exceptions | | `src/components/commerce/CommerceOrdersPanel.jsx:18-20` |
| `manageDetentMemory` | Learned questions and question performance | | `src/components/DetentMemoryPanel.jsx:10-11` |

There is no reporting API that accepts a custom date range, filters other than those listed, or a saved configuration.

## 5. Tables used for reporting

Line numbers are the `CREATE TABLE` lines in `database/001-initial.sql`.

| Table | Line | Reporting-relevant fields | Kept for |
|---|---|---|---|
| `Conversation` | 681 | `visitor_id`, `page_url`, `host_origin`, `test_harness`, `message_count`, `lead_id`, `bd_*` (enquiry state, asked and answered keys, booking requested), `booking_link_offered_at`, `booking_link_clicked_at`, `anonymised`, `visitor_message_count`, `agent_reply_count`, `grounded_answer_count`, `engaged`, `last_activity_at`; in JSON: `chat_turns`, `channel_switch`, `conversation_state`, `live_handover` | Full record up to 30 days, then an anonymised stub with counters until 90 days after last activity (`server/shared/retention.ts:75-107`) |
| `Message` | 1278 | `role`, `content`, `sources`, `grounded`; in JSON: `turn_trace` (timings, engine, delivery, answer source, evidence, route, channel, answer status) | Deleted when the conversation is anonymised (`server/shared/retention.ts:96`) |
| `AgentUsage` | 69 | `provider`, `model`, `operation`, `channel`, token counts, `duration_seconds`, `connected_seconds`, `status`, `conversation_id`; in JSON: `voice_timing` samples, `barge_in_detection_ms` | Not removed by retention |
| `UsageDailySummary` | 1760 | One row per workspace per local day: voice and text conversations, voice calls, seconds, billable minutes, replies, capped values | Durable; built by daily maintenance (`server/shared/billing.ts:464`, `server/runtime/daily-maintenance.ts:38`) |
| `LeadRequest` | 1152 | `source`, `request_type`, `stage`, `qualification_score`, `qualification_reasons`, `status`, `consent_at`, `marketing_opt_in`, `delivery_status`, `owner_host`, `conversation_id(s)`; in JSON: `pipeline_outcome`, `deal_value` | Not removed by conversation retention |
| `LeadAnswer` | 1125 | Answer per qualification question, `confidence`, `confirmed` | |
| `CallbackRequest` | 340 | `status`, `reservation_state`, `start`, `end`, `timezone`, `consent_at`, `owner_host`; in JSON: `meeting_outcome`, `pipeline_outcome`, `deal_value`, `appointment_kind`, `assigned_person_name` | |
| `Booking` | 215 | `state` (pending, booked, rescheduled, cancelled, failed), `slot_start`, `service_label`, `host_email`, `booked_at`, `cancelled_at`, `cancel_reason`, `attempts`, `last_error`, `needs_attention` | |
| `PipelineEvent` | 1378 | `kind` ('open' only), `visitor_key`, `day`, `page_url`, `channel` | |
| `PipelineSummary` | 1393 | Daily cube by channel, entry page and person: opened, conversations, qualified, booked, held, no-show, won, pipeline and won value | Rebuilt from raw rows over a 400-day window (`server/shared/pipeline.ts:13`, `server/shared/pipeline.ts:91-104`) |
| `ProactiveStat` | 1464 | Per message and variant: impressions, opens, replies, leads | |
| `LiveHandover` | 1226 | `status`, `channel`, `reason`, `page_url`, `requested_at`, `accepted_at`, `accepted_by`, `ended_at`, `end_reason`, `alerts` | |
| `ConversationAuditEvent` | 736 | `kind` (policy, safeguarding, user control, person request, handoff, qualification, consent), `action`, `reason`, `outcome`, `policy_id`, `consent` | `server/shared/conversation-audit.ts:1-12` |
| `CommerceBasket` | 400 | `lines`, `products_shown`, `offers`, `status` | |
| `CommerceOrder` | 450 | `state`, `amount_minor`, `currency`, `payment_status`, `paid_at`, `transaction_id`, `store_order_id`, `channel` | |
| `CommerceOrderEvent`, `CommerceWebhookEvent`, `CommerceException` | 503, 571, 427 | Order audit trail, provider events, reconciliation exceptions | |
| `DetentActionRun` | 940 | Integration calls the assistant made: `status`, `http_status`, `duration_ms`, `error_code` | |
| `CommunicationLog` | 603 | Every email sent, `template`, `status`, `error` | |
| `UsageAlert` | 1744 | Allowance alerts sent per month and threshold | |
| `CustomerSubscription`, `PlanTier` | 869, 1409 | Plan, fee, included replies and minutes, overage rates | |
| `Contact` | 621 | `identity_key`, `email`, `phone`, `identity_verified` | |

There is no table for page views, sessions, launcher impressions, campaigns or campaign costs, CRM sync transactions, customer feedback, targets, saved reports, report schedules or metric alerts.

## 6. Events captured today

Mapped against the event list in spec section 14.

| Spec event | Captured? | How | Evidence |
|---|---|---|---|
| Website visit | No | Not recorded | |
| Agent impression (launcher shown) | No | Only proactive message impressions | `server/shared/proactive.ts:21-22` |
| Agent opened | Partly | `PipelineEvent` kind 'open', at most once per visitor per day | `server/shared/pipeline.ts:137-144` |
| Conversation started | Yes | `Conversation.created_date` | `database/001-initial.sql:681` |
| Conversation ended | No explicit event | `last_activity_at` only | `database/001-initial.sql:681` |
| Visitor message received, agent reply generated | Yes | `Message` rows with `turn_trace` | `database/001-initial.sql:1278` |
| Voice session started and ended | Yes | `AgentUsage` voice session rows with connected seconds and `ended_at` | `server/shared/telemetry.ts:37-39`, `server/shared/billing.ts:24` |
| Conversation mode changed | Partly | Latest switch on `Conversation.channel_switch`; `channel_switch` events in `conversation_state` | `server/functions/switchConversationMode/entry.ts:38-39`, `server/shared/turn-trace.ts:34` |
| Lead captured | Yes | `LeadRequest` and `CallbackRequest` rows; manual leads marked `source: 'manual'` | `server/shared/telemetry.ts:14-15` |
| Lead qualified | Partly | `LeadRequest.stage`, `qualification_score`, `qualification_reasons` | `database/001-initial.sql:1152`, `server/shared/qualification-criteria.ts:58` |
| Booking attempted, confirmed, cancelled | Yes | `Booking.state`, `attempts`, `cancelled_at`; `CallbackRequest.reservation_state` | `database/001-initial.sql:215`, `database/001-initial.sql:340` |
| Product recommended | Partly | `CommerceBasket.products_shown`, `offers` | `server/shared/commerce/basket.ts:23` |
| Recommendation accepted | No | | |
| Product added to basket | Yes (commerce customers) | `CommerceBasket.lines` | `database/001-initial.sql:400` |
| Checkout started | Yes (commerce) | `CommerceOrder` created | `database/001-initial.sql:450` |
| Payment confirmed, order completed | Yes (commerce) | Provider-confirmed payment, then store confirmation | `server/shared/commerce/orders.ts:262-289` |
| Refund confirmed | No | Reconciliation never refunds and refunds are not read | `server/shared/commerce/reconcile.ts:4` |
| Human handover requested, completed | Yes | `LiveHandover` rows; person requests outside hours recorded | `server/shared/live-handover.ts:178-190`, `server/shared/live-handover.ts:213-217` |
| Follow-up triggered | No | No follow-up email feature | |
| Integration transaction completed or failed | Partly | `DetentActionRun`, `Booking.last_error`, `CommerceWebhookEvent`, `CommunicationLog` | `database/001-initial.sql:940`, `database/001-initial.sql:603` |
| Knowledge retrieval failed | Partly | `Message.grounded` false and turn `answer_status` | `server/shared/telemetry.ts:27`, `server/shared/billing.ts:27` |
| Guardrail intervention | Yes | `ConversationAuditEvent` kinds policy and safeguarding | `server/shared/conversation-audit.ts:10` |
| Mandatory disclosure delivered | No event | The AI disclosure text exists but delivery is not recorded | `server/shared/assistant-behaviour.mjs:14-25` |
| Customer acceptance recorded | Yes | `consent_at` on leads, callbacks and orders; audit kind 'consent' | `database/001-initial.sql:1152`, `server/shared/conversation-audit.ts:10` |
| Customer feedback received | No | | |
| Consumption recorded | Yes | `AgentUsage`, `UsageDailySummary` | `server/shared/billing.ts:464` |

The spec asks for one event table with an event id, schema version and deduplication key (section 14). Engage does not have one: events are state changes on the business records themselves. That is acceptable for the records that are kept, but anything derived from `Message` or full `Conversation` rows is lost at 30 to 90 days.

## 7. Metrics and how each is calculated

### 7.1 Dashboard (getAgentTelemetry, `server/shared/telemetry.ts`)

Window: the last 7, 30 or 90 days ending now, and the equal period before it (`server/shared/telemetry.ts:7-10`). Rows are bucketed by day in the workspace's display time zone (`server/shared/telemetry.ts:44-55`).

| Metric | Calculation | Evidence |
|---|---|---|
| Conversations | Count of `Conversation` rows created in the window (includes test conversations) | `server/shared/telemetry.ts:13`, `server/shared/telemetry.ts:17` |
| Visitor messages | Visitor `Message` rows, plus `visitor_message_count` from anonymised conversations | `server/shared/telemetry.ts:17` |
| Agent replies | Agent messages that are not clarifications, plus anonymised counters | `server/shared/telemetry.ts:16-17` |
| Leads | `LeadRequest` rows plus callbacks with no lead and not added by hand | `server/shared/telemetry.ts:14-17` |
| Confirmed bookings | Callbacks with `reservation_state` 'reserved' and status 'Scheduled', counted on the day the callback was created, not the day booked | `server/shared/telemetry.ts:17`, `server/shared/telemetry.ts:50` |
| Voice and text conversations, voice minutes, voice calls, replies | From the billing classifier: a reply is an assistant message in a text conversation, excluding clarifications, errors, person-typed and handover lines; a voice minute is connected seconds rounded up per call | `server/shared/telemetry.ts:19-20`, `server/shared/billing.ts:4-8`, `server/shared/billing.ts:96-123`, `server/shared/billing.ts:192` |
| Engaged conversations | Conversations with at least two visitor messages (anonymised: stored `engaged` flag) | `server/shared/telemetry.ts:21-22` |
| Engagement rate | Engaged conversations divided by all conversations, as a % | `server/shared/telemetry.ts:26` |
| Visitors | Distinct `visitor_id` on non-anonymised conversations; documented as browser identifiers, not people or traffic | `server/shared/telemetry.ts:23`, `server/functions/getAgentTelemetry/entry.ts:38` |
| Conversion rate | Conversations linked to a lead or callback divided by all conversations | `server/shared/telemetry.ts:24-25` |
| Grounded rate | Agent replies with `grounded` true divided by agent replies | `server/shared/telemetry.ts:27` |
| Period change | (current minus previous) divided by previous, as a %; null when previous is 0 | `server/shared/telemetry.ts:61` |
| Topics | Visitor messages classified by `clientTopics` keyword rules, count of messages per topic | `server/shared/telemetry.ts:56` |
| Lead stages | Count of leads by `leadStatus` | `server/shared/telemetry.ts:57-58`, `server/shared/unified-leads.ts:6-8` |
| Before and after Engage | Staff-entered pre-agent baseline, compared as a per-day rate with a stated "does not establish causation" | `src/components/TelemetryDashboard.jsx:102`, `server/functions/getAgentTelemetry/entry.ts:38` |
| Conversation quality | Corrections, superseded replies, interrupted questions, channel switches, unresolved switches, unknown or duplicate action outcomes | `server/shared/turn-trace.ts:27-40` |

Findings on the dashboard calculations:

- "Engagement rate" here is engaged conversations over conversations. The spec defines website engagement rate as unique engaged visitors over unique website visitors (spec section 13). Same name, different measure. It must be renamed or recalculated before any spec metric uses the name.
- "Conversion rate" is any lead or callback, not a sale.
- Conversation count includes test conversations; the responsiveness and hits figures exclude them. Totals can differ between panels.
- The 90-day view and its previous period reach back 180 days, past the 90-day stub deletion, so the previous period is understated and the % change overstated.

### 7.2 Responsiveness dashboard (`server/shared/responsiveness.ts`, `docs/RESPONSIVENESS.md`)

| Row | Source and calculation | Evidence |
|---|---|---|
| Typed chat: reply on screen | `client_displayed_ms` reported by the widget after drawing the reply | `server/shared/responsiveness.ts:27`, `server/shared/responsiveness.ts:122` |
| Typed chat: answer ready, full reply | `answer_ready_ms`, `total_ms` (server time) | `server/shared/responsiveness.ts:28-29`, `server/shared/responsiveness.ts:121-122` |
| Voice: first useful words | Visitor stops talking to first words of the answer, from per-call samples | `server/shared/responsiveness.ts:30`, `server/shared/responsiveness.ts:131` |
| Voice: first holding reply | End of speech to a holding line starting to play | `server/shared/responsiveness.ts:31`, `server/shared/responsiveness.ts:132` |
| Voice: stops when interrupted | Barge-in detection time | `server/shared/responsiveness.ts:33`, `server/shared/responsiveness.ts:133` |
| Stages | Knowledge lookup, writing, checking (generated answers only) | `server/shared/responsiveness.ts:36-38`, `server/shared/responsiveness.ts:125-127` |
| Answer time by source | Instant, knowledge, other, against 1 s and 2 s aims, with share within aim | `server/shared/responsiveness.ts:74-108` |
| Latency budgets | p95 against 1 s, 1.5 s, 3 s and 300 ms budgets with misses | `server/shared/latency-budgets.ts:1-22` |
| ChatGPT comparison | Staff-entered reference times; speed index = reference ÷ median × 100, capped at 200 | `server/shared/responsiveness.ts:52-68` |

Statistics: median needs 5 samples and p95 needs 20, otherwise "not enough data" (`server/shared/responsiveness.ts:15`, `server/shared/responsiveness.ts:47-50`). Percentile is nearest rank (`server/shared/responsiveness.ts:42-46`). There is no p99 and no mean. Coverage is limited to messages still retained (30 days).

This meets the spec's rule that voice latency is measured from the visitor finishing speaking to first audible response, and that API time is not substituted (RPT-014).

### 7.3 Conversation analysis (`server/shared/conversation-analysis.ts`)

A background job (`server/runtime/job-runner.ts:36`) over the last 90 days (at most 1,000 conversations by default), excluding test, erased, empty, spam and duplicate conversations (`server/shared/conversation-analysis.ts:56-70`, `server/shared/conversation-analysis.ts:117-127`). It groups visitor questions and, for each group, counts distinct conversations, wording variants, how often the question went unanswered (no grounded reply), what was asked next, and how often the conversation ended there without an outcome (`server/shared/conversation-analysis.ts:128-152`). Output is Suggested quick replies and Suggested flows (`server/shared/conversation-analysis.ts:187-231`), not a report.

Relevance: this already computes "most frequently unanswered questions" and abandonment points per question (RPT-015, RPT-020), but only as proposal cards. The counts are not stored as a time series.

### 7.4 Usage hits (`server/shared/usage-hits.ts`)

A hit is one agent reply in a real conversation in a Europe/London month where an instant reply, Knowledge source or Conversation Web route produced the answer, counted at most once per turn (`server/shared/usage-hits.ts:5-21`). Shown as "Most popular sources" (top ten) and as per-item hit counts. Meets "most frequently accessed knowledge articles" and "knowledge sources used" for one month at a time.

### 7.5 Consumption and charges (`server/shared/billing.ts`)

| Metric | Calculation | Evidence |
|---|---|---|
| Billing period | Calendar month in the customer's time zone | `server/shared/billing.ts:11` |
| Replies, voice minutes | As section 7.1 | `server/shared/billing.ts:4-8` |
| Per-conversation cap | Capped value per conversation, with a resume gap | `server/shared/billing.ts:128-192` |
| Month charges | Plan fee (pro rata, discounts), included allowances, overage | `server/shared/billing.ts:344` |
| Forecast | Projected month usage from yesterday, last 7, 14 or more days | `server/shared/billing.ts:401-428` |
| Allowance alerts | Email at 80, 95 and 100% of included minutes and replies, and a customer-set overage amount; once per month per threshold | `server/shared/billing.ts:649-680` |
| Statement | This month and last 12 months | `src/components/billing/ChargesPage.jsx:6-7` |

Spec gaps: thresholds are 80, 95, 100 (spec suggests 50, 75, 90, 100 and configurable); no recommended tier; no history beyond 12 months on screen.

### 7.6 Bookings

- Confirmed bookings on the dashboard: section 7.1.
- Booking link outcome per conversation: "sent" when the assistant offered the business's own Book button, "opened" when clicked (`src/components/conversations/ConversationsPanel.jsx:14-17`, `server/functions/recordBookingLinkClick/entry.ts:33-34`). A click is not a confirmed booking and is not shown as one.
- Booking state per booking in Calendar (`src/components/calendar/BookingsList.jsx:6-12`).
- Pipeline funnel: booked = a callback with a start time that is not cancelled; held and no-show are set by hand (`server/shared/pipeline.ts:47-48`, `server/shared/pipeline.ts:123-134`).

Not counted anywhere: booking attempts versus failures as a rate, cancellations and reschedules as figures, bookings by type, salesperson or mode.

### 7.7 Handovers

`LiveHandover` records each request with channel, reason, page, request time, deadline, acceptance (who, when), end and end reason; a request nobody accepts becomes 'missed' (`server/shared/live-handover.ts:178-190`, `server/shared/live-handover.ts:213-217`). Team alert delivery per channel is kept in `alerts` (`server/shared/live-handover.ts:192-210`). Requests made when nobody is available are recorded as person-request leads (`server/shared/unified-leads.ts:27-28`).

There are no handover figures: the Live conversations page lists items only (`src/components/handoff/LiveConversations.jsx:59`). All RPT-017 metrics could be computed from the existing rows.

### 7.8 Pipeline funnel (`server/shared/pipeline.ts`)

| Step | Calculation | Evidence |
|---|---|---|
| Opened | `PipelineEvent` opens (one per visitor per day) | `server/shared/pipeline.ts:32` |
| Conversations | Non-test conversations with at least one message | `server/shared/pipeline.ts:36-41` |
| Qualified | Conversations with any lead or callback record | `server/shared/pipeline.ts:42-44` |
| Booked, held, no-show | Callback with a start time, not cancelled; outcome set by hand | `server/shared/pipeline.ts:47-48` |
| Won, pipeline value | Marked won by hand; value is the entered deal value or the workspace average deal value | `server/shared/pipeline.ts:45-50` |
| Step conversion | Count divided by previous step, as a % | `server/shared/pipeline.ts:56-61` |

Findings: "Qualified" counts every lead, not qualified ones, so it conflicts with RPT-007's definition. Pipeline value defaults to an average the customer enters, which is an estimate and must be labelled as such under spec section 16. The cube is rebuilt from raw rows, so days older than about 90 days lose their conversation counts on the next rebuild (`server/shared/pipeline.ts:91-104` with `server/shared/retention.ts:107`).

### 7.9 Proactive messages and A/B

Per message and variant (A or B): impressions, opens, replies and leads, counted from widget events (`server/shared/proactive.ts:237-256`). The panel shows open rate as opens ÷ impressions (`src/components/proactive/ProactiveMessagesPanel.jsx:143`). No dismissals, no sample-size guard, no significance test, no link to bookings or sales.

### 7.10 Detent Memory question performance

For each enquiry question: times asked, answered, and part of a conversation with an outcome (lead, booking request, booking link or next-step link click) over 90 days (`server/shared/detent-memory.ts:46-60`, `server/shared/detent-memory.ts:90-105`). Used to adjust which questions are asked. Partly answers "qualification criteria satisfied" and "mandatory qualification steps completed".

## 8. Other audit areas from spec section 3

| Area | Finding | Evidence |
|---|---|---|
| Website visitor tracking | None beyond assistant opens and a browser `visitor_id`. UTM, referrer and click IDs are read in the browser for proactive rules only and never sent to the server | `src/lib/proactiveRuntime.js:93-101`, `src/lib/proactiveRuntime.js:163-166`, `src/lib/proactiveRuntime.js:304-306` |
| E-commerce and payments | Shopify and test store connectors, Stripe payments, provider-confirmed paid state, reconciliation exceptions (staff only) | `server/shared/commerce/connectors/`, `server/shared/commerce/orders.ts:262-289` |
| CRM integrations | None in code. No HubSpot, Salesforce or BridalLive client. Leads reach teams by email handover | `server/shared/handoff-summary.ts:1-8` |
| Customer account architecture | One workspace per customer, one `website_url`, with `allowed_origins`; no parent account grouping several workspaces | `server/schemas/Workspace.jsonc:14`, `server/schemas/Workspace.jsonc:119` |
| User permissions | Workspace owner, admins and members; staff and pilot access checked server-side | `server/shared/access.ts:1-7` |
| Scheduled processing | Daily maintenance (billing summaries, Detent Memory, retention) and job runner | `server/runtime/daily-maintenance.ts:32-38`, `server/runtime/job-runner.ts:36` |
| Data retention | Transcripts 30 days, encrypted archive up to 90 days, anonymised stubs removed 90 days after last activity | `server/shared/retention.ts:75-107`, `AGENTS.md:3` |
| Business hours | Callback calendar working hours, closed days and time zone; UK bank holidays used by commerce | `server/shared/live-handover.ts:9-11`, `server/shared/commerce/bank-holidays.ts` |
| Exports | CSV for dashboard trend, pipeline and selected leads. No Excel or PDF. `jspdf` is in `package.json` but not imported anywhere | `src/components/TelemetryDashboard.jsx:75`, `server/shared/pipeline.ts:80-84`, `src/components/leads/LeadsInbox.jsx:43`, `package.json` |
| Existing tests | Reporting modules have unit tests: telemetry, responsiveness, usage hits, billing, unified leads, Detent Memory, handover | `tests/server/responsiveness.test.ts`, `tests/server/usage-hits.test.ts`, `tests/server/billing.test.ts`, `tests/server/telemetry-capacity.test.ts` |

## 9. What this means for build seven

1. Keep and reuse: billing daily summaries, responsiveness, usage hits, conversation analysis, pipeline cube, proactive stats, `LiveHandover`, `ConversationAuditEvent`, commerce reconciliation, and the existing CSV pattern.
2. Fix definitions before building on them: dashboard "Engagement rate", pipeline "Qualified", and the inclusion of test conversations in dashboard counts. Changing a shown figure is a released-behaviour change, so it needs Paul's approval and should wait until TDR's first days are over (see `GAP-AND-ARCHITECTURE.md`).
3. The retention design means durable daily aggregates are needed before any report can show more than 90 days, a previous-year comparison or a rolling 12 months.

Counts of Met, Partial and Missing per metric are in `TRACEABILITY.csv` and summarised in `PHASE0-SUMMARY.md`.
