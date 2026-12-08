# v0.7 copy and usability polish (branch claude/v07-fix-polish)

What a shop team sees: copy, labels, empty states and status lines on the day-one screens. No server logic changed apart from message text.

## Merged first
`claude/v07-cloud-int`, `claude/v07-guide`, `claude/v07-e2e-portal`, `claude/v07-e2e-widget`, `claude/v07-security` (the scope audit came in through cloud-int). Conflicts resolved:
- `server/app.ts`: keeps release candidate 1's rule that `me` and `logout` are not sign-in attempts, plus cloud-int's route metering, widget-config limit and decoded-name function limits.
- `server/shared/live-brain.ts`: keeps both the form block and object-shaped known facts.
- `src/components/knowledge/KnowledgePanel.jsx`: guide's plain row wording with e2e-portal's `formatDateTime`.
- `src/components/widget/EnquiryForm.jsx`: Live prefill of preferred time and details, plus e2e-widget's per-field errors.
- `src/lib/AuthContext.jsx`: e2e-widget's version (same behaviour).
- `server/content/engage-help.json`: both sides' sentences kept in each conflicted article.

## Fixed
| Source | Finding | Fix |
|---|---|---|
| Scope audit gap 15 | Knowledge showed "Awaiting approval" for an upload still being read | New status "Still being read" (and filter option); help updated |
| Scope audit gap 15 | Upload results said "added for review" for a queued file | "received, still being read (see Uploads)" |
| Scope audit gap 15 | Upload and go said "Personal details were removed." after a poll timeout | Said only when the job finished |
| Scope audit req. 15 | "Unauthorized" (6 API messages), "authorizes", help "authorize" | "Please sign in again.", "connects", "authorise" |
| Sweep | "Forbidden" (3 API messages) | "You do not have access to this." |
| Guide | Calendar repeated its page title | Repeated heading removed |
| Guide | Try assistant: "cited passages", "knowledge retrieval", "candidate passages" | Plain wording; panel keeps the name Test trace (11 help articles use it) |
| Guide | Calendar connection: "tenant", "Run provider test" | "another business", "Test the connection" |
| Guide | Conversations: "Visitor unknown" | "Visitor" |
| Guide | "Engage app address" | "Engage web address" (help updated) |
| Guide | Lead detail "calendar provider"; staff leads "UTC" | "the connected calendar"; "GMT, so in summer one hour behind UK time" |
| Sweep | Visitor chat "missing its embed key" | "This chat is not set up correctly yet. Please contact the business another way." |
| Security, accepted item | Detent Actions run on any id a visitor types | Warning on the set-up screen and in help |
| Portal e2e | Upload panel asked for review after approval; slow to leave "Waiting to start" | Hidden once the Knowledge list shows the sources approved; polls every second |
| Portal e2e | Source chips showed file names to visitors | Plain title (ivory-lane-faq.txt becomes "Ivory lane faq") |
| Portal e2e | Invitation notice said "register or sign in" | Matches the email: follow the link to set a password |

Em dashes: none left in user-facing text (the e2e-portal test guards `src`; help, emails and server messages have none). En dashes for ranges and empty values are kept.

## Second round (orchestrator items D9 to D13, after merging claude/v07-fix-booking d8dc39b)
| Item | Fix |
|---|---|
| D9 widget at 390x844 | Forms scroll inside at most 45% of the screen; the history keeps min(160px, 22vh). Measured in Chromium after four turns and Talk to a person: history 32px before, 160px after at 390x844; 147px at 375x667; 132px at 400x600 with the message box still on screen. |
| D10 staff audit labels | Not changed here: `claude/v07-fix-staff` already labels every action (kill switch and plan entries included), and the Action filter is built from the same labels. Editing the same map here would only conflict. |
| D11 assistant switch | With Detent's switch off and the customer's on, the customer sees Off and a greyed-out Turn on (no Turn off); staff use the Detent switch. Staff read "The customer has switched the assistant off". |
| D13 calendar | "Next free time visitors can book" (both feeders relabelled it; one wording kept, booking's check updated to match). "Callback minutes" was already relabelled on the booking branch. With Manual follow-up the visitor form says Continue and goes straight to review, with no times looked up (the form context now carries `manual`). |
| Merge fix | The booking version of `LeadsInbox.jsx` brought back two em dash placeholders; replaced with en dashes. |

## Third round (QA D6 and D7, after merging claude/v07-fix-handover bce3326)
| Item | Fix |
|---|---|
| D6 Leads | Column headed Time; appointments with no time say To arrange; the Enquiry column shows the appointment type; Time and Received in the workspace time zone with GMT or BST, 24-hour unless the workspace chose 12-hour; footer names the zone; Qualified (awaiting confirmation) counts in To follow up. Server: each lead row carries appointmentType (read-only) and the count includes Qualified. |
| D7 Conversations | The requests card also lists callback and appointment requests and bookings (from the Leads list), read-only with type, time and status; empty line "No requests or bookings yet". tests/ui-baseline.mjs now looks for the new empty line (four wording assertions; behaviour checks unchanged). |

## Left, with the reason
- Optional pages (Proactive messages, Detent Actions, Team calendars, Content) show to every customer: needs a per-workspace switch; the gating session owns it.
- Leads: repeated "Leads" heading and "Dates use UTC" sit on the line the booking branch rewrites; sent to that session. Appointment requests typed "Enquiry" and the "To follow up" count need server lead logic (booking session).
- Renewal date in the past: billing data (staff session).
- "Conversation Web" vs "conversation flows", "Agent instructions", "Publish callback changes / Save draft": renames touch areas and help articles other sessions are editing this round.
- Conversation titled by a later question; mixed 12 and 24 hour times: times follow the workspace Time format setting; titles are server logic.
- 409 "still being answered" poll status: the Live voice paths treat any 2xx as an answer, so this belongs to the Live session.
- 401 before sign-in: removing it changes the sign-in check; too risky for Tuesday.
- Security accepted items not fixed: per-person erasure, whole-customer erasure leftovers and export gaps (GDPR work for the staff session); clickjacking header and CSP (IIS setting; `/widget` shares `index.html`, so it needs testing on IIS); login enumeration and register against an invited email (sign-in logic); summary email content, host email to widget, visitor limit keys, test-payment mode, colleague calendar links, archive access policy, owner demotion race, lockouts (logic or policy, not copy); `ingestText` `fileUri` (the tests branch rewrites that call).

## Validation on the final tree (third round)
- `pnpm lint`, `pnpm typecheck`, `node scripts/test-workflows.mjs`: pass.
- `pnpm test`: 1098 tests, 1087 pass, 1 fail, 10 cancelled (the known Node 22 ones). The failure is tests/server/qa-form-evidence.test.ts "a reserved time is announced as booked; a request stays a request..." (expects "New appointment booked", gets "New appointment request ... NOT confirmed"). It fails the same way on claude/v07-fix-handover at bce3326 before this branch merged it, so it comes from the handover and QA branches.

## Validation on the final tree (second round)
- `pnpm lint`, `pnpm typecheck`, `node scripts/test-workflows.mjs`: pass.
- `pnpm test`: 1045 tests, 1033 pass, 2 fail, 10 cancelled before the em dash fix. The em dash failure is fixed (tests/server/e2e-portal.test.ts passes). The other failure, e2e-voice "transcripts are stored as spoken, shown in the conversation history" (expects question before answer), is flaky: 1 fail in 3 runs of the same code, so it is an ordering race in the voice or booking work, reported to the coordinator. The 10 cancellations are the known Node 22 mode-switch, answer-streaming and voice-streaming ones.

## Validation on the tree after round one
- `pnpm lint`, `pnpm typecheck`: pass.
- `node scripts/test-workflows.mjs`: pass (customer-ui, spec31-ui 210 checks, workspace-navigation 182 checks and the rest).
- `pnpm test`: 989 tests, 979 pass, 0 fail, 10 cancelled (the known Node 22 mode-switch, answer-streaming and voice-streaming cancellations; an earlier run on this branch had 6).
- `scripts/e2e-portal.mjs` (local, provider stub): 347 pass, 2 fail. Every portal page passes at 390px with no horizontal scroll. The 2 failures are in the visitor-widget section (the stub reply offers the form for a knowledge question, then two textareas are on screen); the same section also fails on `claude/v07-cloud-int` on its own, so it comes from the merged Live form work, not from this branch.
