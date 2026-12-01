# Structured commercial evidence (P2-05)

`server/shared/commercial-facts.ts` turns each price sentence in the approved passages retrieved for a turn into a typed fact: product, amount and currency, price type (from, fixed, range), VAT (included, excluded, unstated), charging basis (one-off, per hour, day, week, month, year, person, session, unit), conditions, exclusions, eligibility, source, source version and last update. Facts are derived from the same tenant-scoped retrieval as the answer, so another business's prices can never enter.

## Before a price is shown or spoken

1. The product the visitor means is resolved. Articles, plurals and spoken sizes ("three by four") normalise; one wrong letter in a word of five or more letters is tolerated ("studdio"); sizes must match exactly. Several equally good matches are ambiguous; none is none.
2. Every amount in the answer must exist in an approved fact (the existing exact-value check stays), belong to the product named in that sentence or the product asked about, and keep the fact's price type, VAT, basis, exclusions and eligibility.
3. If anything fails, the answer is replaced: by the approved wording of the requested product's price; by "Which one do you mean: …?" when the name was ambiguous and the answer priced only some of them; or by "I can't confirm that price…" when no single product can be identified, or the price is older than the workspace's `price_max_age_days` (off unless set).

The turn trace records `commercial: ok` or `replaced:<reasons>`.

## Live availability

Appointment and callback times come only from the calendar tool already used by the request form. No stock or product-availability tool exists in Engage; availability stated in Knowledge is treated as ordinary approved text, not as live.

## Limits

Product names come from the words before the price in the same sentence. Prices written in tables, or without a product name in the sentence, attach to the source title, which may be too broad; the check then falls back to approved wording more often. Typed facts are derived on each priced answer rather than stored, so they always match the current approved text.
