# Build six: baseline changes

Build six adds a pace for the assistant (`assistant_behaviour.pace`: `helpful_first` or `book_actively`,
server/shared/pace.ts) and next-step messages (server/shared/next-step-messages.ts).

## Which workspaces get which pace

- A workspace that existed before build six has no pace saved. It is read as **Book actively** and its prompts are
  byte for byte what they were before build six. `normaliseAssistantBehaviour` adds no `pace` key when none is set, so
  its settings also read back unchanged.
- A workspace created from build six on is stamped `assistant_pace: 'helpful_first'` at creation
  (server/shared/customer-onboarding.ts `newCustomer`). `assistantBehaviour` uses it until the customer chooses a pace
  in the console, which is then saved in `assistant_behaviour.pace` and wins.
- The Dressing Rooms Bridal demo workspace is set to Helpful first explicitly by `configureDemoNextSteps`.

## Baselines

| Gate | Baseline | Result |
|---|---|---|
| Model input, plain run (no pace saved) | evaluation/model-input-baseline.json, unchanged from 3e6eab9 | identical, 25 cases, 136 model requests |
| Model input, `--pace book_actively` | evaluation/model-input-baseline-book-actively.json (new), generated on 3e6eab9 with the same materialised settings | identical, 25 cases, 136 model requests |
| Model input, `--pace helpful_first` | evaluation/model-input-baseline-helpful-first.json (new) | written after review; the intended differences are listed below |
| Persona | evaluation/persona-baseline.json, unchanged | identical, 256 cases, 1092 model requests |

The book_actively baseline differs from the plain one only by the ASSISTANT SETTINGS block that comes from
materialising `assistant_behaviour` on the two snapshot workspaces. That is why it was generated on the base commit
rather than copied.

## Intended differences under Helpful first (new workspaces only)

Each was reviewed in the diff between the Book actively and Helpful first runs:

1. Live prompt, rule on questions: "Ask one question at a time, and move the conversation towards the visitor's goal."
   becomes "Ask at most one question at a time, and only when it helps the visitor with what they asked."
2. The unsupported-question line drops "offer to arrange that" and says the visitor can ask the team to follow it up.
3. The "comes in" stock line no longer says "offer an appointment to try it". Instead it says the visitor can try it at
   an appointment if they would like to see it.
4. A HELPFUL FIRST block is added. It says to:
   - help first;
   - not qualify or offer before interest is shown;
   - offer at most once;
   - call booking_options at once when asked.
5. Approved-answer return: "give the answer in full. Only ask a question afterwards if THIS TURN allows one" replaces
   "return to the step they were on".
6. Conversation pattern "An unsure visitor": the narrowing question becomes optional.
7. THIS TURN, on turns without buying intent:
   - "Do not ask a qualifying question this turn. Answer, help and keep the conversation warm."
   - "Do not offer a booking, appointment or callback this turn unless the visitor asks for one."
   These replace "If you ask a question this turn, ask about only this: ...". Turns with intent (price, booking,
   callback, appointment) keep the question.
8. bridal-reply-to-own-question: the turn 1 reply "Lovely. When is the wedding?" becomes "Lovely.", because the paced
   trailing question is removed. That leaves one fewer session.update, so 135 requests instead of 136.
9. An unedited sector template script is given its help-first wording: "When the visitor is ready, or asks, offer ...".
   A script the business has written or edited is unchanged.

### Build 6.1 (2026.12.16v0.9): Helpful first asks its own follow-up question again

Items 1, 4, 5, 7 and 8 above made Helpful first answer only. Reported on the TDR pilot: it no longer held a
conversation. evaluation/model-input-baseline-helpful-first.json was rewritten with these intended changes; the plain
and Book actively baselines are unchanged (both PASS, 25 cases, 136 model requests):

- HELPFUL FIRST now says to end most replies with one short, relevant question of the assistant's own, chosen for
  what the visitor said, where they are in their decision, how they feel and the business's sector, worded naturally;
  never re-asking, never two at once, none when the visitor is wrapping up. A short line of good topics for the
  sector follows it (pace.ts followUpTopics). The booking offer is still paced and made at most once.
- Item 1 becomes "Ask one question at a time, about the visitor and what they need, never to push a booking."
- Item 5 becomes "give the answer in full, then ask one relevant follow-up question as HELPFUL FIRST describes."
- Item 7: the "Do not ask a qualifying question" line becomes "Answer first. Then ask one short follow-up question of
  your own ... (not a booking offer, not contact details), unless they are wrapping up." Next-step and answer-only
  turns are unchanged.
- Item 8 is reversed: "Lovely. When is the wedding?" is kept, so bridal-reply-to-own-question has its session.update
  back (136 requests). Only a booking or callback offer is removed from a reply.

The bridal preset (server/content/bridal-preset.json) is unchanged in this build. Removing its starter replies' booking
questions would also change existing workspaces.

### Build 6.1.1 (2026.12.16v0.68): do what was asked first; stop rules; the can't-help fallback

Reported on the TDR pilot after 6.1: the assistant asked too many questions and held back what the visitor asked for
(links to a product). The product owner also set the fallback for a question nothing answers. All three model-input
baselines were rewritten (25 cases, 136 model requests each). The differences were checked one by one:

- Every pace (plain, Book actively and Helpful first), every request: the FACTS line now ends "If neither covers it,
  never answer from your own general knowledge and never guess: follow CAN'T HELP below." in place of "say you will
  check with the team and offer to arrange that", and the new CAN'T HELP rule follows it: answer from an approved
  answer, the business's preferred response, the core knowledge, then search_knowledge; when none answers, say exactly
  "Unfortunately, I can't help you with that question." and call booking_options with reason "cant_help", which puts
  the callback form on screen with the offer of a call from the team and no other question; not for greetings, thanks,
  small talk, clarifying or questions about the conversation. booking_options gains the optional `reason` parameter
  (enum cant_help) in every tool list. A search_knowledge call that finds nothing now tells the model to follow CAN'T
  HELP (it said to check with the team); no case in the corpus hits it. No reply and no request count changed in the plain and Book actively
  baselines; nothing else in them differs.
- Helpful first only:
  - HELPFUL FIRST now says to do what the visitor asks first (links, pages, photos, products, prices or booking given
    in that reply, never held back for a question), to ask at most one short question and only when it helps the next
    step, and never after a specific request, an ignored or declined question, or when wrapping up. The sector topics
    line is kept.
  - Item 1 is back to "Ask at most one question at a time, and only when it helps the visitor with what they asked."
  - Item 5 becomes "give the answer in full, then ask a question only if THIS TURN allows one."
  - Item 7: the follow-up line becomes "Do what the visitor asked first. You may then ask one short question about
    their situation, only if it helps their next step (not a booking offer, not contact details)." When the stop rules
    hold this turn's question (pace.ts followUpAllowed) the line is "Do exactly what the visitor asked in this reply
    (links, products, prices or booking options) and answer it in full. Do not ask a question this turn."
  - bridal-reply-to-own-question: the second reply is now "Thank you." (was "Thank you. What style are you thinking
    of?"), because the reply before it already ended on a question (never two in a row). Same request count.

### Build 6.1.1 (2026.12.16v0.72): page links with cards off

The product owner set that a business without cards still gives the page a visitor asks for, from its approved
knowledge (TDR has cards off). All three baselines were rewritten again (25 cases, 136 requests each). Checked one by
one, the only differences are:

- Every request in a case whose workspace has cards off (24 requests in each baseline) gains the PAGE LINKS rule (after the platform rules,
  before the business's goal and guidance): typed chat gives the relevant page address exactly as it appears in the core knowledge,
  an approved answer or a lookup, at most three, written out in full, and asks no question after it; voice calls
  show_links instead and never reads an address aloud.
- The three voice requests gain the show_links tool (cards off only).
- No reply, no request count and no tool result changed. Requests with cards on are unchanged.

### Build 6.1.1 (2026.12.16v0.74): release audit, the stop rules catch more

The release audit of v0.68 found the stop rules caught too little. "Have you got" and "do you have|sell|stock", and the
cost words (cost, expensive, fee, quote), are now specific requests; a question of the visitor's own, or a short "no",
"nah", "nope", "not yet", "maybe later" or "later", ignores or declines the assistant's question (an open invitation
such as "How can I help?" is answered by a question, not ignored); and any sentence ending in "?" counts as a question,
not only the last. Only the Helpful first baseline moved, in one request:

- bridal-new-question, request 2 ("Do you stock plus size wedding dresses?"): THIS TURN now says to do exactly what the
  visitor asked and not to ask a question this turn (it allowed one short question). The reply is unchanged ("Yes, we
  stock sizes 6 to 30."). Plain and Book actively baselines are unchanged.

### Build 6.1.1 (2026.12.16v0.76): the general guidance note no longer asks for a question

Release audit: when conversation_guidance has no step to give, the note it returns said "answer helpfully and ask one
useful question", which pushed a question on turns where pacing allows none. It now says "answer what the visitor asked
first. Ask at most one short question, and only if it moves things on." Under Helpful first, a Conversation Web whose
plan gives no step this turn now returns the Helpful first note (as with no Conversation Web). The plain and Book
actively baselines moved in one place each: bridal-reply-to-own-question, request 5, the conversation_guidance tool
output carries the new note. No reply changed. The Helpful first baseline is unchanged.

### Build 6.1.1 (2026.12.16v0.79): one "no" no longer stops the questions a booking needs

Release audit of v0.74 (MAJOR): a short "no" to a factual question ("Is this your first dress fitting?") was recorded
as declining it (pace_ignored), and from then on no question was asked for the rest of the conversation, even after
the visitor asked to book: the flow's and question bank's required questions were dropped. Now a short "no", "nah" or
"nope" declines only an offer or invitation (book, appointment, call, see, would you like, shall I); "not yet", "maybe
later" and "later" still decline any question. After interest (buying intent this turn or pace_intent on the
conversation) an earlier ignored question and the cap of three no longer apply; "never twice in a row", "none straight
after a specific request" and a decline in the same message still do, and on those turns the flow's next required
question is no longer dropped (live-turn-plan.ts, the typed strip in live-chat.ts, Live voice's pace, and the
chatWithAgent instant path). Only the Helpful first baseline moved, in two requests:

- bridal-checked-price and garden-checked-price, request 2 (a price question, which is both interest and a specific
  request): THIS TURN said to do exactly what the visitor asked and ask no question; it now gives the question bank's
  next question ("If you ask a question this turn, ask about only this: What they are looking for. One question at
  most."). Plain and Book actively baselines are unchanged.

One existing test changed because the new rule made it wrong: tests/server/next-step-messages.test.ts "6.1.1 audit: a
question of the visitor's own, or a short no, ignores the assistant's question" expected "nah", "Nope" and "no" to
decline "When is the wedding?". Those three are now checked against an offer ("Would you like to book a fitting?");
"not yet", "Maybe later" and "later." are still checked against the factual question.

### Build 6.1.1 (2026.12.16v0.140): a specific request still asks nothing after interest

Product owner, on review of v0.79: the price move above is not accepted. On a turn where the visitor makes a specific
request (a price, links, "have you got", cost) the reply answers and asks no question, whatever the intent; the booking
steps resume the next turn if there is interest and no decline. Only an explicit ask to book or be called may be
followed by the next required booking question in the same turn (pace.ts keepsBookingQuestion, used by the turn plan,
the typed strip, Live voice and the chatWithAgent instant path). evaluation/model-input-baseline-helpful-first.json is
restored to its state before v0.79: bridal-checked-price and garden-checked-price request 2 say "Do not ask a question
this turn" again. All three baselines are now as they were before v0.79. One test changed because the rule made it
wrong: tests/server/e2e-voice.test.ts "6.1.1 audit, voice" (added in v0.79) expected the flow's question on a price
question; it now expects none there and the flow's question on the next turn.

## Audit fixes (2026.12.15v0.10): source titles out of Live's topic list

QA finding F2: the conversation topics list given to Live, and the typed "go back to" offer, named topics by
knowledge source titles. A visitor could see or hear a title such as "QA-Sentinel alterations price list.pdf". Topics
are now named in the visitor's own words from the question that opened them (conversation-threads.ts
visitorTopicName). The source title still tells topics apart internally and in the staff summary.

All three model-input baselines and the persona baseline were regenerated after review. The only differences are in
the TOPICS IN THIS CONVERSATION block:

| Snapshot | Before (source title) | After (visitor's words) |
|---|---|---|
| model input, bridal-multi-turn | Opening hours and appointments | the fitting |
| model input, bridal-voice-question | Opening hours and appointments | open on Saturday |
| model input, garden-voice-checked-price | Rooms and prices | small garden office |
| persona, 32 cases | Services, prices and hours | the visitor's question words, for example "the standard visit" or "plus size wedding dresses" |

Because of these changes, the plain baseline is no longer byte identical to 3e6eab9. It is identical apart from these
topic names.

Live voice instructions also gained one line in the TOPICS IN THIS CONVERSATION block:

- Name a topic only in the words listed here. Never say the name of a document, file or page.

## Audit fixes (2026.12.15v0.12): stop, safeguarding and website endings

- Finding 13: no next-step message is chosen, sent or spoken once the visitor has asked the assistant to stop
  (conversation.visitor_control), or once a safeguarding signal is on the conversation (conversation.safeguarding,
  which includes a visitor who may be under 18). The check is in chooseNextStep, which serves typed chat, converse,
  Live typed and Live voice.
- Finding 14: a website name with any ending of 2 to 24 letters (thedressingrooms.bridal, tdr.travel/offers) is
  never spoken and cannot be saved as a spoken version. Abbreviations (e.g., i.e., St., a.m., p.m., etc.) and
  decimals (9.30, £1.50) are ordinary speech. The fallback sentence splitter no longer splits after St., Dr., e.g.
  and similar abbreviations.
- No instruction text changed, so no baseline was regenerated.

## Move booking switch (2026.12.15v0.41)

Paul's decision (15/12/2026): the business can switch Move booking on or off for its workspace.

- Where: Calendar, under **Moving bookings**, the switch **Let your team move bookings**. Detent staff see the same
  switch read-only on the customer's Calendar and in the Staff controls card.
- Default: on for every workspace, existing and new. It is stored as `booking_move_enabled` on the workspace record
  (with `booking_move_changed` {at, by}); a missing value is read as on, so no migration or backfill is needed and
  nothing changes for a workspace until someone switches it off.
- Who can change it: the business's owner or a workspace admin (manageInternalCalendar `setMoveSwitch`). Detent staff,
  team members, other customers and pilot share-link sessions that are not customer admins are refused. Each change is
  in the staff audit log as `booking_move.set`.
- While it is off: Move booking is hidden on Calendar, on appointment leads and on callback leads (each says why), and
  the server refuses `moveTimes` and `move` with 403 "Move booking is switched off for this workspace. An owner or admin
  can switch it on in Calendar, under Moving bookings." before anything is read or changed. A move is checked again under
  the booking lock when it claims its new time, and the switch is changed under that same lock, so a move either
  claimed its time before the switch went off (it then finishes or is undone as normal) or is refused untouched. The
  booking maintenance sweep still finishes or undoes interrupted moves and sends their emails while the switch is off.

## Tests changed

- tests/server/early-answer.test.ts: the expected early-answer payload no longer carries `sources`. This is a new
  requirement: visitors are never shown which knowledge source an answer came from.
- tests/server/booking-options.test.ts: the review dates of how-visitors-book and conversations are pinned to
  2026-12-15. Both articles were reviewed again for this build. The other articles stay pinned to 2026-12-09.
- tests/server/next-step-messages.test.ts: the spoken fallback expectations "Visit to book." and "Our guide is at, have
  a look." were wrong. Each kept a sentence with a hole where its address had been. Audit finding 3 drops such a
  sentence instead.
- tests/server/conversation-threads.test.ts and tests/server/e2e-voice.test.ts (QA F2):
  - Offers and the Live topic list now use the visitor's words ("cathedral veils", "garden offices", "the appointment to
    see the cathedral veils") instead of the source titles ("Cathedral veils", "Garden offices").
  - Topic records written by hand in two tests now carry a name. A topic without one, stored before this fix, is never
    offered.

- tests/customer-ui.mjs (v0.41): the check "the Command Centre passes Detent staff mode to Leads and Calendar" matched
  the whole `<CalendarPanel .../>` tag, so adding `onWorkspaceChange={update}` (the Move booking switch updates the
  console's workspace so Leads follows it) broke the text match though staff mode is still passed. The expected tag now
  includes the new prop; the behaviour checked is the same.
- tests/server/booking-move.test.ts (v0.41): the fixture's handler service now has `list()` on each entity, as
  conversation-search-delete.test.ts does, because the switch writes a staff audit event and the audit chain reads its
  head with `list()`. No existing assertion changed.
- tests/workspace-navigation.mjs and tests/customer-ui.mjs (v0.41): BookingMoveSwitch is added to the stubbed child
  components, like every other child.
- tests/customer-ui.mjs and tests/spec31-ui.mjs (6.1.1, v0.131): ClosingMessageCard (rendered by Instant replies) and
  ClosingMessageField (rendered by ConversationWebPanel and the simple flow editor) are added to the stubbed child
  components, like every other child; without them the harness stops with "is not defined". The widget mounts get the
  real closingBubble and replyBubbles helpers from src/lib/closingMessage.js, as they do replySourceView. No existing
  assertion changed. The card and the field have their own new checks in the same files.

- 2026.12.16v0.68 (6.1.1), each because the product owner's decision made the old expectation wrong:
  - tests/server/next-step-messages.test.ts, "6.1 Helpful first: the instructions require one relevant follow-up
    question" (was lines 417-437): it asserted the replaced 6.1 wording ("end most replies with one short, relevant
    question of your own"). Rewritten as "6.1.1 Helpful first: do what was asked first, at most one question and only
    when it helps"; the sector topics checks are kept.
  - tests/server/next-step-messages.test.ts, "6.1 Book actively and workspaces with no pace": the two frozen
    instruction hashes are re-frozen, because the can't-help rule applies on every pace. It now also checks the rule is
    there and "check with the team" is gone. The two turn plan hashes are unchanged.
  - tests/server/next-step-console.test.ts: the pace option detail and the help checks matched the 6.1 copy ("answers
    first, then asks one short, relevant follow-up question", "still asks that follow-up question"), which is
    reworded. They now match the 6.1.1 copy, and check the 6.1 wording is gone.

- 2026.12.16v0.72 (6.1.1 page links): tests/server/e2e-voice.test.ts test 1 listed the four voice tools; a workspace
  with cards off now also has show_links, so the list was wrong for 6.1.1 and now has five (title says "its tools").

- 2026.12.16v0.74 (release audit): tests/server/next-step-messages.test.ts used "Do you have lace dresses?" as a
  message that is not a specific request in four places (6.1 follow-up kept, 6.1.1 specific request, never two in a
  row, Live typed multi-turn). The audit made "do you have ..." a specific request, so those messages now read "I am
  looking for a lace dress." The expectations are unchanged.

No other existing test was changed. New tests are in tests/server/next-step-messages.test.ts. The page link tests are in tests/server/chat-cards.test.ts and tests/server/e2e-voice.test.ts.

## Build 6.1.1: phone voice session (2026.12.16)

Only a phone on its own loudspeaker (`formFactor: 'phone'` from the widget, not on a headset) under the Recommended
turn detection gets a different Realtime session. Every other voice session is byte for byte the 6.1 one: 35 sessions
(computer, unknown, tablet or speakerphone, the built-in phone class without a form factor, wired and Bluetooth headsets,
each with five owner settings) were compared as JSON between 7e4e74b and this change, with no difference.

| Device | turn_detection |
|---|---|
| Computer, tablet (6.1, unchanged) | server_vad, threshold 0.6, prefix 300 ms, silence 650 ms, create_response true, interrupt_response true |
| Headset (6.1, unchanged) | semantic_vad, eagerness high, create_response true, interrupt_response true |
| Phone on its speaker (new) | server_vad, threshold 0.8, prefix 400 ms, silence 650 ms, create_response false, interrupt_response false |

On a phone Engage confirms real words (and at least 300 ms of speech) before it stops the answer or asks for a reply
(server/shared/phone-voice.ts), and recorded clips are not used. Noise reduction stays far_field.
