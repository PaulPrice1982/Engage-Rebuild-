# Flexible conversation (P2-06)

## One message, several things

`server/shared/turn-intents.ts` splits a message into its questions and statements (a comma before a question word starts a new clause) and extracts booking preferences it states: a preferred time (next week, a weekday, mornings, after 3pm…) and a meeting format (video, phone, in person). "Could we do Friday?" states a preference; "Is video possible?" only asks. A correction inside one sentence keeps the replacement; a negation ("rather not do video") is respected within its own clause.

- **Chat** records the preferences as visitor facts (`booking.preferred_time`, `booking.meeting_format`) on every turn, alongside contact details.
- **A request form started later** takes the preferred time as its preference and maps the format onto the business's own meeting-format question only when one of its options matches. When a form starts with a known time it checks availability straight away.
- **An active request form** that receives a question with preferences keeps the preferences, answers the question through the normal chat path, and continues from its next needed step. When several times fit a broad preference such as "next week", it asks "I have several times for next week. Which day and time would suit you best?" rather than repeating its opening question.
- **Answer-only visitors.** "Just wondering", "only want to know", "not looking to book" set `engagement.mode` to answer only: no qualification, no early extraction, no booking offer until the visitor asks to book.

## Conversation Web

Steps can now carry exit conditions (skip when known) and memory updates. A step whose exit conditions hold is passed through, so steps are options rather than a script. Memory is kept in `web_memory`, separate from visitor facts, and conditions read it as `memory.<key>`. Every intent in a message is recognised in the order it was said, the first leading route selection. A finished side route hands back to the suspended route. The step editor has a "Skip this step once these details are known" field; memory updates are not yet editable in the console.

## Transcript ingestion

Unchanged from CH09 and CH10: redacted, quarantined proposals; deduplication by intent; conflicts and evidence gaps flagged; simulation and customer approval before publication; nothing is learned from live conversations.
