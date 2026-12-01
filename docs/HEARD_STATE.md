# Heard-state and cancellation (P2-04)

## What counts as heard

Only a played receipt from the browser. A segment that was generated, queued, cut off or never sent is not heard. Each response is recorded once all its segments are settled (`voice_delivery` on the conversation, last 40): segments, how many were heard in order, and `played`, `partial` or `unplayed`. Segments of a reply that was interrupted and never sent count as not heard after a four-second grace for late receipts. Because the speech segmenter keeps a price and its qualification in one segment (CH05), a claim is never recorded as heard without its condition.

## Booking read-back

The read-back is tagged with the form version it describes. Before acting on a spoken turn, the live session waits up to 1.5 seconds for that read-back's receipts and passes the result to the form. A spoken yes sends the request only if the read-back for that exact version was heard in full; otherwise the details are read again and nothing is started. Evidence from another process (`review_delivery` on the conversation) is honoured the same way. Typed confirmations are not held by audio delivery, because the details are on screen.

## Commit

Under the same lock that records the action attempt, the form must still be waiting to send, at the confirmed version, with consent, with the same details digest, the live turn still current, and the conversation's input revision unchanged since the turn began. If anything differs, nothing is sent and the form returns to its read-back for a fresh confirmation.

## Stopping speech

Stopping or interrupting speech never cancels an action that has started: the provider call completes and its outcome is recorded in the action ledger (CH03). A submission reply carries `actionResult`; if that reply was cut off, its outcome is spoken at the start of the next reply.

## Stale work (existing evidence)

Out-of-date chat replies are refused by input revision (CH03), stale availability and extraction results are refused by form version, and an interrupted voice turn's reply is never spoken.

## Not verified here

Receipt timing on real devices, and whether 1.5 seconds is enough on mobile networks. A slow receipt makes the assistant read the details again rather than send, which is the safe failure.
