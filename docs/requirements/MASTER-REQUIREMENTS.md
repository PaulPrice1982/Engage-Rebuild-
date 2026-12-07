# Master requirements: score against the current build

Source: Detent Engage Master Requirements v1.0 (28/11/2026). Assessed 07/12/2026 on base commit `c5c8ab2` (wip/v07-base) and the v0.7 masterreq stream.

Scale: 0 absent; 1 prototype or link-out; 2 partial; 3 demonstrated end-to-end in staging; 4 production proven with monitoring; U unverified.

**No requirement scores 3 or 4.** Nothing here was run in staging, and tests alone never earn a 3. Every requirement is P0 for its enabled journey.

Owners: Tom (architecture, security, engineering verification); Tony (integrations, commercial, regulatory acceptance). Effort: S under a week, M one to three weeks, L more than three weeks.

Areas marked "in build v0.7" are being built by parallel streams (commerce: COM, PAY, POST and the OPS-03 purchases switch; kill switch, staff audit, billing and staff console). They are scored on the base code only.

## Summary

- Base build: 0: 19, 1: 22, 2: 10, U: 3
- After this stream: 0: 15, 1: 15, 2: 21, U: 3

Built in this stream (base to now): UX-06 1 to 2, LEAD-01 1 to 2, LEAD-02 1 to 2, LEAD-05 1 to 2, REG-01 1 to 2, REG-02 0 to 1, REG-03 0 to 1, REG-05 0 to 2, REG-06 1 to 2, TECH-03 1 to 2, DEV-01 1 to 2, DEV-04 1 to 2, DEV-06 0 to 2.

Run `node scripts/requirements-trace.mjs` to list the files and tests that reference each ID (DEV-01).

## Conversational experience

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| UX-01 Live voice | Native full-duplex speech where supported; opt-in microphone, mute, captions and text alternative. | 2 | 2 | server/runtime/live-voice.ts:96 (event de-duplication, live session); server/shared/turn-taking.ts:2 (interruption and backchannel rules); src/lib/liveVoice.js:97 (microphone only on explicit start) | tests/server/live-voice-engine.test.ts; tests/server/turn-taking.test.ts; tests/server/ipad-turn-taking.test.ts | No captions view for spoken replies beyond the transcript; full-duplex interruption not demonstrated in staging. | Tom | M | v0.8 |
| UX-02 Context | Maintain shared voice/text session, page context, selected products and confirmed facts; allow corrections. | 2 | 2 | server/shared/conversation-state.ts:1 (canonical facts with provenance and corrections); server/shared/mode-switch.ts:27 (voice/text switch keeps form state) | tests/server/conversation-state.test.ts; tests/server/mode-switch.test.ts | No page context or selected products (commerce stream owns basket); not shown across page navigation in staging. | Tom | M | v0.8 |
| UX-03 Natural discovery | Ask contextually relevant questions, avoid rigid scripts and acknowledge uncertainty. | 2 | 2 | server/shared/conversation-web.ts (approved journeys); server/shared/pending-question.ts | tests/server/conversation-flow.test.ts; tests/server/conversation-style.test.ts | The 30-journey blind comparison with a human and a live voice benchmark has not been run. | Tom | L | v0.9 |
| UX-04 Accessible UI | Keyboard, screen reader, focus, contrast, captions, mobile layout and reduced motion; WCAG 2.2 AA target. | U | U | src/components/widget/WidgetChat.jsx:400 (labelled controls) | tests/ui-baseline.mjs | No independent WCAG 2.2 AA audit; reduced-motion handling and screen reader journeys not verified. | Tom | M | v0.8 |
| UX-05 Visual commerce | Show grounded product cards, variants, prices and editable basket in conversation. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No product cards, variants or basket in the base build. | Tony | L | v0.7 |
| UX-06 User control | Disclose AI, offer human option, stop on request; no unsolicited microphone activation. | 1 | 2 | src/components/widget/WidgetChat.jsx:76 (Talk to a person: callback or booking form); server/shared/person-request.ts:11 visitorAskedForPerson; server/shared/visitor-safety.ts:9 stopRequest; server/shared/visitor-guard.ts:19 guardDecision; server/shared/assistant-behaviour.mjs:58 withVoiceDisclosure; server/runtime/live-voice.ts:113 (first voice line discloses AI) | tests/server/masterreq.test.ts (UX-06 tests); tests/customer-ui.mjs (UX-06 Talk to a person, microphone not auto-started) | Standard (non-live) voice has no spoken opening, so the disclosure is on screen only. Not demonstrated in staging. | Tom | S | v0.7 |

## Qualification and booking

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| LEAD-01 Intent | Identify service, urgency, location, scope, timing, budget where relevant; avoid unnecessary sensitive data. | 1 | 2 | server/shared/qualification-criteria.ts:52 evaluateQualification (routes ready, research, urgent, safe escalation); src/components/bd/QualificationCriteria.jsx | tests/server/masterreq.test.ts (LEAD-01 routes) | Route wording is fixed per route; tenant-specific route actions and staging demonstration outstanding. | Tony | S | v0.7 |
| LEAD-02 Qualification | Tenant-configured criteria with explainable outcome; no invented answers or discriminatory proxies. | 1 | 2 | server/shared/qualification-criteria.ts:31 normaliseCriteria (protected characteristics rejected); server/shared/handoff-summary.ts:28 qualifyHandoff (explainable outcome stored) | tests/server/masterreq.test.ts (LEAD-02 unknown and declined) | Discriminatory-proxy check is a key list, not a review of question wording. | Tony | S | v0.7 |
| LEAD-03 Calendar | Query live availability, timezone, duration, skills and routing; confirm slot and contact details. | 2 | 2 | server/shared/callback-calendar.ts:39 (Google free/busy); server/shared/callback-service.ts:32 (idempotency key, book once); server/shared/internal-calendar.ts:1 | tests/server/booking-actions.test.ts; tests/server/internal-calendar.test.ts; tests/server/callback-workflow.test.ts | Provider event ID verification and competing-booking test not demonstrated against a live calendar sandbox; no skills-based routing. | Tony | M | v0.8 |
| LEAD-04 CRM | Deduplicate and write agreed contact, qualification, consent and source fields. | 1 | 1 | server/functions/manageLeadRequest/entry.ts:68 (one lead per conversation); server/shared/unified-leads.ts:1 | tests/server/unified-leads.test.ts | No external CRM connector, no queued retry or reconciliation of failed CRM writes. | Tony | L | v0.9 |
| LEAD-05 Handoff | Send approved summary to appropriate expert; offer callback or booking, not generic link. | 1 | 2 | server/shared/handover.ts processHandover (brief, contact details and transcript, once per request; product owner decision 07/12/2026); server/functions/manageCallbacks/entry.ts:107 routeHandoff; server/functions/manageLeadRequest/entry.ts:219 routeLeadHandoff; src/components/widget/BdCallbackForm.jsx (confirmed next step) | tests/server/masterreq.test.ts (LEAD-05), tests/server/handover.test.ts | Live human joining the chat is the parallel handoff stream (server/shared/live-handover.ts); real SMTP delivery of the handover email not shown in staging. | Tony | S | v0.7 |
| LEAD-06 Changes | Reschedule or cancel using verified identity and provider rules. | 1 | 1 | server/shared/callback-calendar.ts:58 (cancel provider event); server/shared/answer-warm.ts:108 (rescheduled state) | tests/server/booking-actions.test.ts | No visitor self-service reschedule or cancel with verified identity. | Tony | M | v0.8 |

## Commerce

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| COM-01 Catalogue | Read live SKU, variant, price, tax, inventory and approved descriptions from merchant. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No merchant catalogue connector in the base build. | Tony | L | v0.7 |
| COM-02 Recommendation | Ask needs and constraints; compare compatible items and explain relevant trade-offs. | 1 | 1 (in build v0.7 (commerce stream)) | server/shared/risk-check.ts:1 (no invented facts in answers) | tests/server/native-claims.test.ts | Grounding exists for answers; no product comparison. | Tony | M | v0.7 |
| COM-03 Upsell | Offer relevant alternatives, accessories and bundles with transparent price; no pressure or preselection. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No upsell or bundle offers in the base build. | Tony | M | v0.7 |
| COM-04 Cart | Create, edit, remove and change quantities in merchant cart; reconcile concurrent changes. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No merchant cart. | Tony | L | v0.7 |
| COM-05 Quote | Show total including mandatory fees, delivery and taxes, validity and applicable terms. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No quote with fees, delivery and tax. | Tony | M | v0.7 |
| COM-06 Fulfilment | Collect minimum delivery details; validate address, shipping options and stock. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No fulfilment details or address validation. | Tony | M | v0.7 |

## Payments

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| PAY-01 Payment ownership | Merchant remains seller and payment account owner. Use existing commerce/PSP integration; no Detent merchant account for customer purchases. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No PSP integration in the base build (the platform never holds a card number). | Tony | L | v0.7 |
| PAY-02 Secure instruments | Support cards, Apple Pay and Google Pay where merchant, browser and PSP permit; use provider-hosted secure fields or approved wallet UI. | 0 | 0 (in build v0.7 (commerce stream)) | server/shared/policy-packs.ts:88 containsCardNumber (card numbers refused in chat) | tests/server/masterreq.test.ts (REG-01 card refusal) | No hosted fields or wallets. Chat refuses card numbers (this stream). | Tony | L | v0.7 |
| PAY-03 Confirmation | Present final basket, amount, currency, delivery and terms; obtain explicit purchase consent and PSP authorisation. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No purchase consent step. | Tony | M | v0.7 |
| PAY-04 Authentication | Support SCA/3DS and wallet authentication; restore conversation after provider challenge. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No SCA/3DS return handling. | Tony | M | v0.7 |
| PAY-05 Idempotency | Use server transaction state, unique keys, signed webhook validation and reconciliation. | 0 | 0 (in build v0.7 (commerce stream)) | server/shared/action-attempts.ts:1 (idempotent action ledger, bookings) | tests/server/callback-workflow.test.ts | Idempotency exists for bookings only; no signed PSP webhooks. | Tony | M | v0.7 |
| PAY-06 Order completion | Confirm only from authoritative merchant order and payment state; display order ID and send merchant receipt. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No order completion. | Tony | M | v0.7 |

## After purchase

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| POST-01 Order lookup | Verify identity before exposing order details; retrieve status and tracking. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No order lookup. | Tony | M | v0.7 |
| POST-02 Returns | Explain approved returns, cancellation and statutory rights; execute permitted actions through merchant. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No returns or refunds. | Tony | M | v0.7 |
| POST-03 Payment failure | Recover from declined, cancelled or indeterminate payments without asking for card details. | 0 | 0 (in build v0.7 (commerce stream)) | None | None | No payment failure recovery. | Tony | M | v0.7 |
| POST-04 Interrupted sessions | Persist permitted state and resume safely after disconnect; expire pending consent. | 1 | 1 (in build v0.7 (commerce stream)) | server/functions/resumeConversation/entry.ts (resume conversation) | tests/server/question-selector-resume.test.ts | Conversation resumes; no payment state or consent expiry. | Tom | M | v0.7 |
| POST-05 Exceptions | Offer alternative product, appointment or human route when dependencies fail. | 1 | 1 (in build v0.7 (commerce stream)) | server/shared/progress.ts:1; src/components/widget/WidgetChat.jsx:76 (person route always offered) | tests/server/progress.test.ts | Human route exists; no alternative product or failure demonstration for commerce dependencies. | Tony | M | v0.7 |
| POST-06 Notifications | Transactional notifications via approved merchant channels; separate marketing permissions. | 1 | 1 (in build v0.7 (commerce stream)) | server/shared/appointment-mail.ts (booking confirmation email) | tests/server/callback-workflow.test.ts | Booking emails only; no transactional order notifications or separate marketing permission store. | Tony | M | v0.7 |

## Regulation

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| REG-01 Sector policies | Versioned client-approved jurisdiction, role and activity permissions enforced on server; deny by default. | 1 | 2 | server/shared/policy-packs.ts:71 workspacePack (draft pack needs recorded approver); server/shared/policy-packs.ts:94 evaluatePolicy; server/functions/manageCompliance/entry.ts:53 (409 without approver); server/shared/approved-scope.ts (approved scope gate) | tests/server/masterreq.test.ts (REG-01); tests/server/platform-guardrails.test.ts | Legal and FCA packs are DRAFT templates needing counsel and a customer compliance approver. Pattern rules, not a classifier; not shown in staging. | Tony | M | v0.7 |
| REG-02 Legal intake | SRA-regulated firm controls confidentiality, conflicts, engagement terms, costs and supervision; agent does not imply retainer accepted. | 0 | 1 | server/shared/policy-packs.ts:39 (legal-sra DRAFT: no advice, no implied retainer, urgent deadline escalates) | tests/server/masterreq.test.ts (REG-01 legal draft) | Needs SRA counsel review, firm-side conflict checks and engagement terms. Draft cannot be switched on without an approver. | Tony | L | v0.9 |
| REG-03 Financial services | FCA perimeter, Consumer Duty where applicable, fair clear not misleading communications, approved promotions and vulnerable customer support. | 0 | 1 | server/shared/policy-packs.ts:53 (fs-fca DRAFT: no personal recommendation or unapproved promotion) | tests/server/masterreq.test.ts (REG-01 FCA draft) | Needs FCA perimeter and Consumer Duty review by counsel; promotions approval workflow absent. | Tony | L | v0.9 |
| REG-04 Data protection | Document controller/processor roles, lawful basis, DPIA, notices, retention, transfers, rights and special-category handling. | 1 | 1 | server/shared/retention.ts:6 applyRetention; docs/DATA_RETENTION_AND_TELEMETRY.md | tests/server/maintenance-telemetry.test.ts | No DPIA, controller/processor record or data subject export/delete workflow evidenced. Needs counsel. | Tony | L | v0.8 |
| REG-05 Sensitive and vulnerable users | Minimise collection; safe escalation for distress, accessibility, minors or exploitation; no commercial pressure. | 0 | 2 | server/shared/visitor-safety.ts:27 safeguardingSignal; server/shared/visitor-guard.ts:37 guardTurn (no model call, no data asked, answer only) | tests/server/masterreq.test.ts (REG-05) | Keyword signals only; the scenario suite needs review by a safeguarding lead. | Tom | S | v0.7 |
| REG-06 Audit and complaints | Record policy/version, source IDs, action, reason, consent, timestamps and outcome, with redaction and role access. | 1 | 2 | server/shared/conversation-audit.ts:23 recordConversationAudit; server/shared/conversation-audit.ts:35 exportConversationAudit (redacted, no reasoning or credentials); database/012-conversation-audit.sql; src/components/admin/CompliancePanel.jsx | tests/server/masterreq.test.ts (REG-06); tests/server/dev-schema-review.test.ts | Role access is Detent staff only; customer-side export not offered. Not shown in staging. | Tom | M | v0.7 |

## Technical

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| TECH-01 Voice architecture | Compare GPT-Live delegated backend and Realtime speech-to-speech against current pipeline using WebRTC; verify account access and permitted data terms. | 1 | 1 | server/shared/model-comparison.ts:1; server/shared/live-brain.ts:20 (gpt-realtime-2 default) | tests/server/model-comparison-runner.test.ts; tests/server/live-engine.test.ts | No same-workload p50/p95 and cost comparison across architectures; account access and data terms unverified. | Tom | L | v0.8 |
| TECH-02 Concurrent retrieval | Parallel independent read-only calls; prefetch permitted catalogue context; cancel stale results after intent change. | 2 | 2 | server/shared/evidence-prefetch.ts:1 (read-only prefetch, stale discarded) | tests/server/streaming-wiring.test.ts | Catalogue prefetch belongs to the commerce stream; not shown in staging. | Tom | M | v0.8 |
| TECH-03 Latency budgets | Proposed p95 targets: acknowledgement 1s, simple answer first audio 1.5s, grounded answer first substantive audio 3s, interruption stop 300ms. | 1 | 2 | server/shared/latency-budgets.ts:22 latencyBudgets; server/shared/voice-timing.ts (simple, grounded and split samples); server/shared/responsiveness.ts:103; src/components/ResponsivenessPanel.jsx (LatencyBudgets) | tests/server/masterreq.test.ts (TECH-03); tests/server/responsiveness.test.ts | Model and tool split is available for typed turns; spoken turns split into server and network only. No staging measurements yet. | Tom | S | v0.7 |
| TECH-04 Long operations | Truthful brief progress acknowledgement, bounded timeouts, no repetitive fillers; asynchronous completion. | 2 | 2 | server/shared/progress.ts:1 (truthful progress, once, cancelled on change) | tests/server/progress.test.ts | 10 second provider delay with cancel before commit not demonstrated in staging. | Tom | M | v0.8 |
| TECH-05 Tool security | Server owns credentials, policy checks, typed schema, allowed actions and tenant binding; model proposes, server validates. | 2 | 2 | server/shared/access.ts:1 authorizeWorkspace; server/shared/platform-guardrails.mjs; server/shared/policy-packs.ts:94 (server-side policy) | tests/server/platform-guardrails.test.ts; tests/server/masterreq.test.ts (REG-01 prompt injection) | No replay protection test for tool calls; no typed tool schema for commerce actions yet. | Tom | M | v0.8 |
| TECH-06 State machine | Durable states for draft, confirmed, authorised, committed, failed and uncertain; correlate events across systems. | 1 | 1 (in build v0.7 (commerce stream)) | server/shared/action-attempts.ts:1 (recorded, settled, unknown reconciled) | tests/server/callback-workflow.test.ts | Transaction states (authorised, committed, uncertain) belong to the commerce stream. | Tom | L | v0.7 |

## Operations

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| OPS-01 Isolation | Tenant binding for every database, cache, retrieval and connector action; least privilege and MFA. | 2 | 2 | server/runtime/store.ts:35 (workspace-indexed queries); server/shared/access.ts:1 | tests/server/callback-access.test.ts; tests/sql/integration.test.ts | No MFA; independent negative testing not done. | Tom | M | v0.8 |
| OPS-02 Knowledge | Approved sources, version control, expiry, provenance and publication approval; no free web answers in regulated profiles. | 2 | 2 | server/shared/knowledge-review.ts:1 (approved chunks only); server/shared/transcript-import.ts:3 (provenance) | tests/server/knowledge-review.test.ts; tests/server/document-grounding.test.ts | Source expiry is not enforced; regulated profiles rely on the policy pack, not a separate no-web rule. | Tom | M | v0.8 |
| OPS-03 Admin | Per-tenant permissions, policy editor, approval workflow, kill switch and feature flags. | 1 | 1 (in build v0.7 (kill switch, staff audit and staff console streams; purchases switch in commerce stream)) | server/functions/manageCompliance/entry.ts:50 (policy pack activation with reason, staff only); server/shared/staff-audit.ts:1 | tests/server/staff-features.test.ts; tests/server/masterreq.test.ts (manageCompliance auth) | Kill switch, feature flags and purchases switch are being built by other streams. | Tom | M | v0.7 |
| OPS-04 Observability | Trace journey, tool timings, error rates, conversion and cost; redact sensitive content. | 2 | 2 | server/shared/telemetry.ts:18; server/shared/usage-cost.ts:1; server/shared/usage-alerts.ts:2 | tests/server/telemetry-capacity.test.ts | No alert on settlement reconciliation failure or abnormal refusal rate. | Tom | M | v0.8 |
| OPS-05 Resilience | Backups, restore drill, rate limits, load tests and incident playbooks; no unsafe fallback. | U | U | server/shared/chat-admission.ts:1 (rate limits); server/shared/voice-capacity.ts:1 | tests/server/telemetry-capacity.test.ts | Backups, restore drill, RTO/RPO and load test at five times pilot concurrency are not evidenced in this repository. | Tom | L | v0.9 |
| OPS-06 Commercial reporting | Report eligible journeys, completion, conversion, assisted order value, add-on acceptance, handoff and failure by cohort. | 1 | 1 (in build v0.7 (billing stream)) | server/shared/telemetry.ts:18 (conversion ids) | tests/server/maintenance-telemetry.test.ts | No order reconciliation or cohort reporting. | Tony | M | v0.7 |

## Development

| ID | Requirement | Base | Now | Evidence | Tests | Gap | Owner | Effort | Target |
|---|---|---|---|---|---|---|---|---|---|
| DEV-01 Traceability | AI coding agent receives requirement IDs, approved architecture, constraints and acceptance tests; link commits to IDs. | 1 | 2 | docs/requirements/master-requirements.json; scripts/requirements-trace.mjs | tests/server/masterreq.test.ts (DEV-01 trace) | Only this stream references IDs so far; other areas need IDs added to code and tests. | Tom | S | v0.7 |
| DEV-02 Review | Human technical owner reviews diffs, dependencies, permissions and generated migrations; no autonomous production deployment. | U | U | .github/workflows/build.yml | None | Branch protection and required reviews are repository settings and cannot be verified from code. | Tom | S | v0.7 |
| DEV-03 Independent verification | Separate test generation from implementation; include adversarial, contract, end-to-end and regression tests on real services or approved sandboxes. | 1 | 1 | tests/server/platform-guardrails.test.ts; tests/server/conversation-review-regressions.test.ts | tests/server/acceptance-gaps.test.ts | No mutation testing; tests are written in the same stream as the code. | Tom | L | v0.8 |
| DEV-04 Supply chain | Pin dependencies, scan secrets, licences, vulnerabilities and SBOM; isolate coding agent from live client data and production keys. | 1 | 2 | scripts/supply-chain-check.mjs (secrets, licences, audit, CycloneDX SBOM); .github/workflows/build.yml (Supply-chain checks and SBOM); scripts/export-production.mjs:17 | tests/server/masterreq.test.ts (DEV-04) | Six high production advisories (nodemailer, zod, dompurify) reported, not blocking; Hippocratic licence (react-leaflet) needs Tony review. | Tom | S | v0.7 |
| DEV-05 Release safety | Staging, canary, backwards-compatible migrations, rollback and per-tenant kill switch. | 1 | 1 | database/rollback/012-conversation-audit.sql; server/runtime/dev-schema-review.mjs | tests/server/dev-schema-review.test.ts; tests/sql/dev-upgrade.test.ts | No staging, canary or rollback drill; per-tenant kill switch in another stream. | Tom | L | v0.8 |
| DEV-06 Evidence pack | Record model/prompt version, commit, test output, known risks, sign-offs and deployment history. | 0 | 2 | scripts/release-evidence.mjs; .github/workflows/build.yml (Release evidence pack) | tests/server/masterreq.test.ts (DEV-06) | Deployment history is not yet recorded in the pack; sign-offs are manual. | Tom | S | v0.7 |

## What needs counsel or third-party sign-off

- REG-02 legal (SRA) and REG-03 financial services (FCA) packs ship as DRAFT templates. They cannot be switched on until the customer compliance approver is recorded for the exact version, and counsel must review the wording first.
- REG-04 data protection: DPIA, controller and processor roles, lawful basis and transfers.
- UX-04 independent accessibility audit; UX-03 blind comparison; OPS-05 restore drill and load test.
- DEV-02 branch protection is a repository setting outside the code.
