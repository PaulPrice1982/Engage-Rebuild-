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
| Delivery estimates | `server/shared/commerce/delivery-date.ts`, bank holidays `server/shared/commerce/bank-holidays.ts` |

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
* A payment attempt's parameters are fixed and stored with the attempt (`payment_sessions`, event
  `payment_attempt_created`) before the provider is called: its expiry (the payment timeout, never past the hold,
  raised when needed to Stripe Checkout's 30 minute minimum plus a 30 second margin, measured from the real clock
  even when the scheduler's clock for the tick is older), its `success_url` and `cancel_url`. A repeat of the same
  attempt therefore sends identical parameters with its `Idempotency-Key`, as Stripe requires.
* A stored attempt that never opened is reused only while it still has at least Stripe's 30 minute minimum left on the
  real clock. Otherwise it is marked abandoned (shown to staff as "abandoned before it was shown to the visitor", not
  as being started) and the next attempt, `pay:<n+1>`, is planned with a new key and new parameters.
* The attempt number comes from the attempts stored on the order, not from the count of opened sessions: a planned,
  never-opened highest attempt is resumed with its own key, and otherwise the next number after every stored attempt
  is used, so a key used by an abandoned or failed attempt is never sent again, even after repeated crashes.
* The sweep also resumes a reserved order left with no payment under way. It reads the last session's real status
  from the provider first: paid completes the order; open points the visitor back at that page (an attempt planned
  since is abandoned, so there are never two pages to pay on); otherwise the next attempt starts. A status that
  cannot be read leaves the order for the next sweep.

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

### Delivery estimates (2026-12-09)

The assistant confirms an order with its number and an **estimated** delivery date, worked out only from the business's
rules in Settings > Shop and payments > Delivery estimates; with no transit days for the chosen option nothing is said
about a date.

* Rules (`CommerceSettings.delivery`, inside the settings record's JSON, no column of its own): dispatch days (ISO 1 to
  7, default Monday to Friday), cut-off (`HH:MM` Europe/London, default 14:00), processing days (default 0), transit
  `{title,min_days,max_days}` per delivery option, close-downs `{from,to}`. Checked by `validDeliveryRules` on save.
* `estimatedDelivery(settings, optionTitle, orderedAt)` returns `{earliest, latest}` (ISO dates) or null. The order
  counts from its London date if placed before the cut-off on a dispatch day (a ticked weekday that is not a bank
  holiday or close-down), else from the next dispatch day; processing days add dispatch days; transit adds working
  days (Monday to Friday, not bank holidays; close-downs stop dispatch only). Outside the embedded bank holiday years
  (2026 to 2028, from gov.uk `bank-holidays.json`, England and Wales; refresh yearly) it returns null.
* Delivery options: connectors return `delivery_option` and `delivery_options` in `Totals` (Shopify: the
  `availableShippingRates` titles for the basket and address; test store: its own lines, Standard and Express). The
  visitor chooses with `choose_delivery` (widget radio, or words in the chat); the option is in the quote hash, so a
  change needs fresh consent. The quote carries the estimate worked out when it was built.
* On payment (`paymentSucceeded`) the estimate is worked out again at that moment and stored on the order as
  `delivery_estimate` `{option, earliest, latest, text, worked_out_at}` inside the order JSON (no SQL change). The paid
  and confirmed messages, the order view, the staff order list and trail, and Settings > Recent orders show it.

### The chosen delivery rate and the total (2026-12-09)

The total the visitor confirms is the total the store charges, for the delivery option they chose.

* Shopify `quote`: `draftOrderCalculate` lists `availableShippingRates`; the chosen rate (by title, else the first) is
  sent back as `shippingLine: {shippingRateHandle}` (or `{title, price}` when Shopify gives no handle) and Shopify
  calculates again. Shipping (`totalShippingPriceSet`), tax and the total (`totalPriceSet`) come from that second
  answer. Calculate sends the same price-affecting fields as create: the lines, the email and the shipping address.
  A null `shippingLine`, or one whose title is not the chosen rate, refuses the quote (`rate_not_applied`). The handle
  is kept on the quote (`delivery_handle`), with the rate's own price (`delivery_rate_minor`), so a rate without a
  handle is sent to create as exactly the `{title, price}` calculate was given. In `delivery_options` the chosen
  option carries the shipping Shopify charged after calculating; the others carry the price Shopify lists.
* Before consent (`giveConsent` with the store): the store quotes again for the same lines, address and option. Any
  difference in subtotal, delivery, tax, total, currency or option rebuilds the summary from the store's answer and
  refuses consent with `total_changed`, so the visitor confirms the new total.
* Before payment (`advance`, step 6): the store quotes again; a different total cancels the order with `total_changed`,
  reopens the basket and builds a new summary. `draftOrderCreate` sends the same `shippingLine` (with the fresh
  handle) and reads the draft's `totalPriceSet`; a total other than the agreed one deletes the draft and does the same.
  `startPayment` refuses an order whose `amount_minor` is not its quote's total. A draft that cannot be deleted is
  cancelled twice more and then flagged as `store_order_not_released` for staff.
* No endless re-consent: if the store's order total differs while its own quote still matches the confirmed summary,
  the visitor is asked once more. The second time the order is cancelled with `store_total_mismatch`, flagged for
  staff (with the customer's email), the visitor is told a member of the team will help, and the basket
  (`checkout_blocked`) refuses consent with code `handover`.
* Stripe: `createSession` takes the consented quote (`totals`). The delivery line is the quote's delivery option (plus
  tax when the store adds it on top); the quote's total must equal the amount and the lines must add up to it, or no
  session is created (`amount_mismatch`). Stripe's `amount_total` is still checked against the order total.
* Delivery choice in words: `choose_delivery` runs only on a clear choice ("Express please", "switch it to express"),
  never on a question ("is express faster?"), in the chat, for a model proposal and in Live (typed and voice), where
  it is a card tool behind the same guard.
* The delivery estimate counts from the provider's paid time when it reports one: the Stripe event time (or the
  charge time from an expanded `latest_charge` on a status check or reconciliation), Shopify's `processed_at`, the
  test provider's settle time. A time in the future or before consent is ignored and the current time used.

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

* `tests/server/delivery-date.test.ts`: the estimate rules (cut-off, Friday afternoon, BST change, Christmas and New
  Year, close-downs, processing days, ranges, no configuration, Saturday dispatch) and settings validation.
* `tests/server/commerce.test.ts`: every transition (allowed and refused), each failure path, duplicate clicks and
  parallel requests, replayed and reordered webhooks, signature rejection (wrong, missing, stale, altered body), tenant
  isolation, consent invalidation, purchases off, order status identity checks, credential handling, the chat hook,
  reconciliation, and the Shopify and Stripe connectors against fixtures in `tests/fixtures/commerce/`, including the
  chosen Shopify rate's handle in calculate and create, matching totals, and a changed total forcing fresh consent.
* UI: `tests/customer-ui.mjs` (chat shop), `tests/spec31-ui.mjs` (console), `tests/workspace-navigation.mjs`.
* Live check harness and release gate: `tests/server/commerce-live-check.test.ts` runs the live check functions against
  stub Shopify and Stripe APIs through the real connectors (pass, fail and skip, the test-mode and development-store
  refusals, cleanup on failure, no secret in the output) and checks the staff console's live checks record.
* End to end: `pnpm test:e2e:commerce` (`node --import tsx scripts/e2e-commerce.mjs`; needs Chrome, see the script header). It drives the widget through search, upsell, basket edit, delivery details, the estimated delivery for the chosen delivery option (and choosing another), consent, the test payment page, the confirmation with the order number and estimated delivery (also checked on the stored order), return and reload.

## Not verified against live services

The Shopify and Stripe connectors are written from the documented API shapes (Shopify Admin GraphQL `2025-01`,
Stripe API `2024-06-20`) and tested against fixtures. Before switching a real retailer on, run these with real
accounts. `scripts/commerce-live-check.mjs` runs them; see "Running the live checks" below.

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
10. With several `availableShippingRates`, choose the second rate in the chat. Check that `draftOrderCalculate` accepts
    `shippingLine: {shippingRateHandle}` with the handle from its own first answer, and that its second answer has
    that rate in `shippingLine.title` and in `totalShippingPriceSet`, with tax on shipping included. Check that
    `draftOrderCreate` with the same handle gives a draft whose `totalPriceSet` equals the total shown in the chat.
    Check that the Stripe Checkout `amount_total` equals it too, and that the handle is still accepted a few minutes
    later (before consent and at the final check). Also check a rate without a handle (a custom line with title and
    `price`; `price` is deprecated in favour of `priceWithCurrency` in later versions). Then change the rate's price in
    Shopify after the summary is shown. Placing the order must give a new summary to confirm, and nothing must be
    created or charged on the old total. Check also that `draftOrderCalculate` accepts `email`, and that its
    `shippingLine` comes back null when a rate is not applied.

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
8. `expand[]=payment_intent.latest_charge` on a Checkout Session read, `expand[]=latest_charge` on a payment intent
   and `expand[]=data.payment_intent.latest_charge` on the session list are accepted with the restricted key, and the
   charge's `created` is the paid time used for the delivery estimate.

## Running the live checks

`scripts/commerce-live-check.mjs` runs the checks above against a real Shopify development store and a real Stripe
account in test mode. It calls Engage's own connector code (`connectors/shopify.ts`, `connectors/stripe.ts`) and
webhook verifiers, reports each numbered check as PASS, FAIL, SKIP or MANUAL with the reason, and removes what it
created. It never needs a real customer, a real card or live money.

### 1. Create a Shopify development store and an app

1. In a Shopify Partner account (free), choose Stores, Add store, Create development store, and pick a store for
   testing. Give it a name such as `engage-dev`, so its address is `engage-dev.myshopify.com`.
2. In that store, under Settings, Shipping and delivery, make sure one shipping zone covers the United Kingdom with
   at least one rate, and that no zone covers Antarctica (or set `SHOPIFY_NO_SHIP_COUNTRY` to a country no zone
   covers). Check 3 needs one address that gets rates and one that does not.
3. Add at least one active product with a price, Track quantity switched on and some stock at a location.
4. Under Settings, Payments, switch on the test gateway (Bogus Gateway) for the manual store checkout step.
5. Create a custom app called Engage live check: Settings, Apps and sales channels, Develop apps. Give it these Admin
   API scopes: `read_products`, `read_inventory`, `write_draft_orders`, `read_orders`, which are the four Engage uses,
   and `write_orders`, which only the live check needs so it can cancel and archive its test order. A retailer's own
   app does not need `write_orders`. Install the app, then copy the Admin API access token (it starts `shpat_` and
   is shown once) and the API secret key. Shopify has been moving app creation from the store admin to its Dev
   Dashboard; if Develop apps is not offered, create the app there with the same scopes, install it on the
   development store and get its Admin API access token from there, following Shopify's current guide.
6. Webhooks for `orders/paid` and `orders/cancelled` to the Engage address shown in Settings > Shop and payments.
   Webhooks the app registers itself (`webhookSubscriptionCreate`, for example from Shopify's GraphiQL app) are
   signed with the app's API secret key, and check 7 can see them. Webhooks added in the Shopify admin under
   Settings, Notifications are signed with the key shown on that page instead, so enter that key as the webhook
   secret; the app cannot see them, so check 7 reports them as missing and you confirm them by hand.

### 2. Create a Stripe test-mode restricted key

1. In the Stripe Dashboard, switch to test mode, open Developers, API keys, and create a restricted key called Engage
   live check with: Checkout Sessions write, Payment Intents write and Events read (what Engage needs), plus Balance
   read (the script confirms test mode from `GET /v1/balance` before it creates anything) and Webhook Endpoints read (check 3). The key starts
   `rk_test_`. A live key is refused before any request is made.
2. Under Developers, Webhooks, add an endpoint at the Engage address shown in Settings > Shop and payments, for the six
   events in the "Connect your Stripe account" help article, and copy its signing secret (`whsec_`).
3. Note the account id (Settings, Account details, `acct_...`) for the record. The script fills it in when the key may
   read the account.

### 3. How the keys are supplied

Either way, the script never prints, logs or writes a key, token or signing secret, not even in part: every line and
the JSON file pass through a filter that removes the configured values and anything shaped like a Shopify or Stripe
key.

* **The environment's network secrets.** In an environment whose proxy adds credentials for named hosts, save the
  Shopify Admin API access token for the host `<store>.myshopify.com` in the `X-Shopify-Access-Token` header, and the
  Stripe key for `api.stripe.com` as `Authorization: Bearer`. The script then sends placeholders in those headers
  (`X-Shopify-Access-Token: shpat_placeholder`, `Authorization: Bearer sk_test_placeholder`) and the proxy replaces
  them. When `HTTPS_PROXY` is set, the script restarts itself with `NODE_USE_ENV_PROXY=1` so that Node sends its
  requests through the proxy. The webhook secrets are never sent to either host, so they can only come from
  environment variables; without them checks 7a and 3b are skipped.
* **Environment variables.** Set them for the one command only, in your own shell. Never put them in a committed file,
  a ticket or a chat.

| Variable | Needed for |
| --- | --- |
| `SHOPIFY_STORE_DOMAIN` | Every Shopify check (for example `engage-dev.myshopify.com`) |
| `SHOPIFY_ADMIN_TOKEN` | Shopify, unless the network secret supplies it |
| `SHOPIFY_WEBHOOK_SECRET` (or `SHOPIFY_API_SECRET`) | Shopify check 7a |
| `STRIPE_SECRET_KEY` | Stripe, unless the network secret supplies it |
| `STRIPE_WEBHOOK_SECRET` | Stripe check 3b |
| `SHOPIFY_TEST_PRODUCT_QUERY`, `SHOPIFY_TEST_VARIANT_ID` | Optional: which product to order |
| `SHOPIFY_TEST_EMAIL` | Optional: an inbox you can read, for the confirmation email |
| `SHOPIFY_NO_SHIP_COUNTRY` | Optional: a country the store does not ship to (default `AQ`) |
| `ENGAGE_SHOPIFY_WEBHOOK_URL`, `ENGAGE_STRIPE_WEBHOOK_URL` | Optional: the Engage webhook address the registered one must start with |
| `ENGAGE_PUBLIC_ORIGIN` | Optional: return address for the manual 3D Secure session |

### 4. The command

```
SHOPIFY_STORE_DOMAIN=engage-dev.myshopify.com node --import tsx scripts/commerce-live-check.mjs --json live-check.json
```

* `--shopify` or `--stripe` runs one provider; with neither, both run.
* `--json <file>` also writes the run summary to that file.
* `--allow-production-store` lets the read-only Shopify checks (1, 2, 3 and 7) run on a store that is not a
  development store. Without it such a store is refused, and with it the write checks are still refused.
* `--run-id <id>` sets the run id (otherwise the date, time and four random characters).

### 5. Reading the results

Each check prints its status and reason. The run ends with a summary, the cleanup it did, the manual steps, and, when
every automated check for a provider passed, the record to copy into `deploy/commerce-live-checks.json`.

* PASS: the check behaved as the connector expects. FAIL: it did not; the reason says what came back. A FAIL in the
  connector's behaviour (for example check 4 finding a second draft, or check 9 not finding the order) is a connector
  bug to fix before go-live; a FAIL in the setup (missing scope, shipping zone or webhook) is fixed in Shopify or
  Stripe.
* SKIP: not run, with the reason (a missing variable, a refused store, or an earlier step it depends on).
* MANUAL: needs a person; the steps are printed.
* REFUSED: a safety stop. A live key in `STRIPE_SECRET_KEY` is refused before any request. Otherwise nothing is
  created until `GET /v1/balance` answers `livemode:false`, even for a `_test_` key (the key the proxy injects may not
  be the one in the environment), and the Stripe checks stop as soon as any object comes back with `livemode:true`,
  closing any session it had created. Shopify write checks run only where `shop.plan.partnerDevelopment` is true.
* The exit code is 0 when no automated check failed, nothing was refused and cleanup finished, and 1 otherwise.

Every Shopify object the checks create is tagged `engage-live-check-<run id>`. At the end, whether the checks passed or
failed or the run was stopped with Ctrl+C, drafts are deleted and the test order is cancelled (restocked, no email to
the customer) and archived. Anything the cleanup could not remove is listed as FAILED under Cleanup, with its id, so it
can be removed in the Shopify admin. Stripe test sessions are expired, except the one left open for the 3D Secure step,
which expires on its own within an hour.

### 6. The manual steps

The script prints these with the addresses to use.

* Stripe 4, 3D Secure: open the printed test Checkout page and pay with Stripe's public test card
  4000 0027 6000 3184 (any future expiry, any CVC), complete the challenge, then repeat through Try assistant on Dev
  and check that the browser returns to `/api/commerce/return` and the chat refreshes with the store's order number.
  Repeat in the Payment Element if the customer will use it.
* Stripe 5, Apple Pay and Google Pay: switch them on in the Stripe Dashboard (test mode), register the widget's domain
  for the Payment Element, and check that the buttons appear in Safari with a card in Wallet and in Chrome with Google
  Pay.
* Shopify follow-up: the confirmation email reaches `SHOPIFY_TEST_EMAIL`; the store checkout handover opens Shopify's
  checkout for the same basket; paying there with the test gateway shows the order number in the chat (the
  `orders/paid` webhook arrives, verifies and carries `engage_order_id`); cancelling it in Shopify shows as cancelled in
  store in Engage.

### 7. Recording a pass

After a passing run and the manual steps, Detent staff fill in that connector in `deploy/commerce-live-checks.json`:
`passed` true, the run `date`, the `store` (`.myshopify.com` address) or Stripe `account` id, the `run_id` and who
recorded it (`recorded_by`), and commit it. The script prints the record to copy, with `development_store` (Shopify)
or `mode` (Stripe) and the `api_version` already filled in. A record counts as passed only when it has a `run_id`, a
`recorded_by`, a real calendar `date` that is not in the future, `development_store: true` (Shopify) or
`mode: "test"` (Stripe), and the `api_version` Engage uses now (`SHOPIFY_API_VERSION`, `STRIPE_API_VERSION`); when
Engage moves to a new API version the checks must be run again. Never put a key or secret there; a record that holds
anything shaped like one is ignored. In the staff console, Staff, AI & voice, the Shop and payments switch shows for each connector whether
the live checks have passed, and which connectors the customer has chosen. Switching Shop and payments on while a
connector has not passed is allowed but shows a warning, and every switch-on records the live checks status and the
warning in the staff audit log ("Shop and payments switched on: live checks status recorded").
