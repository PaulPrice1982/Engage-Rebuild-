# Day-one gating: features that are off must be off everywhere

Release v0.7 (first customer, go-live Tuesday 08/12/2026). Fixes REVIEW-STAFF findings 5, 10 and 14 and scope audit gap 10.

## Production setting for ENGAGE_CAPABILITIES

Set this exactly in the API and worker `.env` on production:

```
ENGAGE_CAPABILITIES=guided_handoff,voice_forms,live_voice,conversation_examples,conversation_web_v1,platform_guardrails
```

Why it matters: when `ENGAGE_CAPABILITIES` is not set, only the Dev address keeps its built-in features. Any other
address (production included) gets no features at all, so ChatGPT Live voice, spoken forms, guided handoff and the
Conversation Web are hidden from every customer without any error.

The list leaves out on purpose: `commerce_v1` (Shop and payments), `elevenlabs`, the voice pilots (`native_voice_v1`,
`native_claims_v1`), `small_talk_v1` and `streaming_answers_v1`.

The staff console shows this value under Command Centre, Overview, Platform settings, Features allowed in this
environment, with a warning when the variable is missing or leaves one of these out. The code holds the same list in
`PRODUCTION_CAPABILITIES` (`server/shared/capabilities.ts`); `tests/server/day-one-gating.test.ts` checks that this page and
`docs/GO-LIVE.md` match it.

## Plan features (per customer, Detent staff only)

| Feature | Key | Needs in ENGAGE_CAPABILITIES |
|---|---|---|
| Proactive messages | `proactive_v1` | nothing |
| Live conversations (human handover) | `live_handover_v1` | nothing |
| Detent Actions | `detent_actions_v1` | nothing |
| Shop and payments | `commerce_v1` | `commerce_v1` |

Each is **off for every customer** until Detent staff tick it: Command Centre, the customer, Staff, AI & voice, Detent
staff controls. The save goes through `manageStaffControls` (Detent staff only), which writes the staff audit log twice:
`customer.staff_controls_saved` (before and after) and `customer.feature_on` or `customer.feature_off` with the feature
name. Customers have no call that writes `Workspace.capabilities`.

While a feature is off for a customer:

- **Customer portal and staff view:** the menu item is hidden (`src/lib/workspaceNavigation.js`, `sectionEntitled`).
  Opening its address directly shows "not part of your plan" (`src/components/NotInPlan.jsx`); staff see where to switch it on.
- **APIs:** `manageProactiveMessages`, `manageLiveHandover` and `manageDetentActions` answer 403 with `notEntitled`.
  Staff can still read the Detent Actions overview and set its limits. `manageCommerce` keeps its existing refusal.
- **Website widget:** no proactive messages (`proactiveForWidget`), no proactive counts (`recordProactiveEvent`), no live
  handover offer (`handoverDecision`, `liveHandoverTurn`), an empty handover poll (`visitorLive`), no shop panel.
- **ChatGPT Live, typed and voice:** never given Detent Actions tools (`registerDetentActionTools`), and
  `runDetentAction` refuses as a second check.
- **Help:** Ask Detent hides the guides for the feature from the customer (`hiddenHelpKey`); staff see every guide.
- **Background work:** the commerce schedule skips the customer (`commerceAvailable`). The other three have no scheduled
  jobs; their alerts and runs happen only inside the paths above.

All checks read one function: `featureEntitled` in `server/shared/entitlements.ts`.

## Kill switches (REVIEW-STAFF 14)

The handover poll and the open report (`visitorLive`) and proactive counts (`recordProactiveEvent`) now obey all three
switches (platform, Detent per customer, the customer's own Assistant on website) and a suspended or onboarding account,
through `assistantOffReason`. `proactiveForWidget` also checks the platform switch.

## Audited Detent switch (REVIEW-STAFF 10)

- Finishing onboarding with Activate ticked records `kill_switch.detent.on` with who and why, and sets the same switch
  fields as `setDetentSwitch`.
- A customer created from the console customer list records `customer.created`.
- The generic console update still accepts only `status`, through `setDetentSwitch`.

## Go-live check

1. Platform settings shows no warning under Features allowed in this environment.
2. Open the bridal customer in Command Centre, Staff, AI & voice: Proactive messages, Live conversations, Detent Actions
   and Shop and payments are all unticked.
3. In the customer portal (customer account), the menu has no Live conversations, Proactive messages, Detent Actions or
   Shop and payments.
