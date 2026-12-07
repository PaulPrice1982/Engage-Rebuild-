# Detent Engage v0.7: accessibility review (release candidate 2 build)

Reviewed 07/12/2026 for the bridal retailer go-live (live 08/12/2026, customer testing from 10/12/2026).
Standard: WCAG 2.2 AA. Review only: no product code was changed.

## Verdict

No Blockers. Six High findings, four of them in the visitor widget. The widget is usable with a mouse or a finger at
normal phone sizes, text contrast passes everywhere I measured, and every control has a name. What fails is keyboard and
screen-reader flow (focus is dropped or never moved), the focus ring itself (about 1.5:1, almost invisible), and the
widget's layout when the visible height is short (phone landscape, on-screen keyboard open, 200% zoom), where the question
box or the whole conversation disappears.

Fix before customer testing on 10/12: H1, H2, H3, H4. H5 and H6 affect the Conversation Web designer (set-up, not daily use)
and can follow.

## What was tested and how

- Build: this branch, which merges `claude/v07-local-int`, `claude/v07-cloud-int`, `claude/v07-cloud-int-b` and
  `claude/v07-e2e-widget` (already contained in the others) on top of RC1 (`4b82e8d`). See "Merge notes" for the conflicts.
- Stack: API on SQLite with `ENGAGE_PROVIDER_STUB=on` (no real key), Vite front end, the bridal seed
  (`scripts/e2e-booking-seed.ts`, with appointment types), a staff admin created by `scripts/bootstrap.ts`, and a plain host
  page carrying the real embed snippet from `src/components/embed/buildSnippet.js`.
- Tools: pre-installed Playwright + Chromium. axe-core is not in `node_modules`, so no axe run. Instead I used scripted
  checks run in the page: computed text contrast for every visible text node (foreground blended over the real background
  stack and opacity), accessible name present for every button/link, label present for every field, target sizes,
  horizontal overflow, landmarks and `h1`, keyboard Tab sequences with the focused element's outline, and focus position
  after each action.
- Viewports: 1280x800 and 1366x768 laptop; iPhone SE (320 wide), iPhone 13 (390), Pixel 7 (412), iPad (810x1080), iPhone 13
  and Pixel 7 landscape; 640x400 (a 1280x800 screen at 200% zoom); 390x330 (iPhone 13 portrait with the on-screen keyboard
  open, approximated by shrinking the viewport).
- Not tested: a real screen reader (NVDA, VoiceOver, TalkBack), real iOS/Android on-screen keyboards, and live voice (the
  stub shows "Voice awaiting setup", so the voice button was only checked as a disabled control). These need a 30-minute
  device pass before 10/12; see "Still to test".

## Findings

### High

#### H1. Opening the chat does not move focus into it; Tab then leaves the widget
- Page: any customer page with the widget (host page).
- Steps: Tab to the launcher, press Enter. Press Tab.
- What fails: focus stays on the launcher (now "Close AI assistant"). The next Tab goes to the host page's `<body>` and back
  to the top of the page, because the chat panel is placed before the launcher in the DOM. A keyboard user has to know to
  press Shift+Tab to reach the chat. Screen-reader users get no cue that a dialog opened. WCAG 2.4.3 Focus Order, 4.1.2
  (dialog opened without focus).
- Where: `src/components/embed/buildSnippet.js:38` (`setOpen`), `:83` (`root.appendChild(panel); root.appendChild(button);`).
- Fix: in `setOpen(true)`, after `panel.style.display='block'`, call `frame.focus()` and
  `post('detent:focus')`; in `WidgetChat.jsx` listen for `detent:focus` and call `questionRef.current?.focus()` (the
  textarea, or the first field of an open form). Swap the append order to `root.appendChild(button); root.appendChild(panel);`
  so Tab from the launcher goes into the chat. Keep the existing Escape/Close behaviour, which correctly returns focus to the
  launcher (verified).

#### H2. Focus is dropped to the page body after every message and every form step
- Page: widget.
- Steps: type a question in "Your question", press Enter. Or: ask to book, fill the form, press "Check appointment times".
- What fails: focus goes to `<body>` the moment the message is sent and stays there after the reply arrives. The same
  happens when the booking form appears and when "Check appointment times", "Review appointment" or "Edit details" replace
  the step. Keyboard users must Tab through the header, "Start a new conversation", "Talk to a person" and the voice
  section every turn; screen-reader users are thrown to the top of the frame. WCAG 2.4.3 Focus Order, 2.1.1 (practical
  keyboard operation).
- Cause: the textarea is `disabled` while `busy` (`WidgetChat.jsx:571`), and a disabled element loses focus. Step changes
  unmount the focused button.
- Where: `src/components/widget/WidgetChat.jsx:395` (`send`), `:440` (`finally` that clears `busy`), `:571`;
  `src/components/widget/BdCallbackForm.jsx:23` (`available`), `:24` (`submit`), `:39` (time step).
- Fix: (a) use `readOnly={busy}` and `aria-disabled` instead of `disabled` on the textarea, and keep the existing guard in
  `send` that refuses to submit while `busyRef.current` is set; (b) after a reply, if focus is on `<body>` or was in the
  textarea, call `questionRef.current?.focus({preventScroll:true})`; (c) in `BdCallbackForm`, give each step a heading with
  `tabIndex={-1}` and a ref, and focus it in a `useEffect` on `step` change; when the form first mounts, focus its heading.

#### H3. Focus ring is about 1.5:1 against white, across the widget and the whole Command Centre
- Page: every page (global style).
- Steps: Tab to any button, e.g. "Talk to a person" in the widget or "Refresh" on the Dashboard. Evidence:
  `docs/reviews/a11y/focus-ring-talk-to-a-person.png`.
- What fails: the focus outline is the brand amber at 50% opacity, 1px, `outline-style:auto` (rgba(243,163,57,0.5)). On
  white or the near-white background that is roughly 1.5:1. It is visible only if you know to look for it. WCAG 1.4.11
  Non-text Contrast (3:1), 2.4.7 Focus Visible. The textarea has `outline-none` and relies on a 1px grey-to-navy border
  change, which is also weak. Full-strength amber (#F4A23B) would still only be about 2:1 on white, so the colour has to
  change, not just the opacity.
- Where: `src/index.css:85` (`@apply border-border outline-ring/50;`) and `--ring:34 89% 59%` at `src/index.css:157`;
  textarea `src/components/widget/WidgetChat.jsx:577` (`outline-none`).
- Fix: add one rule and keep amber as a decorative inner ring if wanted:
  `*:focus-visible{outline:2px solid #0E1B2A;outline-offset:2px}` and, for controls on the dark header/nav,
  `.dark-surface :focus-visible{outline-color:#FFFFFF}`. Remove `outline-ring/50` from the `*` rule. For the widget textarea,
  keep `outline-none` on the textarea but give the wrapper `focus-within:ring-2 focus-within:ring-[#0E1B2A]`.

#### H4. On short screens the chat collapses: conversation shrinks to one line, question box goes out of view
- Page: widget on phone landscape, phone portrait with the keyboard open, and laptop at 200% zoom.
- Steps: open the chat at 844x390 (iPhone 13 landscape) or 390x330 (keyboard open), or 1280x800 at 200% zoom (640x400).
  Evidence: `docs/reviews/a11y/widget-keyboard-open-390x330.png`, `docs/reviews/a11y/widget-zoom200-640x400.png`.
- What fails (measured): the panel's height is `100dvh - 120px`, so 222px in iPhone landscape, 280px at 200% zoom and 210px
  with the keyboard open. The fixed parts of the chat (header, "Start a new conversation", "Talk to a person", the voice
  section, the question box, two privacy links, footer) need about 340px. The message history (flex-1) shrinks to 32px:
  the AI disclosure and the answers are effectively unreadable. At 390x330 and 844x390 the question box's bottom edge is at
  253px inside a 210 to 222px frame, so it is out of view. WCAG 1.4.10 Reflow, 1.4.4 Resize Text, 2.4.11 Focus Not
  Obscured (the focused textarea is hidden). Bridal visitors are mostly on phones, so this will be hit.
- Where: `src/components/embed/buildSnippet.js:54` and `:60` (panel `bottom:72px; max-height:calc(100dvh - 120px)`);
  `src/components/widget/WidgetChat.jsx:485` (log, no minimum height), `:528` to `:594` (fixed footer stack).
- Fix: (1) host: when `innerHeight < 500`, open the panel as a full-height sheet (`top:8px; bottom:8px; right:8px;
  left:8px; max-height:none`) and hide the launcher while open (the chat header already has "Close chat"); listen to
  `visualViewport.resize` and set the panel height to `visualViewport.height - 16` so the on-screen keyboard never covers the
  box. (2) chat: add `min-h-[96px]` to the log, and below `@media (max-height:480px)` collapse the voice section to a single
  row (button plus a "Voice privacy" link), move "Start a new conversation" and both privacy disclosures into one "More"
  disclosure in the header, and drop the footer line. Retest at 844x390, 390x330 and 640x400.

#### H5. Conversation Web designer: steps on the chart show no focus at all
- Page: Command Centre, Conversation Web, open a conversation (designer).
- Steps: Tab into the flowchart.
- What fails: each step, decision, start, end and note is a focusable `role="button"` with `className="focus:outline-none"`
  and no replacement indicator; the stroke only changes when a shape is selected, not when it is focused. Paths (`role=
  "button"` with a transparent 16px stroke) also have no visible focus. Keyboard users cannot tell where they are.
  WCAG 2.4.7 Focus Visible.
- Where: `src/components/bd/ConversationFlowDesigner.jsx:172` to `:173` (shapes), `:161` (paths).
- Fix: track the focused shape id (`onFocus`/`onBlur` on the `<g>`) and draw it with `stroke={COLOURS.selected}` and
  `strokeWidth={3}` plus a 2px navy outer `rect`; for paths, render a visible 3px navy copy of `line.path` while focused.

#### H6. Conversation Web designer: joining two steps can only be done by dragging
- Page: Conversation Web designer.
- Steps: try to connect an existing step to another existing step with the keyboard.
- What fails: the "Connect ... to another step" handle is a `<circle role="button">` with only `onPointerDown`. It has no
  `tabIndex` and no key handler, so screen readers announce a button that cannot be reached or pressed, and the only way to
  create a new link between existing steps is a drag. Editing where an existing path goes ("Goes to") does work by keyboard.
  WCAG 2.5.7 Dragging Movements, 2.1.1 Keyboard, 4.1.2.
- Where: `src/components/bd/ConversationFlowDesigner.jsx:183`; toolbar `:123` to `:128`.
- Fix: add a toolbar button "Connect this step to..." (enabled when a step is selected) that opens a `<select>` of the
  other steps and calls the same function the drag ends with. Then mark the circle `aria-hidden="true"` (it stays as a
  mouse shortcut). Rated High because a shop owner on a keyboard or switch device cannot build a branch; it is set-up work,
  so it can follow the 10/12 fixes.

### Medium

#### M1. Launcher's visible text is not in its accessible name
- Page: host page. Steps: inspect the launcher. Visible text "Chat" (then "Close"); accessible name "Open AI assistant" (then
  "Close AI assistant"). Voice-control users saying "click Chat" will miss it. WCAG 2.5.3 Label in Name.
- Where: `src/components/embed/buildSnippet.js:45`, `:74` to `:75`.
- Fix: names "Chat with the AI assistant" / "Close chat". This also keeps the AI disclosure in the name.

#### M2. Small touch targets in the widget
- Page: widget on phones. Measured: Send 24x24 (the bare minimum), "Voice privacy" and "Privacy and memory" 15px tall,
  "Start a new conversation" 25px tall in 11px text, "Remember this conversation" checkbox 13x13 with a 15px label,
  "Send occasional updates" checkbox 13x16, "Close chat" 32x32. These pass 2.5.8 Target Size (Minimum) only through the
  spacing exception, and the privacy links and Send are the controls a visitor needs most. WCAG 2.5.8.
- Where: `src/components/widget/WidgetChat.jsx:583` (Send `h-6 w-6`), `:559` and `:588` (summaries), `:528` (new
  conversation), `:474` (close); `src/components/widget/BdCallbackForm.jsx:37` (checkboxes).
- Fix: Send `h-9 w-9` (and `h-11 w-11` under `pointer:coarse`); summaries `py-2 inline-block`; checkboxes `h-5 w-5` with
  the whole label row `min-h-[44px] items-center`; "Close chat" `h-11 w-11` on coarse pointers.

#### M3. Consent, privacy and disclosure text at 10 to 11px
- Page: widget. "Voice privacy", "Privacy and memory" (including the memory consent text), the footer "AI assistant ·
  Answers from approved knowledge", source chips and message author labels use `text-[10px]`/`text-[11px]`. These are pixel
  sizes, so they do not grow when a visitor raises the browser's default text size (only page zoom scales them). Contrast
  passes, but this is the consent and AI-disclosure text the review asked about. WCAG 1.4.4 (best practice; zoom passes).
- Where: `src/components/widget/WidgetChat.jsx:465`, `:497`, `:505`, `:523`, `:528`, `:559`, `:563`, `:588`, `:594`.
- Fix: replace with `text-xs` (0.75rem, 12px) minimum; the consent paragraph in "Privacy and memory" at `text-sm`.

#### M4. Mini calendar month arrows are 23x22 and side by side
- Page: Command Centre, Calendar (laptop, iPad, phone). "Previous month" and "Next month" are 23x22 and sit next to each
  other, so they fail 2.5.8 Target Size (Minimum) without the spacing exception. Shop staff will use these daily on an iPad.
- Where: `src/components/calendar/CalendarGrid.jsx:67`.
- Fix: `min-width:32px; min-height:32px` on `.ep-cal-mini-head button` (44px on `pointer:coarse`).

#### M5. Form steps have no real headings; "Book an appointment" is a paragraph
- Page: widget booking/callback form. The section title and "Next available appointment times" are `<p>`; only the review
  step uses `<h3>`. Screen-reader users cannot jump to the form, and H2's focus fix needs a heading to land on.
  WCAG 1.3.1 Info and Relationships.
- Where: `src/components/widget/BdCallbackForm.jsx:29` (title), `:39` (time step);
  `src/components/widget/BdAvailability.jsx:34` ("Choose a time").
- Fix: `<h2 tabIndex={-1} ref={headingRef}>` for the form title and each step title.

#### M6. Flowchart is `role="application"`
- Page: Conversation Web designer. `role="application"` on the SVG switches screen readers out of browse mode for the whole
  chart, but the chart only supports Tab and Enter, so reading the steps' text becomes harder, not easier. WCAG 4.1.2.
- Where: `src/components/bd/ConversationFlowDesigner.jsx:152`.
- Fix: use `role="group"` with the same `aria-label`, and keep the shapes as buttons. Consider also listing the steps as a
  plain ordered list under the chart ("Steps in this conversation") for screen-reader users.

### Low

- L1. Name field is inconsistent with the others: no "(required)" text and no `aria-invalid`/`aria-describedby` error
  wiring, while Email and Phone have both. `src/components/widget/BdCallbackForm.jsx:33`. Fix: label "Name (required)" and
  spread `fieldProps('name')` plus `issue('name')`. WCAG 3.3.2.
- L2. Phone navigation is a horizontally scrolling strip (1,227px of tabs in 372px) with no visual cue that more sections
  exist past "Knowledge". It is keyboard reachable and named "Workspace sections", so it passes; add a right-edge fade or
  move to a "Menu" button under 640px. Nav component in `src/components/ConsoleLayout.jsx:53` and `:103`.
- L3. Duplicate visible headings: "Leads" then "Leads", "Calendar" then "Calendar" on those pages (page title plus panel
  title). Drop the inner panel title when it repeats the page `h1`. WCAG 2.4.6.
- L4. Reduced motion: smooth scrolling correctly switches off (`WidgetChat.jsx:66`), but the loading spinners
  (`animate-spin`, `WidgetChat.jsx:518`, `BdAvailability.jsx:39`) keep spinning. Use `motion-safe:animate-spin`. WCAG 2.3.3
  is AAA; this is polish.
- L5. Sign-in pages (`/login`, `/admin-login`) have no `<main>` landmark. Wrap the form in `<main>`. WCAG 1.3.1 best practice.
- L6. Staff console home: "Open Ivory Lane Bridal" icon link is 16x16 (the customer row under "All customers" on `/admin`; `src/pages/AdminHome.jsx`).
  Make it 24x24 minimum.
- L7. Instant replies: row checkboxes are 17x17 and "Hide how instant replies work" 22x25. They pass on spacing; enlarge to
  20px on iPad. `src/components/InstantRepliesPanel.jsx:173`.
- L8. The chat log is `role="log" aria-live="polite"` and the "holding" status is a nested `role="status"`. Reasonable, but
  unverified with a real screen reader; confirm replies are read once, not twice. `WidgetChat.jsx:485`, `:517`.

## What passed

- Text contrast: no failures found in the widget (opening state, booking form, time slots) or any of the seven Command
  Centre pages at laptop, iPad and phone, or the staff console pages (home, Customers, a customer workspace, Support,
  Operations, Audit, Plans, Integrations). The active phone nav tab (amber text on brown gradient) is about 5:1.
- Names and labels: every visible button and link has an accessible name; every visible form field has a label (the only
  unlabelled `select` is Radix's hidden native select, `aria-hidden`, which is correct).
- No horizontal page scroll at 320, 390, 412 or iPad width on any reviewed page; Reflow passes at 320 width for the widget
  at normal height.
- AI disclosure is readable and reachable: the header says "Ivory Lane Bridal · AI assistant", the second message is "I am an
  AI assistant.", the form repeats it, and the footer states it (but see M3 on size and H4 on short screens).
- Consent: the booking/callback consent is a real, required, labelled checkbox; the submit button stays disabled until it
  is ticked; marketing opt-in is separate and optional; memory is off by default.
- Time slots: radio buttons in a fieldset with a legend, 46px tall rows, arrow keys move the selection.
- Escape from inside the chat closes it and returns focus to the launcher.
- Text boxes are 16px on touch screens, so iOS does not zoom the shop's page.
- Every reviewed page has one `h1` and a `main` landmark (except sign-in, L5).

## Still to test (needs a person and real devices, about 30 minutes)

1. VoiceOver on an iPhone and TalkBack on an Android phone: open, ask, hear the reply once, complete a booking.
2. The on-screen keyboard on real iOS Safari and Android Chrome with the chat open (H4 was approximated by shrinking the
   viewport; iOS overlays rather than resizes, which may be better or worse).
3. Live voice with a real key: the "Start voice conversation" button, the status line, "End voice" and the caption region
   by keyboard and screen reader.

## Merge notes (for the release owner)

The merges are on this review branch only. Two needed hand resolution:
- `claude/v07-local-int`: one additive test conflict in `tests/server/e2e-portal.test.ts` (kept both tests).
- `claude/v07-cloud-int`: `server/app.ts` (kept the scale branch's rate limiting and route metrics, plus RC1's rule that
  `/api/auth/me` and `/logout` do not count towards the sign-in limit, plus the handover-confirm routes, using the cached
  `workspaceByEmbedKey`); `server/shared/live-brain.ts` (both the form/turn parameters and the `known` object fix);
  `tests/spec31-ui.mjs` (both tests). `server/runtime/live-voice.ts`: I kept the local-int voice guard (in `saveVisitor`)
  and dropped cloud-int's `screen`/`saveGuard` hooks, because both implement the same guard and combining them would run it
  twice. The owner of Live voice should confirm which one ships.
- `claude/v07-cloud-int-b`: `EnquiryForm.jsx` (kept form-aware prefill and the new per-field errors, and the "business’s
  team" consent wording), `CalendarPanel.jsx` (cloud-int-b wording), `KnowledgePanel.jsx` (kept `formatDateTime`),
  `tests/customer-ui.mjs` (both). `server/content/engage-help.json` was merged per article; five articles changed on both
  sides and I kept the copy with the later `reviewed_at`: `calendar-views`, `conversations`, `website-embed`,
  `plans-and-prices`, `live-handover`. Help owners should check those five.
- `claude/v07-e2e-widget` was already contained in the other branches.
- Tests were not run on the merged result (out of scope for this review); the merged app started and served every page
  reviewed. One unrelated console error showed in the widget (a 409 on a conversation call) and a 401 from the sign-in check
  on first load of the portal; not accessibility issues, noted for the release owner.
