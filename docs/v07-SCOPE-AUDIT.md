# Detent Engage v0.7: scope audit for first customer go-live

| | |
|---|---|
| Date | 07/12/2026 |
| Build audited | branch `claude/v07-cloud-base` at `cb043be` (merge of wip/v07-e2e-book into wip/v07-int) |
| Customer | UK bridal retailer. Load Wednesday 09/12/2026, customer testing from Thursday 10/12/2026 |
| Method | Read-only code review of backend, Detent staff console, customer Command Centre (portal) and visitor widget, plus test runs. No product code changed |
| Bar | "Take the customer's best seller and make that seller into a chatbot to engage with visitors about the service", with conversation quality, speed and personality preserved through flows, knowledge and the customer's style |

## Verdict

Not ready for customer testing on 10/12 as built. The Live engine itself is sound (one OpenAI Realtime model for typed chat and voice, approved-knowledge lookups, a figures audit, a working kill switch and correct billing arithmetic). But four of the things that make it "the best seller" or keep it safe do not reach Live:

1. The customer's persona, instructions, tone and sector rules are not passed to Live at all.
2. Visitor facts reach the Live prompt as the literal text `[object Object]`, so Live re-asks.
3. No safety guard runs on Live voice.
4. Appointment bookings cannot go into Outlook: live calendar booking is switched off in code.

The 500 messages a day default will also stop a busy retailer's assistant with a hard 429.

## Test evidence

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm build` | OK (chunk size warning only) |
| `pnpm test:workflows` | All suites pass (kill switch 15, calendar 39, spec v3.1 console 202, and others) |
| `pnpm test` (951 tests) | 940 pass, 1 fail, 10 cancelled |
| Failure | `kill.test.ts` "C1 Detent per-customer switch replaces Pause assistant..." is flaky: 1 failure in 3 isolated runs. Two kill switch audit writes in the same millisecond come back out of order because `kill-switch-admin.ts` calls `recordStaffAudit` directly and skips the spacing `auditStaff` adds (`server/shared/staff-governance.ts:98-104`) |
| Cancelled | `mode-switch.test.ts` (4, deterministic: "Promise resolution is still pending"), `answer-streaming.test.ts` (2), and four voice client tests (`voice-clip-player`, ElevenLabs interruption). All are on the older voice or streaming paths, not Live |
| Gaps in tests | No test for Live voice booking or callback, Outlook (Graph) reservation, form-sent awareness in Live, "booking off never shows times", handover email content to a member address, or `factsContext` reaching the Live prompt (`tests/server/live-engine.test.ts:17` passes a string, which hides the bug in requirement 4) |

## How Live is wired (for reading the evidence)

- Live typed chat: `server/functions/chatWithAgent/entry.ts:274-281` hands every turn to `liveChatTurn` (`server/shared/live-chat.ts:127`).
- Live voice: `openLiveBrainSession` (`server/runtime/live-voice.ts:298`) opens a WebRTC call straight to OpenAI Realtime (`server/runtime/live-brain-voice.ts:21-38`).
- Both build the system prompt with `buildInstructions` (`server/shared/live-brain.ts:82-109`) and use the same four tools: `search_knowledge`, `conversation_guidance`, `record_details`, `booking_options` (`live-brain.ts:111-121`).
- `server/functions/visitorLive/entry.ts` only handles the `open` event and handover polling.

## Requirement-by-requirement

Surfaces: **B** backend, **S** Detent staff console, **C** customer Command Centre (portal), **W** visitor website widget.

### 1. Persona, tone, instructions and sector style reach Live text and voice

- **Status:** missing
- **Risk:** blocker
- **Surfaces:** B, C (and W, through behaviour)
- **Evidence:**
  - `buildInstructions` reads only `workspace.business_name` (`server/shared/live-brain.ts:84`). Everything else in the prompt is fixed text plus:
    - adopted guidance (`:102`)
    - core knowledge (`:103`)
    - approved answers (`:104`)
    - example exchanges (`:105`)
    - booking method (`:106`)
  - These fields are never read on Live:
    - `agent_instructions`
    - `sector`, the sector persona template and `sector_script`
    - `assistant_behaviour.tone` and `tone`
    - the customer's "unsupported question" wording
  - The builder that turns them into prompt text, `profileGuidance` (`server/shared/persona.ts:165-185`), is used only by the old path (`chatWithAgent/entry.ts:395`).
  - Probe: building Live instructions with `agent_instructions`, `sector:'retail'` and `tone:'playful'` produced a prompt containing none of them.
  - Platform guardrails (sentence limit, negative prompts, response policy) are loaded at `chatWithAgent/entry.ts:184` but never passed to Live.
  - On voice, assistant behaviour is used only for the greeting (`server/runtime/live-voice.ts:309,360`).
  - The portal "Style and boundaries", sector and script controls (`src/components/agent/AgentInstructionsPanel.jsx:51,91`) save fields Live ignores. A customer who writes "never discuss competitors' prices" sees it saved and not applied.
  - Tone only reaches Live indirectly: the Conversation Web "Tone" box feeds generated example conversations (`server/shared/conversation-generator.ts:21`), which reach Live as examples.

### 2. Best-seller capture from the customer's material

- **Status:** missing (a shallow substitute exists)
- **Risk:** high. This is the headline promise in Paul's bar.
- **Surfaces:** B, C, S
- **Evidence:**
  - No code anywhere for best seller, top performer, style extraction or persona capture.
  - What exists:
    - Transcript import labels business and visitor speakers (`server/shared/transcript-import.ts:91`) and attaches business replies as step examples (`:197-199`).
    - Live then takes only the first reply per step, up to 12 steps, cut to 240 characters with every figure replaced (`server/shared/live-brain.ts:31,48-57`).
    - This happens only when the Conversation Web is published (`live-chat.ts:42`).
    - Script-like uploads are excluded from knowledge (`live-brain.ts:68,138`). That is correct for facts, but it means nothing else learns from them.
  - No way to choose a particular salesperson's transcripts.
  - No summary of their approach, phrasing, objection handling or closing.
  - No portal or staff screen for any of this.

### 3. Safety guards run on Live voice as well as text

- **Status:** contradicted. Text is mostly guarded; voice is not guarded at all.
- **Risk:** blocker
- **Surfaces:** B, W
- **Evidence, text:**
  - Card scrub runs before Live (`chatWithAgent/entry.ts:90`).
  - So do safeguarding, policy and stop handling (`:167-168`).
  - The prompt-injection check `suspiciousQuestion` (`:300`) sits after the Live return, so it never runs on Live text.
- **Evidence, voice:**
  - Realtime turn detection uses `create_response:true` (`server/runtime/live-brain-voice.ts:15-16`), so the model answers the moment the visitor stops speaking. The server only sees transcripts afterwards and cannot stop speech before it plays.
  - The visitor transcript is saved raw with no card scrub (`server/runtime/live-voice.ts:329`). Only `record_details` values are scrubbed (`live-chat.ts:78`).
  - None of these exist on voice:
    - `guardDecision`
    - the safeguarding reply
    - sector policy refusal
    - stop handling
  - Model output is never checked before it is spoken. `auditReply` is an after-the-fact figures check (`live-brain-voice.ts:55`).
  - The comment at `server/shared/visitor-guard.ts:1-2` says voice goes through the same guard. `chatWithAgent/entry.ts:273-274` shows it does not.

### 4. Visitor facts kept across Live turns and channels; nothing re-asked

- **Status:** contradicted (stored, but not supplied to Live)
- **Risk:** blocker
- **Surfaces:** B, W
- **Evidence:**
  - **Defect, verified:**
    - `factsContext` returns an object (`server/shared/conversation-state.ts:197-202`).
    - `buildInstructions` passes it through `clean(known,1200)`, which calls `String()`.
    - The prompt therefore reads "WHAT THIS VISITOR HAS ALREADY TOLD YOU IN THIS CONVERSATION: [object Object]".
    - Affected places: Live text (`live-chat.ts:140`), voice start (`runtime/live-voice.ts:315`) and the voice refresh after each saved fact (`:343`).
    - The unit test passes a string, so it does not catch this.
  - `factsContext` also drops every `contact.*` fact (`conversation-state.ts:199`). Name, email and phone therefore never reach Live, and voice, which is told to collect them (`server/shared/form-details.ts:71`), will ask again.
  - On Live text, booking preferences and declined-contact facts from the old state operations are not committed, because `stateOps` is not passed to `liveChatTurn` (`chatWithAgent/entry.ts:179-183,278`).
  - **Text to voice:** the voice session gets no conversation history, only the broken facts block and a greeting (`runtime/live-voice.ts:308-315`).
  - **Voice to text within 3 minutes:** the cached text session does not replay the voice turns (`server/shared/live-text.ts:7,45-53`).
  - Facts are stored correctly: `record_details` goes to `recordFacts` (`live-chat.ts:76-85`) and is persisted (`:120-125`).

### 5. Bookings and callbacks save from Live text and voice; calendar booking into Outlook

- **Status:** partly met. Callbacks are met. Appointments into Outlook are missing.
- **Risk:** blocker for appointments, medium for callbacks
- **Surfaces:** B, W, C
- **Evidence:**
  - **Appointments are switched off in code:**
    - `LIVE_BOOKING_IMPLEMENTED = false` (`server/shared/calendar.ts:9`).
    - Calendar readiness never reports a live calendar (`calendar.ts:307`).
    - `bookingMethod` falls back to `callback_request` (`server/shared/booking-method.ts:23`).
    - `calendarBooking` returns 503 (`server/functions/calendarBooking/entry.ts:47`).
    - `manageCalendar` blocks commit, reschedule and cancel (`entry.ts:300`).
  - **What happens to an appointment from Live:** it becomes a LeadRequest marked "No calendar appointment was created" (`server/functions/manageLeadRequest/entry.ts:63-85`). Calendar-backed appointments only work for the internal calendar through the old voice form (`server/shared/callback-service.ts:29`), and Live never sets `voice_form`.
  - **Callbacks reach Outlook:** Graph `POST /me/events` as a private "Callback reservation", in UTC, with a `transactionId` for safe retries (`server/shared/callback-calendar.ts:58-62`). Not tested against real Graph.
  - **Honest confirmation:** the server only reports "scheduled" once the reservation is verified (`callback-service.ts:18,78`). But the Live prompt has no "never say you are booked unless confirmed" rule (`live-brain.ts:82-101`); the old voice path had one (`server/shared/live-voice.ts:13,18`).
  - **When Outlook fails:**
    - The request becomes "Needs follow-up" (`callback-service.ts:90-94`).
    - Recovery is a manual staff action only (`manageCallbacks/entry.ts:90`).
    - No scheduled reconciliation.
  - **Voice:** Live voice opens the same forms (`runtime/live-voice.ts:338-341`), but tapping the form stops the voice call (`src/components/widget/WidgetChat.jsx:523,525`). Voice alone cannot finish a booking. No voice booking test.
  - **Text:** proven by `tests/server/e2e-booking.test.ts` (2/2), on the internal calendar only.

### 6. Booking off: enquiry form, never times; form-aware behaviour

- **Status:** partly met in text; contradicted in voice
- **Risk:** high
- **Surfaces:** B, W
- **Evidence:**
  - **"Booking off" is the "Collect details for my team" method** (`src/components/bd/BdHandoffSettings.jsx:10`). There is no separate switch.
  - **Times are still offered when booking is off:**
    - A visitor who says "call me" gets `BdCallbackForm`, which loads calendar times (`live-chat.ts:94`, `BdCallbackForm.jsx:14,30`; e2e test 2).
    - `CALLBACK_WORDS` also matches "call me Jane" (`live-chat.ts:24`).
  - **Text, met:**
    - Typed chat never asks for name, email or phone (`contactRule`, `form-details.ts:69-73`).
    - Questions are removed from the reply by `formReply` (`live-chat.ts:150-154`).
    - Typed details are prefilled into the form.
  - **Encourages completion: weak.** The form line is said once and then suppressed (`alreadySaid`, `live-chat.ts:151`). There is no later nudge.
  - **Knows when it was sent:**
    - Text infers it only from history ("Reviewed callback request", `manageLeadRequest/entry.ts:95`) and from `formShown` going false (`live-chat.ts:47`). There is no explicit event.
    - Voice is never told: `session.update` fires only when a fact is learned (`runtime/live-voice.ts:341-343`).
  - **Voice, contradicted:** Live voice is told to ask for name, email and phone one at a time while the form is on screen (`live-chat.ts:98-99`, `form-details.ts:71`). There is no post-filter on voice.

### 7. Handover to the business by email

- **Status:** partly met. Stored and visible: met. Email content: contradicted. Confirmed addresses: missing.
- **Risk:** high
- **Surfaces:** B, C, S, email
- **Evidence:**
  - **Stored and visible:**
    - LeadRequest and CallbackRequest rows carry `team_handover` and the qualification outcome (`server/shared/team-handover.ts:33-43`, `server/shared/handoff-summary.ts:33`).
    - The portal lead view shows the handover and the full conversation (`src/components/leads/LeadDetail.jsx:99,122-133`).
  - **Email:**
    - `handoffSummaryText` (`handoff-summary.ts:15-25`) is a fixed template with:
      - route
      - action
      - time
      - visitor first name only
      - "why this route"
      - known answers
    - It deliberately excludes contact details and the conversation: "Contact details and the conversation are in Leads. Sign in to see them".
    - Test `masterreq.test.ts:152` "LEAD-05: the expert gets one approved summary without contact details" locks this in.
    - This is the opposite of the requirement: the team must log in to act.
    - It is not a human-like brief.
  - **Recipients:**
    - Chosen in this order: assigned member, `owner_host`, `workspace.handoff_email`, then the owner (`handoff-summary.ts:11-13`).
    - The only check is a format regex.
    - No confirmation or verification of handover addresses.
    - No portal control sets `handoff_email`.
  - **A failed send** is recorded as `failed` with no retry and no staff alert (`handoff-summary.ts:44-46`).
  - **Help:** no article covers handover emails.

### 8. Conversation flows like a Visio workflow, with instant replies that return to their place

- **Status:** partly met
- **Risk:** high
- **Surfaces:** B, C, S
- **Evidence:**
  - **Designer:** draggable boxes and conditional arrows (`src/components/bd/ConversationFlowDesigner.jsx:8-12,118`). There are no typed shapes (start, question, response, decision, outcome):
    - A step is generic.
    - "Start" is a route's entry.
    - "Decision" is an edge condition.
    - "Outcome" is a booking flag.
  - The Visio-style designer is an in-flight stream.
  - **On Live the flow is advisory:**
    - It is reached only through the `conversation_guidance` tool, which the prompt asks Live to call "at the start of a new topic" (`live-brain.ts:94`; `live-chat.ts:59-75`).
    - Nothing forces Live to follow the steps.
    - The old engine's route stack (`suspendRoute`/`resumeRoute`, `chatWithAgent/entry.ts:622-623`) does not run on Live.
  - **Instant replies, text:**
    - Answer-first runs before Live (`chatWithAgent/entry.ts:236-250`).
    - A reply linked to a step pushes the previous route onto the stack (`:245-247`), but Live never pops it, so the visitor does not return.
    - An unlinked reply leaves the position alone, which works (`spec31-answer-first.test.ts:149`).
  - **Instant replies, voice:** they exist only as prompt text (`live-brain.ts:104`). There is no deterministic instant answer and no position update.

### 9. Upload status is honest

- **Status:** partly met
- **Risk:** medium
- **Surfaces:** C, S
- **Evidence:**
  - **Correct:**
    - "Upload received. It is being read now; progress shows under Uploads." (`src/components/knowledge/AddKnowledgeDialog.jsx:142`).
    - The upload panel polls every 2 seconds and shows each stage (`UploadJobs.jsx:10-11,29`).
    - Text and website imports finish before replying.
  - **Misleading:**
    1. `KnowledgePanel.jsx:13` shows "Awaiting approval" for a source still `processing` (background jobs create sources as `processing`, `server/shared/knowledge.ts:295`).
    2. `AddKnowledgeDialog.jsx:257` says "added for review" for a queued file when another file in the batch failed.
    3. `UploadAndGoPanel.jsx:95-96` says "Personal details were removed." after a poll timeout, when the work is not finished.
  - Honest upload status is an in-flight stream.

### 10. Multi-tenant at scale with strict isolation

- **Status:** partly met. Isolation is sound; capacity is not.
- **Risk:** blocker (message limits), high (voice capacity, indexes)
- **Surfaces:** B, S
- **Evidence, isolation:**
  - Visitor paths check the conversation belongs to the workspace and check the session token (`visitorLive/entry.ts:16`, `chatWithAgent/entry.ts:125`).
  - Answer and speech caches are keyed by workspace (`server/shared/answer-cache.ts:105`).
  - Live text sessions are keyed by a random conversation id only (`live-text.ts:12`). Acceptable, but add the tenant.
- **Evidence, capacity:**
  - Per-customer limits: 20 messages a minute and 500 a day by default, at most 1,000 a day (`server/shared/chat-admission.ts:13,16`). A second copy of the limits sits in `converseWithAgent/entry.ts:159`.
  - 60 messages per conversation (`chatWithAgent/entry.ts:135`).
  - Voice: 30 concurrent calls for the whole platform (maximum 200) and 2 per customer (maximum 10) (`server/shared/voice-capacity.ts:4-10`).
    - Every voice start queues on one global lock (`runtime/live-voice.ts:99`).
    - That lock covers an unindexed `JSON_VALUE ... LIKE` scan of `ProcessLease` (`:105-109`).
  - No cap on Live text Realtime sockets: one per typed conversation, held for 3 minutes, per process (`live-text.ts:7,12,47`).
  - **SQL Server indexes (to confirm with query plans):**
    - Tenant filters compile to `JSON_VALUE([data],'$.workspace_id')` with an `nvarchar(max)` parameter (`server/runtime/sql-filter.ts:11`, `store.ts:15`).
    - The indexed computed column is `CONVERT(nvarchar(254),...)` (`database/.../001-initial.sql:63`).
    - So most tenant reads probably scan the whole table.
  - Staff console reads stop at 1,000 workspaces with no warning (`manageBilling/entry.ts:42`, `manageCustomerRecord/entry.ts:25`, `manageStaffControls/entry.ts:128`).
  - The IP rate limit of 300 a minute trusts loopback only (`server/app.ts:39,48`). If the reverse proxy is not local, every visitor shares one bucket.
  - The pool is 20 connections per process (`store.ts:12`).

### 11. Billing

- **Status:** partly met
- **Risk:** high (cost gaps), low for customer charges
- **Surfaces:** B, C, S
- **Evidence:**
  - **(a) Rounding: met.** One unit per reply, and voice minutes are `Math.ceil` per call (`server/shared/billing.ts:77,197`). Test "P1 and P2: replies and voice minutes".
  - **(b) £3 cap with no hard stop: met.**
    - `DEFAULT_CAP_AMOUNTS` GBP 3 at overage rates, shared by text and voice (`billing.ts:121,144-166`).
    - The cap only limits the value charged; nothing is refused.
    - The portal and staff console agree (`UsageAllowance.jsx:64`, `AdminPlans.jsx:38`).
    - Test "conversation cap: £3.00 on Tier 1...".
  - **(c) Not billed: met.**
    - `billableReply` (`billing.ts:97-106`) excludes staff-typed handover messages (`author_kind:'person'`, `live-handover.ts:247`), the Live failure line and safeguarding replies.
    - Test `commercial.test.ts` "only replies the assistant generated...".
  - **Gaps:**
    - Live voice minutes are written only when the call closes (`runtime/live-voice.ts:350`). A process crash leaves an open record with 0 seconds, billed as 0 minutes, with no reconciliation.
    - Live text creates no provider usage record (`live-text.ts`, `live-chat.ts:145`). Customer reply counts are right, because they come from messages, but Live text cost is missing from cost and margin.
    - The `gpt-realtime-2` voice rate is unpriced until staff add it (`tests/server/cost.test.ts:41`).

### 12. Staff console

- **Status:** partly met
- **Risk:** high (roles and audit coverage), medium (resets, export)
- **Surfaces:** S

| Item | Status | Evidence |
|---|---|---|
| Plans and billing per customer | Partly | Plans, prices and cap are editable and audited (`manageBilling/entry.ts:32-40,74-85`). Any administrator can edit them; the rule that only owners "edit plans and prices" and "approve discounts" (`staff-governance.ts:57`) is not enforced. Audit stores the whole subscription without `redact()` |
| Company record | Met | `manageCustomerRecord/entry.ts:21-40`, revision-checked and audited |
| Notes and timeline | Met | Add, edit and pin notes; timeline from audit and lifecycle events |
| Hash-chained staff audit | Partly | The chain is real: previous hash plus canonical event (`staff-audit.ts:7-8`), written under a lock, and verifiable (`:36-44`, `manageStaffAudit/entry.ts:32-36`). Not audited: customer creation in `adminConsole` (`:79-86`), onboarding creation and activation (`manageCustomerOnboarding/entry.ts:32,60`), `smtpAdmin`, guidance retirement, and staff reading conversations (`adminConsole:61`, `manageConversationArchive`). No labels for `kill_switch.*`, `plan.*`, `billing.*` or `detent_actions.*`. The flaky ordering test above |
| Owner and administrator roles | Partly | Defined at `staff-governance.ts:53-74`. Enforced for staff management, archive and export. Not enforced for plans, the platform kill switch (`manageAssistantSwitch:114-115`), or commerce opt-in. A missing `staff_role` reads as owner (`:62`), so every existing admin is an owner. Several functions check `role==='admin'` instead of `requireStaffRole` |
| Customer user controls | Partly | Invite, deactivate, reactivate, role change, remove and owner transfer are all audited (`manageWorkspaceUsers`). Staff-triggered password or session reset is missing |
| GDPR export | Partly | Owner-only, reason required, audited, expires after 24 hours (`manageCustomerExport:18-49`). Exports the whole tenant, not one data subject. Leaves out visitor memory, live handovers and charges (`customer-export.ts:20-35`). No per-visitor subject access or erasure |
| Kill switch, audited | Met with gaps | See 13 |

### 13. Kill switch: the widget disappears when off

- **Status:** met, with small gaps
- **Risk:** low
- **Surfaces:** B, S, C, W
- **Evidence:**
  - **Switches:** three switches (`server/shared/kill-switch.ts:49-58`), each audited (`kill-switch-admin.ts:145-183`).
  - **Widget:** `getWidgetConfig` returns `{status:'off'}` (`getWidgetConfig/entry.ts:21`). The config is cached for 20 seconds and the embed re-checks every 20 seconds (`kill-switch.ts:20-21`).
  - **Visitor endpoints:** gated (`app.ts:83-84`).
  - **Live voice calls in progress:** swept every 2 seconds and closed with a short line (`runtime/live-voice.ts:64-74`).
  - **Tests:** `kill.test.ts` and `tests/kill-switch-browser.mjs`; the workflow suite passes 15 checks.
  - **Gaps:**
    - `visitorLive` is not in `VISITOR_FUNCTIONS` (`kill-switch.ts:80`).
    - `manageLiveHandover` does not check the switch, so staff typing still reaches a visitor while the assistant is off. Live handover is off for day one, so this is low.
    - If the gate itself throws, the request falls through to the handler's own check.

### 14. Help articles exist and are accurate

- **Status:** partly met
- **Risk:** medium
- **Surfaces:** C, S (Ask Detent)
- **Evidence:**
  - 134 articles in `server/content/engage-help.json`, all reviewed 27/11 to 07/12/2026.
  - **Missing:**
    - handover and enquiry notification emails
    - the enquiry form on its own
    - how instant replies interact with flows on Live
    - the 15-minute voice limit
    - the 60-message conversation limit
  - **Inaccurate:**
    - Article `how-the-assistant-replies` says the assistant "follows your conversation flows", but on Live it is model-led.
    - The limits article (`engage-help.json:608`) documents 20 a minute and 500 a day and says visitors see "a short message asking them to wait". The code returns "This assistant has reached its current usage limit. Please contact the team." (`chatWithAgent/entry.ts:120`).
  - **Switched-off features documented with no gating** (`help-library.ts` does no capability filtering):
    - `shop-*` (6 articles, including Stripe)
    - `detent-actions*` (4)
    - `proactive-messages`
    - `live-handover`
    - `navigation`
  - **Possibly stale:** Dev-only Bridal and ElevenLabs comparison articles.

### 15. No em dashes in user-facing text; UK English

- **Status:** partly met
- **Risk:** low to medium (some are in the visitor widget)
- **Surfaces:** W, C, S
- **Evidence:**
  - **Em dashes:**
    - 0 in help, emails, `public/` and server functions.
    - About 21 prose em dashes in `src`; the other 20 are "no value" placeholders.
  - **Visitor-facing em dashes:**
    - `WidgetChat.jsx:372` "Listening [em dash] speak, then pause"
    - `BdCallbackForm.jsx:30` "None of these suit me [em dash] ask the team..."
    - `BdBookingStatus.jsx:4-5`
  - **Portal em dashes:**
    - `AddKnowledgeDialog.jsx:70,143,174`
    - `LeadAnswers.jsx:16`
    - `WebsiteManager.jsx:28`
    - `LearningPanel.jsx:156,178`
    - `SmtpSettings.jsx:56,60`
    - `ConversationWebPanel.jsx:100`
    - `QuestionImport.jsx:22`
  - **US spellings:**
    - "authorizes" (`HostConnectionCard.jsx:44`)
    - "authorize" (`engage-help.json:496`)
    - "Unauthorized" in 6 API error responses
  - Everything else uses UK forms.

### 16. Known contradictions with "no hard limit"

- **Status:** contradicted
- **Risk:** blocker (daily messages), high (voice cut-off, 60-message cap)
- **Surfaces:** B, W, S, help
- **15-minute Live voice cut-off:**
  - Set at `LIVE_VOICE_MAX_MS=15*60*1000` (`server/shared/live-voice.ts:4`). It is a hard stop.
  - The server closes the call (`runtime/live-voice.ts:284,362`). The client has its own timer (`src/lib/liveVoice.js:63,194`); one client path defaults to 900,000 ms and another to 300,000 ms (5 minutes).
  - There is no warning before the cut. The visitor hears it end mid-sentence and then sees "Voice has reached its session limit...".
  - Nothing in help mentions it. Speech Engine voice uses the same limit (`runtime/speech-engine.ts:221`).
- **500 messages a day:**
  - Set at `chat-admission.ts:13`. Staff can change it only within 1 to 1,000 (`manageStaffControls/entry.ts:37,40`; `StaffControlsPanel.jsx:9` "Default 500").
  - A second copy sits in `converseWithAgent/entry.ts:159`.
  - It is a hard HTTP 429.
  - The charges page says alerts "never stop your assistant" (`ChargesPage.jsx:32`). These limits do stop it.
- **Also a hard stop:**
  - 60 messages per conversation (`chatWithAgent/entry.ts:135`). Voice turns add 2 each and are not checked against it.
  - 20 messages a minute per customer.

## Top 15 gaps, ranked

| # | Gap | Req | Risk | Fix needed |
|---|---|---|---|---|
| 1 | Customer persona, instructions, tone, sector style and boundaries never reach Live text or voice (`live-brain.ts:84`; `persona.ts:165-185` used only by the old path) | 1 | Blocker | Pass `profileGuidance` and platform guardrails into `buildInstructions` for both channels |
| 2 | Visitor facts reach the Live prompt as `[object Object]` and contact facts are dropped, so Live re-asks (`conversation-state.ts:197-202` with `live-brain.ts:107`) | 4 | Blocker | Format facts as text, include contact facts, and fix the test so it uses `factsContext` |
| 3 | No safety guard on Live voice: no safeguarding, policy refusal or stop handling, no card scrub on saved transcripts, and the model speaks before any check (`live-brain-voice.ts:15-16`, `runtime/live-voice.ts:329`) | 3 | Blocker | Run the guard on each voice transcript, scrub before saving, and put safeguarding and policy rules in the voice prompt. Consider `create_response:false` with a server gate |
| 4 | Appointment booking into Outlook is switched off (`calendar.ts:9` `LIVE_BOOKING_IMPLEMENTED=false`). Appointments become leads with no diary entry | 5 | Blocker | Decide for 10/12: either finish and test Graph appointments, or launch with callbacks only and tell the customer |
| 5 | Per-customer 500 a day and 20 a minute hard limits (two copies), plus 60 messages per conversation, all hard 429s, against "no hard limit" | 10, 16 | Blocker | Raise or remove for the first customer; turn limits into alerts and abuse controls; align help |
| 6 | Best-seller capture does not exist. Tone transfer is the first example reply per step, 240 characters, figures removed | 2 | High | Build style capture from the chosen salesperson's transcripts into a persona block for Live |
| 7 | 15-minute voice hard cut-off with no warning; the client timer is 5 minutes on one path | 16 | High | Warn before the end and hand over gracefully, or lift the limit; make client and server agree; document it |
| 8 | Handover email excludes contact details and conversation (locked in by test LEAD-05); fixed template, not a brief; no confirmed-address flow; no retry on failure | 7 | High | New email with brief, details and transcript; verify addresses; retry and alert; add a help article |
| 9 | Voice asks for name, email and phone while the form is on screen; times shown when booking is "off" ("call me" opens the slot form); Live is never told the form was sent | 6 | High | Use the same contact rule for voice when a form is shown; never use the slot form under `callback_request`; send a form-sent event into the Live session |
| 10 | Switched-off features visible to the customer: menu items "Proactive messages", "Live conversations", "Detent Actions", "Shop and payments" (`workspaceNavigation.js:11,14,31,36`). Customer-enabled Detent Actions inject tools into Live; customer can turn on live handover | Leak | High | Add a platform day-one flag that hides these menus, help articles and Live tools |
| 11 | Flows are advisory on Live (model calls `conversation_guidance` if it chooses); instant replies linked to a step never return the visitor to their route; no instant replies on voice | 8 | High | Inject the current step into each turn rather than relying on a tool call; pop the route stack after an instant reply |
| 12 | Voice capacity: 30 calls for the platform and 2 per customer, behind one global lock and an unindexed lease scan; no cap on Live text sockets; tenant indexes probably not used on SQL Server | 10 | High | Raise caps, index leases, cap or pool text sockets, and check query plans on SQL Server before scale |
| 13 | Staff roles: any administrator can edit plans and prices and switch off the whole platform; missing `staff_role` reads as owner; several staff actions unaudited | 12 | High | Enforce `requireStaffRole('owner')` on those actions; default missing roles to administrator; audit the missing actions |
| 14 | Billing and cost data gaps: Live voice minutes lost on a process crash (billed as 0); Live text has no provider cost record; realtime rate unpriced | 11 | High | Write call seconds periodically, reconcile open records, record Live text usage, seed rates |
| 15 | Prompt injection check never runs on Live text; no "never say booked unless confirmed" rule in the Live prompt; upload "Awaiting approval" shown while still processing | 3, 5, 9 | Medium | Move `suspiciousQuestion` before Live; add a booking-claim rule; fix `KnowledgePanel.jsx:13` and the two other misleading strings |

Not in the top 15:
- GDPR export is tenant-wide only (no subject access or erasure per visitor).
- No staff-triggered user reset.
- About 21 em dashes, including 4 in the widget.
- Help gaps and help for switched-off features.
- Flaky audit ordering test.
- `visitorLive` outside the kill switch gate.

## Conversation quality, speed and personality risks in the code

- **Personality is thin by construction.**
  - The only personality on Live is one fixed paragraph ("warm, knowledgeable", "congratulate them warmly", `live-brain.ts:85-89`), the business name, and up to 12 example replies of 240 characters with figures masked.
  - Every bridal customer will sound the same until item 1 is fixed.
- **Prompt size:**
  - The fixed text is about 3.9k characters for voice and 4.1k for text.
  - Variable blocks:
    - core knowledge, up to 14,000 (`live-brain.ts:65`)
    - approved answers, up to 40 at about 570 each, roughly 23,000 (`:104`)
    - examples, about 6,000
    - adopted guidance, with no count limit (`:102`)
  - Worst case is roughly 45,000 to 50,000 characters, about 12,000 tokens.
  - Voice re-sends the whole prompt in a `session.update` on every turn that saves a fact (`runtime/live-voice.ts:343`). That costs money and can add latency on Realtime.
- **Model calls per turn:**
  - Text: one Realtime response plus one per tool round, capped at 4 rounds, so up to 5 calls (`live-brain.ts:26,172-192`).
  - Voice: the same pattern with no round cap (`live-brain-voice.ts:77-89`).
  - The prompt asks for `conversation_guidance` at every new topic (`:94`), which adds a full round trip on many turns.
  - `record_details` is designed to avoid a second round (good).
- **Synchronous work before Live starts (text):**
  - About 15 or more database reads and writes in `chatWithAgent/entry.ts:93-281`:
    - workspace, access, knowledge review, conversation, admission
    - message create, guard reads, guardrails, behaviour, history
    - handover config, adopted guidance, calendar, Detent Actions
  - The core pack is cached for 2 minutes (`live-core.ts:6`) and knowledge search is cached.
- **Holding lines:**
  - Eight phrases rotate before lookups (`live-brain.ts:25,91`). On text they stream through `onAnswerReady`.
  - The widget adds its own client-side holding lines (`WidgetChat.jsx:116-119,205`), so a visitor can see two fillers for one turn.
- **Timeouts:**
  - Text: 8 seconds to open a session (`live-text.ts:16`), 20 seconds per turn (`:8`), session idle closes after 3 minutes (`:7`). A reconnect costs a new socket and a history replay.
  - Voice: 20 seconds to open the call (`live-brain-voice.ts:30`); the greeting falls back after 4 seconds.
- **Canned fallbacks that flatten personality:**
  - Any Live failure or timeout: "Sorry, I can't reply just now..." (`live-chat.ts:25,141-147`).
  - Typed replies replaced by fixed form wording (`:150-154`).
  - Failed lookups: "Say you will check with the team" (`live-brain.ts:185`).
  - Guarded text turns use fixed wording (`visitor-guard.ts:42`).
- **Process-local state:**
  - Live text Realtime sockets are held in memory per process (`live-text.ts:12`). Behind a cluster, a visitor's next turn may land on another process, open a new socket and replay history, adding about 1 second or more.
- **Inconsistency between channels:**
  - Text uses unchecked approved answers (`live-chat.ts:33,140`).
  - Voice re-checks them (`runtime/live-voice.ts:313`).
  - The two channels can therefore give different answers to the same question.
- **History depth:**
  - Text history is 8 messages when not guided (`chatWithAgent/entry.ts:269`), 16 at most (`live-text.ts:9`).
  - Voice starts with no history at all.
- **No latency measured:** `docs/CRITICAL_PATH.md` states no live latency figures exist yet. The 2.5 second p95 target is unproven on Live.

## Switched-off features that still leak

| Feature | Where it leaks | Surface | Severity |
|---|---|---|---|
| Proactive messages, Live conversations, Detent Actions, Shop and payments | Portal menu for every customer, no condition (`src/lib/workspaceNavigation.js:11,14,31,36,52-53`; `WorkspaceConsole.jsx:64,81,84,87`) | C | Blocker |
| Detent Actions | Once a customer enables an action, its tools and instructions are added to Live text (`live-chat.ts:135,140`) and voice (`runtime/live-voice.ts:307,315`). No platform flag. Staff cannot set the limit to 0 (`detent-actions.ts:19,267` turns 0 into 3) | B, W | Blocker |
| Live handover | Customer can tick "Offer visitors a live handover" (`LiveConversations.jsx:86`). The assistant then offers "connect you to a person" (`chatWithAgent/entry.ts:191`; `live-handover.ts:148-155`). The setting change is not audited | C, W | Blocker |
| Live handover | "Talk to a person" button shows and opens the callback form (`WidgetChat.jsx:507-509`); the widget polls `visitorLive` for handover (`:162,413`) | W | Low (inert while off) |
| Proactive messages | Config sent with every widget config (`getWidgetConfig/entry.ts:27,39`) and runtime built into every embed (`buildSnippet.js:2,85`), so a customer-created message goes live | W | High |
| All four | Help library has no gating: `navigation` (`engage-help.json:10`), `proactive-messages` (318), `detent-actions*` (808-829), `live-handover*` (857-864), `shop-*` including Stripe (892 onwards). Ask Detent quotes them | C, S | High |
| Commerce | Shop page invites "Ask Detent if you would like to try it" (`ShopPaymentsSettings.jsx:25`) | C | Medium |
| Commerce | Any administrator, not only an owner, can opt a customer in (`manageStaffControls` FEATURES:31). Still blocked unless the environment lists `commerce_v1` (capabilities.ts:14-16) | S | Medium |
| Stripe | `@stripe/react-stripe-js` and `@stripe/stripe-js` still dependencies (`package.json:60-61`), lazy-loaded only when commerce is enabled | W | Medium (supply chain and bundle) |
| Commerce | Staff Orders section and Settings entries for actions, shop and orders (`workspaceNavigation.js:37,44`) | S | Low |

No leak found:
- The Live prompt forbids payments, orders and checkout (`live-brain.ts:98-99`).
- The onboarding wizard has no step for these features.
- Dashboard tiles show none of them.
- No environment example enables `commerce_v1`.

## Notes for the coordinator

- **In-flight streams.** Items 1 and 2 (persona and best-seller wiring), 4, 5 and 6 (Live path fixes, form awareness), 7 (handover emails), 8 (flow designer), 9 (honest upload status), 10 and 12 (scale), 3 (security) and the widget all map to streams listed as in flight. Items 4 (`[object Object]`) and 3 (voice safety) are small, specific defects and should not wait for a larger stream.
- **Commit rules.** This report was committed without a version tag, as instructed for this branch, which departs from `docs/COMMIT_VERSIONS.md`.
