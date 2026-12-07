# Commerce (v0.7): selling through the assistant

Feature flag: `commerce_v1`. Off by default. It must be enabled for the environment (`ENGAGE_CAPABILITIES`) and switched
on per workspace by Detent staff (AI & voice > feature switches > Shop and payments). Separately, the retailer switches
**purchases** on or off in Settings > Shop and payments; with purchases off the assistant still answers product, stock
and order questions and still offers support (OPS-03).

## What was built

| Area | Where |
| --- | --- |
| Order state machine, audit trail | `server/shared/commerce/state-machine.ts` |
| Purchase steps 6 to 14 and failure paths | `server/shared/commerce/orders.ts` |
| Basket, quote, consent | `server/shared/commerce/basket.ts` |
| Conversation tools (model proposes, server validates) | `server/shared/commerce/tools.ts` |
| Chat hook for text and voice | `server/shared/commerce/gate.ts` (no-cost shopping-turn check) and `chat.ts`, loaded by `server/functions/chatWithAgent/entry.ts` only for shopping turns |
| Signed webhooks | `server/shared/commerce/webhooks.ts`, routes in `server/shared/commerce/routes.ts` |
| Reconciliation | `server/shared/commerce/reconcile.ts`, scheduled by `server/runtime/commerce-schedule.ts` |
| Connectors | `server/shared/commerce/connectors/` (test store, Shopify, Stripe) |
| Credentials | `server/shared/commerce/credentials.ts` |
| Widget actions | `server/functions/shopWithAgent/entry.ts`, UI `src/components/widget/ShopPanel.jsx`, `StripePayment.jsx` |
| Console | `server/functions/manageCommerce/entry.ts`, UI `src/components/commerce/` |
| Tables | migration `database/011-commerce.sql` (rollback `database/rollback/011-commerce.sql`) |

### Order states

```
draft -> pending -> reserved -> paid -> complete
   \         \          \  \
    cancelled cancelled  \  payment_failed -> reserved (retry) | paid (late success) | cancelled
                          cancelled
```

* Every change runs under the order's lock on the freshly read record, is checked against the allowed transitions,
  numbered (`state_version`) and appended to `CommerceOrderEvent` with the idempotency key that caused it. Events are
  hash-chained per order (`seq`, `prev_hash`, `hash`); staff see whether the trail verifies.
* A repeat of a step with the same key is a no-op. An event that would move an order backwards (late or reordered
  webhook) is refused. `paid` can only become `complete`: Engage never cancels a paid order.
* Idempotency keys: order `engage:<basket>:<quoteHash>`; store pending order `engage:<order>:pending`; reservation
  `engage:<order>:reserve`; payment attempt `engage:<order>:pay:<n>` (sent to Stripe as `Idempotency-Key`); mark paid
  `engage:<order>:markpaid`; webhooks `<provider>:<event id>` (each provider event processed once).

### The 16 steps and the failure paths

| Spec step | Engage |
| --- | --- |
| 1 to 5 discovery, basket, quote | live store reads only; one basket per conversation; quote hash covers lines, prices, delivery, tax, total and postcode |
| Consent | explicit words ("place the order") or tick plus Place order, for one quote hash; "yes", "ok" and hedged words get the total read back |
| 6 final check | price or stock change cancels the draft, reopens the basket with the new figures and asks again |
| 7 pending order | one retry with the same key, then handover; nothing charged |
| 8 reservation | failure cancels the store's pending order and returns to the basket |
| 9 payment | Stripe Checkout, Stripe Payment Element, store checkout handover or test payments; provider down releases the reservation |
| 10 result | signed webhook, or a status check (widget polls every 5 s while a payment is open; before any retry or cancel) |
| 11 mark paid | failure leaves the order Paid with `store_status=pending_confirmation`, flagged to staff, healed by reconciliation |
| 12 to 16 | the store emails the customer and syncs accounting; Engage shows only the store's confirmed order number |

Reservation expiry runs every minute (and whenever the visitor's chat reads the order). A payment that succeeds after
an order was cancelled is never fulfilled silently: it is flagged `paid_after_cancel` for a refund decision.

### Credentials

Stored only as AES-256-GCM ciphertext under `TOKEN_ENCRYPTION_KEY`, with a key derived for commerce and the workspace
and credential name as associated data. The console shows only whether each is set and its last four characters. No
credential is logged, returned, written to an audit row or exception, or placed in a model prompt. Stripe sees card
details; Engage never does. A card number typed into the chat is removed from the stored message.

### Tenant isolation

Webhook URLs carry the workspace id; the event is verified with that workspace's secret and may only touch that
workspace's orders. Widget actions are bound to the conversation's session token and only resolve that conversation's
own orders. Order status lookups need the order number and the matching email, with five checks per conversation.

## Running it locally

* `ENGAGE_CAPABILITIES=commerce_v1` (plus whatever else you use), `TOKEN_ENCRYPTION_KEY` (base64, 32 bytes),
  `PUBLIC_ORIGIN` set to the address the browser uses (payment return pages and webhook addresses are built from it).
* Switch the feature on for the workspace (staff), open Settings > Shop and payments, keep the test store and test
  payments, switch purchases on, then use Try assistant: "Do you sell mugs?", add one, check out, pay on the test page.
* The test page offers Approve, Decline and a simulated 3D Secure check. Faults for tests are injected through a
  `CommerceTestRecord` of kind `faults` (see `connectors/test-store.ts`).

## Tests

* `tests/server/commerce.test.ts`: every transition (allowed and refused), each failure path, duplicate clicks and
  parallel requests, replayed and reordered webhooks, signature rejection (wrong, missing, stale, altered body), tenant
  isolation, consent invalidation, purchases off, order status identity checks, credential handling, the chat hook,
  reconciliation, and the Shopify and Stripe connectors against fixtures in `tests/fixtures/commerce/`.
* UI: `tests/customer-ui.mjs` (chat shop), `tests/spec31-ui.mjs` (console), `tests/workspace-navigation.mjs`.
* End to end: `pnpm test:e2e:commerce` (`node --import tsx scripts/e2e-commerce.mjs`; needs Chrome, see the script header). It drives the widget through search, upsell, basket edit, delivery details, consent, the test payment page, return and reload.

## Not verified against live services

The Shopify and Stripe connectors are written from the documented API shapes (Shopify Admin GraphQL `2025-01`,
Stripe API `2024-06-20`) and tested against fixtures. Before switching a real retailer on, run these with real
accounts.

### Needs a Shopify development store

1. A custom app with scopes `read_products`, `read_inventory`, `write_draft_orders`, `read_orders`; its Admin API
   access token and API secret key entered in Shop and payments (the live check runs a product search).
2. Product search query syntax (`title:*term* OR term status:active`) returns the expected products and variants,
   including `inventoryQuantity` and `inventoryPolicy`.
3. `draftOrderCalculate` with a shipping address returns `availableShippingRates`, and an address the store does not
   ship to returns none (Engage treats that as "does not deliver").
4. `draftOrderCreate` with `reserveInventoryUntil` actually holds stock, and `draftOrders(query:"tag:engage-order-<id>")`
   finds the draft on a retry (no duplicate draft).
5. `draftOrderComplete(paymentPending:false)` turns the draft into a paid order with a real number and sends the
   confirmation email; accounting sync follows the store's own setup.
6. `invoiceUrl` works as the store checkout handover, and the `orders/paid` webhook carries `note_attributes`
   `engage_order_id` (the draft's custom attribute) so the payment can be matched.
7. Webhook HMAC (`X-Shopify-Hmac-Sha256`) verifies with the app's API secret key; topics `orders/paid` and
   `orders/cancelled` are registered to the Engage address.
8. `draftOrderDelete` releases the hold when an order is cancelled before payment.
9. `orders(query:"tag:engage created_at:>=...")` lists Engage orders for reconciliation.

### Needs a Stripe test account

1. A restricted key (Checkout Sessions write, Payment Intents write, Events read) accepted by the live check
   (`GET /v1/checkout/sessions`).
2. Checkout Session creation with `Idempotency-Key`, `client_reference_id`, `metadata.engage_order_id`,
   `payment_intent_data.metadata`, `expires_at` (Stripe's 30 minute minimum) and a delivery line, with `amount_total`
   equal to the order total.
3. The webhook endpoint for the six events listed in the Stripe help article, and `Stripe-Signature` verification with
   the endpoint's signing secret.
4. 3D Secure test cards (for example 4000 0027 6000 3184) on hosted Checkout and in the Payment Element, returning to
   `/api/commerce/return` and the chat refreshing.
5. Apple Pay and Google Pay appearing where enabled (needs domain verification for the Payment Element).
6. `checkout.session.expired` and `/expire` on retry and cancel; `payment_intents/<id>/cancel` for the Payment Element.
7. Listing sessions for reconciliation (`GET /v1/checkout/sessions?created[gte]=...`). Payment Element payments are
   not listed by this call yet; reconciliation of Payment Element orders relies on webhooks and status checks.
