# Detent Engage BD and booking implementation status

26 October 2026. Reference: Detent_Engage_BD_Booking_Storyboards.docx.

## Available for review
BD setup, editable starter bank, draft/publish/history/rollback, server question selection, evidence-backed answers, advisory scoring, inline callback contact/review form, Leads list/detail, separate stages and callback states, and Microsoft 365 Calendar configuration screens. Existing knowledge discovery/approval and supported login are reused.

New customer question banks remain drafts until a customer administrator publishes them. Existing published sessions keep their version, including retired question records.

## Live booking is not ready
LIVE_BOOKING_IMPLEMENTED is deliberately false. Public appointment actions and staff commit/reschedule/cancel cannot run. Calendar readiness always reports callback-request mode. This flag must not simply be switched on after configuring a connector.

The generated Outlook adapter is a scaffold. It uses a host-published snapshot and the signed-in host's connector token, so it cannot satisfy immediate server-side free/busy rechecks or unattended event writes/reconciliation. Required before enabling: supported server access to each host's credentials, selected blocking/write calendars, signed short-lived slots, atomic interval holds and uniqueness, provider idempotency, pending-provider reconciliation, provider-first change/cancel, durable notification outbox, verified webhook handling, service/host routing and daily limits. Never claim a cached time is reserved or booked.

Microsoft setup also requires a user-owned Entra app registration with Base44 callback https://connectors.base44.com/api/oauth/callback and host-scoped authorization. Enter secrets in Base44's secure connector setup, never conversation text. No Microsoft calendar is currently connected. No provider event was created by this review.

## Continuation changes
Draft simulation is now available under BD setup > Test draft. It uses the unsaved question bank and the same extraction/selection helpers, with no record, calendar or notification writes. JSON question imports now provide column mapping, duplicate detection and draft-only review. Generic restore and reordering were corrected.

Callback capture now requires explicit review confirmation, stores contact-form evidence, keeps inference unconfirmed, derives the host from server configuration, and never merges separate visitor sessions by an unverified email. Staff cannot mark a providerless request as confirmed. Widget refresh restores the server transcript and saved callback state through a session-token and tenant-checked action. The callback form has persistent labels, email/name autocomplete, a telephone keyboard, and a masked review number.

Answer-only sessions stay answer-only even if a configuration is published later. Answer normalization rejects invalid time zones and non-numeric numbers, supports multiple choices, and publication rejects contradictory conditions. Draft metadata changes are detected; metadata-only saves preserve questions; intentionally empty drafts are not silently reseeded.

The user confirmed that neither an Entra app registration nor a PostgreSQL store exists yet. The Calendar tab now provides a setup checklist. No cloud resource was created, no credentials were requested in conversation, and live booking remains disabled. Browser verification of this continuation was unavailable because local browser use is disabled in Work settings.

## Verified
npm run build, npm run lint and npm run typecheck pass.
node tests/bd-storyboard.mjs: 14 deterministic regression checks pass without production-data or provider calls. Covers known-answer skipping, direct booking bypass of optional questions, callback refusal conditions, dependency cycles, advisory scoring, budget default, retired session versions, missing-version fail-closed behavior, tenant-scoped config reads, summer-time slots, busy intervals, date exceptions, and release gating.

UI review: customer sign-in reaches supported authentication; customer workspace, BD setup and Leads are available in preview. Builder reports an isolated callback-submit/evidence/staff-edit exercise; this report does not elevate that to a complete independent production acceptance run.

Additional continuation checks: tests/bd-workflow.mjs passes 30 isolated checks covering actual backend handlers with simulated storage and AI, including publication/rollback, no-write draft preview, contact evidence, tenant boundaries and resume authorization. Existing tests/guardrails.mjs passes 75; tests/auth.mjs passes 22; tests/ai.mjs passes 10. Total: 151 automated checks across these five suites. These are not a substitute for real-provider or browser/mobile acceptance tests.

## Storyboard acceptance
A01: selector regression passes; full language extraction still needs scenario tests.
A02: pinned retired/current version regression passes; sequential backend publish/rollback tested with isolated storage; concurrent publication and real persistence integration remain.
A03/A04: deterministic selection/refusal regression passes; end-to-end conversational coverage remains.
A05–A11: not accepted for live booking; provider route remains gated.
A12: configuration tenant filtering checked; BD setup and session resume tenant/token denials also tested with isolated handlers; exhaustive full record/action checks remain.
A13/A14: existing approved-knowledge pipeline reused; new acceptance scenarios not run.
A15: paid enrichment not implemented or connected.
A16/A17: live provider lifecycle/restart recovery not accepted.
A18: labelled forms exist and desktop workspace was inspected; full keyboard/mobile journey remains.

Other gaps: complete configurable retention/deletion policies, multi-host routing and the full role/permission matrix need further implementation or verification. The complete storyboard must not be marked delivered on the basis of this preview.
