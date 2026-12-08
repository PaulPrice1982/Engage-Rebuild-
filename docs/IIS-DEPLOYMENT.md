# IIS deployment

## Requirements

Windows Server with IIS Static Content, URL Rewrite 2.1, and Application Request Routing 3; Node.js 24 LTS; pnpm 11.25.0; SQL Server 2019+ with database compatibility level 150+; and a DNS name with an HTTPS certificate. The IIS site must point only at release/engage/dist. The API code, .env, logs and private uploads live outside the web root.

The Bridal Speech Engine pilot additionally requires IIS WebSocket Protocol and a Dev ARR route that forwards an HTTP/1.1 WebSocket upgrade and the ElevenLabs authorisation header for `/api/elevenlabs/speech-engine` to the Dev API on port 3003. An unsigned upgrade reaching that API returns HTTP 401 with `X-Engage-Speech-Engine: 1`. The Command centre checks the local IIS listener using the public hostname for SNI and certificate validation. From outside the IIS network, verify that the public hostname returns the same response before activating the demo. ElevenLabs connects to the public hostname. Leave the HTTPS site and its existing API rewrite in place.

On Engage Dev, enable voice for the Bridal workspace. In Command centre → Platform → ElevenLabs, use Test connection, select an available voice in Compare voices and select Enable Bridal Speech Engine. The saved ElevenLabs key needs access to create or update a private Speech Engine and mint conversation tokens. The setup uses the existing key and stores the resource ID and enable flag in the Dev private storage directory. Disable Bridal Speech Engine restores the workspace’s configured voice path. After activation, verify the Bridal demo in a browser with a microphone and a non-committing appointment scenario. Check that interrupting a reply stops playback and that asking a question after stopping voice uses the same chat.

IIS reverse-proxy setup follows [Microsoft's ARR and URL Rewrite guidance](https://learn.microsoft.com/en-us/iis/extensions/url-rewrite-module/reverse-proxy-with-url-rewrite-v2-and-application-request-routing). ARR proxy support is enabled at server level. The supplied install script checks the built web root and certificate, creates a dedicated app pool/site, and adds HTTP and SNI HTTPS bindings. HTTP requests redirect to HTTPS.

## Build and configure

Run pnpm install --frozen-lockfile, pnpm test, pnpm test:workflows, pnpm lint, pnpm typecheck, pnpm build, then pnpm package. Copy release/engage to a protected application directory such as C:/Apps/Engage. In that directory install runtime dependencies with pnpm install --prod --frozen-lockfile. Copy .env.example to .env and set NODE_ENV=production, PUBLIC_ORIGIN=https://engage.yourdomain.com, and the database settings. PUBLIC_ORIGIN has no trailing slash.

Create the empty Engage database. Run pnpm db:migrate with a migration identity permitted to create schema objects. Change the runtime SQL credentials to an application login with SELECT, INSERT, UPDATE and DELETE on schema::engage. Require encrypted SQL connections; use a trusted SQL certificate in production rather than SQL_TRUST_CERTIFICATE=true.

Set a temporary BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (at least 16 characters), run pnpm db:bootstrap and remove these variables. Sign in at /login. Bootstrap refuses to create or replace an administrator when one already exists.

Configure SMTP_HOST, SMTP_FROM and the transport credentials before inviting users or using password recovery. Configure OPENAI_API_KEY for AI and voice. Website imports may optionally use JINA_API_KEY. For Google sign-in register /api/oauth/google/callback under the exact PUBLIC_ORIGIN and configure GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET. For Outlook register /api/oauth/outlook/callback, configure MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_TENANT_ID, OUTLOOK_CONNECTOR_ID=outlook and TOKEN_ENCRYPTION_KEY. Generate the encryption key with node -e "console.log(require('crypto').randomBytes(32).toString('base64'))". Back it up securely.

Set the environment's features in ENGAGE_CAPABILITIES (comma-separated). Setting it replaces the built-in defaults, under which only the Dev origin has any features, so production must list every feature it needs. Include conversation_web_v1: without it the Conversation Web menu item and pages are hidden from customers and staff on that environment, although the feature is on by default for every workspace. A production line matching Dev is ENGAGE_CAPABILITIES=guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails. Restart the API and worker services after changing it, then check that GET /api/health/ready lists the expected capabilities and that Conversation Web appears in a customer workspace.

Restrict .env and STORAGE_PATH access to the API service identity and administrators. Give the service identity write access to logs and private uploads. Give the IIS app-pool identity read access only to dist.

## OpenAI key management

Sign in at `/login` with a bootstrap administrator, then open **OpenAI integration** at `/admin/integrations`. Paste a project API key into the password field and select **Save API key** (or **Replace API key**). Saving applies immediately to text, document and voice requests. Select **Test connection** separately to check model-list access; that test does not generate paid model output or prove billing quota for every model. The saved key is never returned to the browser or embedded widgets.

The API encrypts the key using AES-256-GCM and the existing 32-byte base64 `TOKEN_ENCRYPTION_KEY`. It writes `openai-settings.json` to the parent of `STORAGE_PATH` (for this IIS deployment, `C:/DetentData/engage` or the separate Dev data directory). The API service needs Modify access there. Back up this private directory together with the encryption key; do not copy it into `dist` or deployment artifacts. A saved key takes precedence over `OPENAI_API_KEY` and is restored on service startup. Without a saved record, the existing environment key remains supported. A damaged or unreadable saved record disables AI until a super admin replaces it, while the API remains available.

The frontend requires the matching API update before its Save button is enabled. This change adds no dependencies or database migrations; the staged code-only backend updater can apply it to an existing installation.

## Start the API and IIS

For an initial console check run deploy/Start-Engage.ps1. For persistent operation install two Windows services: the API, which serves visitors only (ENGAGE_ROLE=web), and the background worker (server/worker.ts, ENGAGE_ROLE=worker), which runs knowledge uploads, conversation analysis and the scheduled jobs so they never slow visitor replies. WinSW configurations are supplied as deploy/EngageService.xml and deploy/EngageWorker.xml. Download WinSW from [its official releases](https://github.com/winsw/winsw/releases), place one copy of the executable alongside each XML with the same base name (EngageService.exe, EngageWorker.exe), review the Node path and service identity, then run install and start for both from an elevated shell. Both use the application's parent of deploy as working directory, so they read the same .env and STORAGE_PATH; give both service identities the same folder access. deploy/Install-Application-Backends.ps1 does all of this for Engage (services DetentEngageAPI and DetentEngageWorker, or DetentEngageDevAPI and DetentEngageDevWorker on Dev), and Update-Application-Backends.ps1 and Apply-Dev-Voice.ps1 stop, update and restart the worker with the API. Without a worker service, leave ENGAGE_ROLE unset (all) so the API runs the jobs itself. Use a dedicated least-privilege service identity.

Run deploy/Install-IIS.ps1 -SiteName DetentEngage -HostName engage.yourdomain.com -CertificateThumbprint YOURTHUMBPRINT -WebRoot C:/Apps/Engage/dist as Administrator. IIS and its extensions must already be installed. The script refuses to overwrite an existing site. The API listens on every interface (HOST, default 0.0.0.0) on port 3001 (3003 on Dev). Permit external traffic only to IIS ports 80/443: do not add a Windows Firewall rule that opens the API port, and keep HOST=0.0.0.0 (the standing rule; IIS reaches the API at 127.0.0.1, and the firewall keeps the port private). Do not point IIS at the application root.

Verify HTTPS /api/health/live and /api/health/ready, sign-in/sign-out, customer isolation, knowledge upload/approval, a grounded widget answer, lead capture and email recovery. Test voice and the calendar authorization with real configured providers. Check the browser's iframe/widget behavior from the intended customer domain.

## Recovery, backups and updates

Schedule node --import tsx scripts/recover-calendar.ts from the application working directory every 15 minutes using Windows Task Scheduler, under the API service identity. The command uses a short-lived local admin session and removes it after the recovery run. It does not enable live booking.

Back up SQL, private uploads, .env and the token encryption key together. Log output goes to the service's rolling logs. Update application files during a maintenance window, install the locked dependencies, run any database migration, restart the API service, and verify readiness. The initial SQL script creates missing objects; later schema changes need new numbered migrations rather than changing existing tables silently.

Rollback uses the previous release directory and the matching database/files backup. SMTP and provider side effects are not transactional. Production DNS, data migration and actual IIS installation require the target infrastructure; this repository does not deploy to a server automatically.

## Anthropic / Claude integration

Super admins can open **Anthropic integration** at `/admin/integrations/anthropic`, save or replace an Anthropic API key, and select **Test connection**. The test lists supported models without generating an answer; it does not verify generation quota. In **Customers → customer workspace → AI & voice**, choose **Anthropic / Claude** and an available Claude model, then save. Existing OpenAI assignments are unchanged. Customer answers and tenant learning use the selected provider and retain the approved-source evidence checks. Shared sector learning continues to use OpenAI. Speech recognition and speech generation still require the OpenAI connection.

The Anthropic key is encrypted using `TOKEN_ENCRYPTION_KEY` and saved as `anthropic-settings.json` beside `openai-settings.json` in the private application data directory. Back up this directory and the encryption key. A saved key overrides the optional `ANTHROPIC_API_KEY` environment variable and takes effect immediately. Unreadable saved keys disable Anthropic until replaced. Permit outbound HTTPS to `api.anthropic.com`.

The integration follows the [Anthropic Messages structured output format](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) and uses the supported Sonnet, Haiku and Opus IDs from the [model reference](https://platform.claude.com/docs/en/models/overview).

RC2.1 (pushed chat replies, audit H-RC21-2): pushing is off unless `ENGAGE_TURN_PUSH=on`. `deploy/Install-Application-Backends.ps1` and `deploy/Update-Application-Backends.ps1` run `scripts/Enable-PushedReplies.ps1`, which sets the ARR server proxy setting **Response buffer threshold** to 0, reads it back, proves through the local IIS site that `/api/health/push-probe` arrives line by line (`scripts/check-push-iis.mjs`), and only then writes `ENGAGE_TURN_PUSH=on` into the API `.env`. Keep `application/x-ndjson` out of dynamic compression. See docs/RESPONSIVENESS.md, RC2.1 speed, and the check in docs/GO-LIVE.md section 8.
