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

The bridal preset (server/content/bridal-preset.json) is unchanged in this build. Removing its starter replies' booking
questions would also change existing workspaces.

## Tests changed

- tests/server/early-answer.test.ts: the expected early-answer payload no longer carries `sources`. This is a new
  requirement: visitors are never shown which knowledge source an answer came from.
- tests/server/booking-options.test.ts: the help article's `reviewed_at` is compared as "on or after 2026-12-09". The
  article was reviewed again for this build.

No other existing test was changed. New tests are in tests/server/next-step-messages.test.ts.
