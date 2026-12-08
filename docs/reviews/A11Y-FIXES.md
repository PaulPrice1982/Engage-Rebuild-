# Detent Engage v0.7: accessibility fixes (branch claude/v07-fix-a11y)

Fixes for the findings in `docs/reviews/REVIEW-A11Y.md`, made on 07/12/2026 and 08/12/2026 for the bridal retailer
go-live (live 08/12/2026, customer testing from 10/12/2026). Visual design is unchanged apart from focus, sizing and
order.

## Merged first

`claude/v07-fix-live`, `claude/v07-visio` and `claude/v07-fix-polish`, as merge commits. Before merging, seven files
that the review branch had saved with LF endings were set back to CRLF (no content change), otherwise every line
conflicted. Conflicts and choices:

- `server/runtime/live-voice.ts`: Live's latest guard path (`screen` and `saveGuard` in `live-brain-voice.ts`) is kept
  and the review branch's `saveVisitor` guard is dropped, so the guard runs once. The owner of Live voice should
  confirm, as the review asked.
- `server/shared/live-chat.ts`: booking options keep both the under-18 and answer-only checks (fix-live) and the
  appointment types (review branch).
- `server/content/engage-help.json`: per article, the longer or later text (it was a superset each time).
- Copy from `claude/v07-fix-polish` wins where both sides changed wording.

Repairs to the merged build that were not accessibility work: `tests/customer-ui.mjs` did not parse (a lost closing
brace from the review merge), the sign-in limit test was moved back to the end of `tests/server/e2e-portal.test.ts`
(placed first, it used up the limit for the next test), `tests/server/e2e-voice.test.ts` 2b now waits for the v0.7
handover record instead of a field that no longer exists, and `tests/server/golive.test.ts` expects migration 022 as
the last reviewed one.

## Fixed

| Finding | What changed |
|---|---|
| H1 | Opening the chat moves focus into it (the question box, or an open form's heading), also on the first open while the chat is still loading. The launcher comes before the chat in the page order, so Tab goes into it. Escape and Close chat return focus to the launcher. |
| H2 | The question box is read-only (not disabled) while a reply is on its way, so focus stays in it, and focus that was dropped comes back to it when the reply ends. Booking and callback form steps each have a heading that takes focus when the form opens and on every step change. |
| H3 | One 2px navy focus outline everywhere (white on the dark navy sidebar and dashboard hero), replacing the half-strength amber one. The chat's question box shows a navy ring round the whole field. |
| H4 | Under 500px tall the open chat is a full-height panel sized to the visible screen (it follows the on-screen keyboard), with the launcher hidden while it is open. Under 480px tall the voice section is one row, Start a new conversation and Privacy and memory move into More in the header, and the footer line is hidden. The conversation keeps at least 96px. |
| H5 | Steps, decisions, start, end, notes and paths in the Conversation Web designer show a navy outline when they have keyboard focus. |
| H6 | "Connect this step to..." in the designer toolbar joins the chosen step to another from a list, without dragging. The drag handle is hidden from screen readers. |
| M1 | The launcher is named "Chat with the AI assistant", then "Close chat". |
| M2 | Send is 32px (44px on touch screens), Close chat 44px on touch screens, links and disclosure summaries at least 24px tall, consent and updates checkboxes 20px on 44px rows. |
| M3 | No 10 or 11px text left in the chat; the memory consent paragraph is text-sm. |
| M4 | Calendar month arrows at least 32 by 32 (44 by 44 on touch). |
| M5 | Booking and callback form title and steps are real headings. |
| M6 | The flowchart is `role="group"`, not `role="application"`. |
| L1 | Name shows "(required)" with the same error wiring as Email and Phone. |
| L4 | Chat spinners stop for visitors who ask for reduced motion. |
| L5 | Sign-in pages have a `main` landmark. |
| L6 | The staff console's open-customer link is 24 by 24. |

Customers must copy the installation code again for H1, H4 and M1 on their website (the help says so).

## Checks

- `tests/customer-ui.mjs`: 18 accessibility checks. `tests/spec31-ui.mjs`: 8 designer checks.
- `scripts/e2e-a11y.mjs` (real Chromium, real embed code on a host page): 22 checks covering H1 to H4, M1 and M2 (27 with L8 and the RC2.1 launcher ring) at
  1280x800, 844x390, 390x330 and 640x400. Run with `node --import tsx scripts/e2e-a11y.mjs`.

## Done in RC2.1

- M6 follow-up: Steps in words, under the flowchart, lists each conversation's steps in order with their type, text and
  where each answer leads. Closed by default with the step count; each step's name is a button that opens the step.
  Checked in `tests/spec31-ui.mjs` (M6 block).
- The launcher on the customer's own page has its own keyboard focus ring: white inside navy (3px each), set on the
  button when it takes keyboard focus, so a host page's styles or content security policy cannot remove it. No ring on
  a mouse click; Windows high contrast shows the outline. Customers copy the installation code again to get it.
  Checked in `tests/customer-ui.mjs` and in a real browser on white, grey and navy pages in `scripts/e2e-a11y.mjs`.

## Left for RC2.1

- L2 (phone navigation has no cue that more sections scroll into view), L3 (duplicate page and panel headings),
  L7 (Instant replies checkboxes 17px), L8 (confirm with a real screen reader that replies are read once).
- The device pass from the review: VoiceOver and TalkBack, real on-screen keyboards on iOS Safari and Android Chrome
  (H4 was tested by shrinking the viewport), and live voice by keyboard and screen reader.
- Live voice guard choice above, for the Live owner to confirm.
