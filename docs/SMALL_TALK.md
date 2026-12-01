# Small talk (Next 4)

The assistant used to decline anything outside the business with the scope boundary reply. With small talk switched on, a purely social message gets a short, warm reply that steers back to how the assistant can help. It is off by default.

## What it does

When a chat turn produces no business answer and the whole visitor message is social, the assistant replies in one or two sentences and returns `answerStatus: 'small_talk'`. Social means:

- greetings
- how are you
- thanks
- compliments
- who or what the assistant is (the reply must say it is an AI assistant)
- light chat about the weather or the day
- a request for a harmless joke

The check is clause by clause (`socialKind` in `server/shared/small-talk.ts`). "Hello, how much is a garden office?" is not small talk, because one clause asks a question.

## What it never does

These keep the existing decline:

- requests for facts or general knowledge
- news
- prices
- other businesses or competitors
- medical, legal, financial or safety advice
- opinions on people or politics
- abusive messages

The generated reply is validated before it is used (`validateSmallTalk`). It is rejected, and the existing decline used instead, if it contains:

- digits, number words, currency, a percentage, a URL or an email
- a business claim (offers, services, prices, hours, team and similar) or wording from the approved Knowledge passages looked up for the turn
- a promise of action (booking, calling, emailing, passing on, "I will")
- more than two sentences, or an em dash
- for "who are you", anything that does not say it is an AI assistant

Small talk returns text only. On a small talk turn the handler discards the turn's pending conversation-state changes, skips qualification and the Conversation Web, writes no pending question and keeps the current handoff scope. It never opens a callback, booking or request form. A model error or timeout falls back to the decline.

## How to switch it on

Both are needed:

1. Detent enables the capability: add `small_talk_v1` to `ENGAGE_CAPABILITIES` for the environment, and to the workspace's `capabilities` list.
2. The business owner ticks **Friendly small talk** on Assistant and selects **Save assistant**. This stores `small_talk: true` on the workspace through `updateAgentSettings`. The option is shown only when step 1 is in place.

Removing either switches small talk off at once. No schema change: `small_talk` is an undeclared workspace field in the JSON document, so the pinned Dev schema review is unchanged.

## Voice

`small_talk` is in `CONVERSATIONAL_STATUSES` in `server/shared/native-voice.ts`, so the native voice layer may voice it. The reply still goes to the strict renderer if it contains any detail, which the validator already excludes.

## Tests

`tests/server/small-talk.test.ts` covers the gating, the classifier, the validator, the chat handler with synthetic data, the absence of state writes and the voice status.
