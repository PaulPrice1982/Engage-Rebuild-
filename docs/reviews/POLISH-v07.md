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

## Left, with the reason
- Optional pages (Proactive messages, Detent Actions, Team calendars, Content) show to every customer: needs a per-workspace switch; the gating session owns it.
- Leads: repeated "Leads" heading and "Dates use UTC" sit on the line the booking branch rewrites; sent to that session. Appointment requests typed "Enquiry" and the "To follow up" count need server lead logic (booking session).
- Renewal date in the past: billing data (staff session).
- "Conversation Web" vs "conversation flows", "Agent instructions", "Publish callback changes / Save draft": renames touch areas and help articles other sessions are editing this round.
- Conversation titled by a later question; mixed 12 and 24 hour times: times follow the workspace Time format setting; titles are server logic.
- 409 "still being answered" poll status: the Live voice paths treat any 2xx as an answer, so this belongs to the Live session.
- 401 before sign-in: removing it changes the sign-in check; too risky for Tuesday.
- Security accepted items not fixed: per-person erasure, whole-customer erasure leftovers and export gaps (GDPR work for the staff session); clickjacking header and CSP (IIS setting; `/widget` shares `index.html`, so it needs testing on IIS); login enumeration and register against an invited email (sign-in logic); summary email content, host email to widget, visitor limit keys, test-payment mode, colleague calendar links, archive access policy, owner demotion race, lockouts (logic or policy, not copy); `ingestText` `fileUri` (the tests branch rewrites that call).

## Validation on the final tree
- `pnpm lint`, `pnpm typecheck`: pass.
- `node scripts/test-workflows.mjs`: pass (customer-ui, spec31-ui 210 checks, workspace-navigation 182 checks and the rest).
- `pnpm test`: 989 tests, 979 pass, 0 fail, 10 cancelled (the known Node 22 mode-switch, answer-streaming and voice-streaming cancellations; an earlier run on this branch had 6).
- `scripts/e2e-portal.mjs` (local, provider stub): 347 pass, 2 fail. Every portal page passes at 390px with no horizontal scroll. The 2 failures are in the visitor-widget section (the stub reply offers the form for a knowledge question, then two textareas are on screen); the same section also fails on `claude/v07-cloud-int` on its own, so it comes from the merged Live form work, not from this branch.
