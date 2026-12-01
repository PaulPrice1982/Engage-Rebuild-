# Migration scope and cutover

Source: Detent Engage, Base44 app 6ad7ba7bfdd8c9cfa343a1e3, exported 10 November 2026. The Base44 app was read only and is left running unchanged.

The standalone code retains the active frontend routes, command centre, customer portal, public/internal widget, knowledge approval, website imports, local PDF/Word ingestion, evidence-grounded answers, client/sector learning, lead qualification, callback records, host calendar snapshots and recovery, voice, and issued admin/pilot access controls.

Platform replacements: SQL Server replaces Base44 entity storage; local account/session/challenge tables replace Base44 account authentication; SMTP replaces platform email; direct OpenAI calls replace platform LLM integrations; optional Google/Microsoft OAuth credentials replace platform connectors. Existing legacy answer_provider=base44 settings map to OpenAI when reading; the import tool converts those settings to openai.

## Existing source limitations retained

The source explicitly sets LIVE_BOOKING_IMPLEMENTED=false. The migration keeps that gate: cached availability and pending callbacks must not be represented as live confirmed bookings. Credentials alone do not enable live booking. Host-driven snapshot and recovery workflows remain available.

The source includes MFA and MCP OAuth consent UI files that are not registered in its active router. They are retained as reference only under migration/reference-ui, outside the standalone app. Platform MFA/SMS factors and MCP grants are not portable; this release implements the active password/email verification/Google sign-in flows and does not offer native MFA or an MCP server. Do not assume Base44's platform security configuration transfers to this host.

## Data transfer

Export required business entities from the source app Data tab to a protected location. Prepare one JSON object keyed by entity name, each value an array of records including original IDs and timestamps. Then run `pnpm db:import C:/secure/engage-export.json` against the new database. The importer preserves IDs, refuses existing records, validates fields and wraps the whole import in one transaction. It will not import users, password grants, sessions or OAuth tokens. Reissue invitations/admin/pilot credentials and reconnect host calendars. Private Base44 file URIs are historical references; copy original documents separately or upload them again. Indexed text chunks transfer with their business records.

Take a source export and destination backup before cutover. Validate workspace counts, membership, source approval, sample transcripts and lead evidence. Reconfigure allowed website origins and replace installed widget snippets with the new HTTPS domain. Complete SMTP, AI/voice and calendar tests with actual service credentials. Then switch DNS and user access. Keep the source available for rollback until acceptance is complete. Production data transfer, DNS changes and IIS deployment are separate from storing the new code in GitHub.
