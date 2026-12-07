# Visitor memory (returning visitors, with consent)

Recommendation 8. A returning visitor can be greeted with what they asked about last time, but only if they chose to be remembered on that device. It is off unless the visitor opts in.

## What the visitor sees

- The chat has a **Privacy and memory** section with an unticked option: **Remember this conversation on this device**.
- Ticking it saves a random 32-byte key in the browser's local storage, separately for each assistant (`detent_memory_<embed key>`). Every storage access is guarded; if the browser blocks storage, nothing is remembered and the visitor is told so.
- Unticking it, choosing **Forget me**, or typing **forget me** in the chat removes the key from the device and asks the server to forget. The reply states the real outcome: either memory was cleared, or there was nothing to clear. If the server cannot be reached, the widget says the key is gone from the device but forgetting could not be confirmed.

## What the server stores

- Only `digestToken('visitor-memory\n' + token)` as `memory_digest`, plus `memory_consent_at`, on the conversation. The raw token is never stored. No schema change: these are fields on the existing Conversation JSON document.
- When a **new** conversation starts with a valid token (text in `chatWithAgent`, live voice in `manageLiveVoice`), `server/shared/visitor-memory.ts` looks for the most recent earlier conversation in the **same workspace** with the same digest that is not anonymised, not forgotten, and whose last activity is inside the workspace's conversation retention period (1 to 30 days, default 30).
- Only these confirmed facts are copied into the new conversation state, with source `memory`:
  - `service.need`, only if it is 60 characters or fewer, contains no digits and no `@`;
  - `booking.preferred_time`;
  - `booking.meeting_format`.
- Contact details, budget and every other fact are never carried. Nothing is looked up across workspaces. The new conversation records `memory_recall` (when, which concepts, the recalled need) but not the source conversation id.
- Consent ticked after a conversation has started is recorded on the next turn.
- v0.7 proactive messages: when an enabled proactive message in the workspace uses `{{first_name}}`, `getWidgetConfig` resolves the same memory token to the most recent eligible source conversation (same rules: same workspace, consented, inside retention, not forgotten) and sends the first word of its contact name as `proactive.fn`. It is used only to fill the token on the host page, is never cached in host storage, never enters model context and is not stored on the new conversation. Without the token, or without a name, the token's fallback text is shown.

## Greeting

When memory was applied, the opening begins `Welcome back. Last time you asked about <need>.` and then continues normally:

- text: the first assistant reply is prefixed (the configured greeting is shown by the widget before the conversation exists);
- live voice: `voiceOpening` in `server/shared/mode-switch.ts` prefixes the spoken greeting, and the first text reply does not repeat it.

Recalled preferences are settled facts, so the question selector does not ask for them again.

## Forgetting

- Chat phrase `forget me` (also "please forget me") and the `manageVisitorMemory` endpoint (`action: 'forget'`, authenticated by the widget key, allowed origin and the device's memory token; the current conversation is included only with its session token).
- Both clear `memory_digest` and `memory_consent_at` on every conversation in that workspace with that digest and set `memory_forgotten_at`. A conversation marked forgotten is never re-linked; if the visitor opts in again, remembering starts from their next conversation.
- Earlier transcripts are not deleted by this action; they stay under normal retention. Only the link that allows recall is removed.

## Retention and erasure

- Memory never outlives the source conversation's retention: an expired or anonymised source is never used, even if the browser still holds the key. Retention anonymisation replaces the conversation document, which also drops its `memory_digest`.
- Closing a customer deletes its conversations, and so its memory.

## Business responsibility (UK GDPR)

The business must cover this optional memory in its privacy notice: that it is off unless the visitor opts in, what is kept (a device key and a digest linking conversations; a short topic, preferred time and meeting format), how long (the conversation retention period) and how to withdraw (untick, Forget me, or type "forget me"). Storing the key on the visitor's device is done only at the visitor's request. Engage provides the controls; it is not a compliance certification.

## Tests

`tests/server/visitor-memory.test.ts` covers consent, tenant isolation, the allowed facts, the greeting text, forgetting, anonymised and expired sources, and digest-only storage.
