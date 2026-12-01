export default function CalendarSetupChecklist() {
  return <section className="space-y-4 rounded-sm border border-border p-5" aria-label="Microsoft 365 booking setup">
    <h3 className="font-heading text-base font-semibold">Before live booking can be enabled</h3>
    <p className="text-sm text-muted-foreground">Callback requests work without a connected calendar. The following setup and checks are required for automatic appointments.</p>
    <ol className="list-decimal space-y-3 pl-5 text-sm">
      <li><strong>Register the Microsoft application.</strong> A Microsoft 365 administrator creates an Entra app registration for Detent Engage. Use delegated calendar permissions and let each host approve access to their own account. Keep the application secret in secure server settings.</li>
      <li><strong>Configure durable booking storage.</strong> Connect a PostgreSQL booking store with transactions and locks so two visitors cannot claim the same host time. Base44 continues to hold the customer workspace, leads and conversations.</li>
      <li><strong>Connect and select calendars.</strong> Each host signs in, confirms their account and time zone, chooses the calendar appointments are written to, and selects all calendars that block availability.</li>
      <li><strong>Verify the complete journey.</strong> Create, move and cancel a test appointment. Check simultaneous bookings, timeouts, calendar outages, notification retries and recovery after a restart.</li>
      <li><strong>Enable booking after the checks pass.</strong> Adding credentials alone does not enable appointments. Until then every visitor handoff remains a request for the team to confirm.</li>
    </ol>
    <p className="text-sm text-muted-foreground">Do not paste passwords, client secrets or database connection strings into the chat or instructions. No Microsoft account or booking database is currently configured.</p>
    <p className="text-xs"><a className="underline" href="https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow" target="_blank" rel="noreferrer">Microsoft authorisation reference</a></p>
  </section>;
}
