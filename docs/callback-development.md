# Callback development release

The workspace **BD setup** tab now starts with callback settings. The existing qualification bank remains below it. **Customer CRM** is the in-workspace contact/callback area; platform **Customers** continues to administer customer accounts. A workspace is the website configuration boundary: all its approved embed origins share its published callback version. Separate website configurations require separate workspaces.

## Configuration and release

The platform default supplies mandatory email and international phone capture, optional name and privacy wording. A website can add up to 20 typed questions with required/optional answers, choice lists, bounded lengths and conditions against earlier fields. Core policy remains inherited. Reset restores a draft; explicit publishing creates an immutable version. Existing conversations keep their snapshot; new conversations use the latest published version. Draft preview uses mock times and never writes CRM or calendar records.

Default availability is Monday–Friday 09:00–17:00 Europe/London, a 15-minute callback, 10-minute buffer, two hours' notice and a 14-day horizon. These availability values are website overrides. The buffer occupies host capacity after the callback. The slot label shows its UTC offset during repeated DST hours.

Deployment leaves all unconfigured workspaces in manual follow-up mode. Canary live scheduling by connecting and publishing one synthetic/demo workspace first. Test real provider availability, reservation, cancellation and recovery there before publishing customer workspaces. Reset and publish manual mode to stop new scheduled requests; existing reservations remain in CRM and on the host calendar.

## Both calendar providers

Use the host's existing Engage account. The connected calendar account must match its verified sign-in email. OAuth tokens are encrypted server-side using the existing `TOKEN_ENCRYPTION_KEY` and are never returned to the widget. Publish tests availability and verifies the host still has workspace access; runtime also checks host access.

Microsoft 365/Outlook uses existing `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` and optional `MICROSOFT_TENANT_ID`. Register `PUBLIC_ORIGIN/api/oauth/outlook/callback` with delegated `offline_access User.Read Calendars.ReadWrite`.

Google Calendar uses existing `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, separately from Google sign-in. Enable Calendar API and register **`PUBLIC_ORIGIN/api/oauth/google-calendar/callback`** as an additional redirect URI. The new connection asks for `openid email`, `calendar.events` and `calendar.events.freebusy`, with offline access. Google app verification/test-user restrictions may apply to the configured OAuth project.

Both providers query live primary-calendar availability and create a private, busy **callback reservation** including the buffer. They create no attendees, meeting invitations, online meeting or telephone call. Calendar descriptions contain an opaque callback reference, not the visitor's contact details or transcript. API references: [Google free/busy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query), [Google event creation](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), [Microsoft event creation and transaction IDs](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0).

## Persistence and recovery

`Contact` is tenant scoped and matched on both normalized email and international phone. Details remain unverified. A matching contact never grants a visitor access to another conversation. Each confirmed submission creates a separate `CallbackRequest` with immutable answers, schema/config versions, consent, conversation, idempotency hash and calendar correlation. Staff-only detail links its originating conversation and other request records for the same contact.

The request/contact intent is committed before any provider write. A SQL application lock serializes creation and capacity holds across all workspaces sharing a host. Slots are rechecked live before reservation; requests and retries use stable Google event IDs or Microsoft transaction IDs. A failed/lost provider response or failed CRM finalization retains an uncertain hold and reports an unconfirmed result. Calendar writes deliberately execute outside the legacy HTTP-wide SQL transaction. The system cannot lock out simultaneous changes made directly in an external calendar; use a dedicated host calendar/account when exclusive callback capacity is needed.

Run `node --env-file=.env --import tsx scripts/recover-callbacks.ts` from the installed application directory every five minutes. Recovery uses the stored provider reference before making an idempotent retry, with bounded backoff and five attempts. A processing lease prevents concurrent recovery workers. Unknown holds remain until a verified result, cancellation or staff reconciliation; they never silently expire and free potentially occupied time. CRM highlights pending checks and provides **Check calendar and reconcile** and **Verify result for manual follow-up**. The latter checks the provider without creating an event and releases capacity only after no reservation is found. Failed cancellation can be retried. Investigate repeated queue warnings and pending CRM counts; no outbound alert/email is configured by this release.

The backend updater applies the additive SQL schema before stopping the service or replacing its code. Pass `-SqlMigrationCredential (Get-Credential)` when new tables require SQL administrator access; credentials remain in the administrator process and do not replace the restricted runtime account. It retains configuration and backups. Review `SQL_DATABASE` and `PUBLIC_ORIGIN` before manually applying a deployment. Rollback code from its backend backup if necessary; do not delete contact/request tables during rollback.

## Verification and limits

Synthetic workflow tests cover typed and conditional answers, mandatory contact validation, UTC/DST slots, buffer conflicts, duplicate/changed submissions, competing reservations, lost provider responses, database finalization failures and recovery without duplicate events. Existing authorization, workflows, lint, type checking, build and SQL CI checks remain required. Browser preview uses intercepted synthetic responses and does not prove a real calendar connection. Provider consent and a live canary reservation still require a configured host account.

Callback logs contain opaque request/workspace/config identifiers and outcomes, never contact details, answers or OAuth tokens. The existing application message-retention policy continues to apply; this release does not introduce audio recording. A larger analytics dashboard, per-origin configurations within one workspace and voice-provider bake-off are separate work from this callback implementation.
