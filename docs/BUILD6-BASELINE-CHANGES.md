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

No other existing test was changed. New tests are in tests/server/next-step-messages.test.ts.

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
