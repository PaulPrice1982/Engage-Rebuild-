# Keep Ask Detent current

Tom requires a help review with every Engage change. This is a standing project instruction recorded in AGENTS.md. It is not an account-wide ChatGPT memory setting.

Before completing a change:

1. Check all affected customer and Command Centre articles in `server/content/engage-help.json`, including linked workflows and troubleshooting. Update every affected menu, button, default, restriction, permission, validation message and voice/booking behaviour. Add articles for new features. Do not describe examples or question-bank instructions as customer business facts.
2. Read the current code and screen labels. Describe what actually saves, publishes, assigns, reserves or sends, and distinguish drafts, requests, verified bookings and email delivery.
3. Review the complete guide when updating it. Remove obsolete statements rather than appending a contradictory correction. Record the article review date. If no help change is needed, explain why in the change description.
4. Run the relevant help access, publication and answer-retrieval checks alongside feature tests. Check that customers cannot edit shared help or access another tenant's records.
5. Dev activation runs `server/runtime/refresh-ask-detent-help.ts`. Bundled guides are available immediately with the release. Existing published overrides of supplied articles are refreshed once per changed supplied body; previous published copies and private drafts are retained. Intentionally hidden guides remain hidden. Custom guide keys are unaffected.
6. Verify the active software release and published Ask Detent instructions after activation. A staged package does not mean that the feature or its help is active. Live remains untouched unless separately authorised.

On 19 November 2026, all 59 supplied guides were reviewed. The audit covers the changes since Ask Detent was created: shared login/navigation, knowledge approval and imports, question collection/scope/supporting answers, percentage scoring and human bypass, team rotation, preferred callback times, local phone numbers and email punctuation, one editable confirmation, agent-led British voice and the 15-minute connection limit, calendar working hours/unavailable blocks, booking/email outcomes, and the customer onboarding wizard.
