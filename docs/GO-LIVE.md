# Detent Engage go-live runbook (production, Tuesday 08/12/2026)

This runbook is written for the person at the keyboard on the day. You do not need to be a developer. Follow the steps in order, tick each box, and write down the values asked for on the go-live sheet (section 0). If a step says STOP, stop and call the engineering contact before going further. Nothing in this runbook asks you to type a password, key or secret into a chat, an email or a ticket: they go only into the protected `.env` file on the server or into a password prompt.

There is no staging environment. Production is tested first with an internal workspace called "Detent test" (see [GO-LIVE-TEST-WORKSPACE.md](GO-LIVE-TEST-WORKSPACE.md)). The first customer, a bridal retailer, is set up by Tony on Wednesday 09/12 (see [GO-LIVE-BRIDAL-SETUP.md](GO-LIVE-BRIDAL-SETUP.md)) and starts testing on Thursday 10/12.

Day-one scope for the customer: typed chat and Live voice chat (ChatGPT Live, OpenAI only), bookings and callbacks. Shop and payments (commerce), Detent Actions, proactive messages and live handover to a person ship switched off for this customer.

## Who does what

| Day | Who | What |
|---|---|---|
| Monday 07/12 (today) | Engineering | Build and test the release package. Fill in section 0 with the operator. Confirm the server, database, certificate, DNS and OpenAI account are ready (section 1). Register the Microsoft app for Outlook (section 16, part A). |
| Tuesday 08/12 | Operator, with engineering on call | Back up (section 3), install (sections 4 to 7), check health (section 8), create the first Detent owner (section 9), set up the Detent test workspace and run the smoke test (sections 10 and 11). Go or no-go at the end of the day (section 14). |
| Wednesday 09/12 | Tony (Detent), operator on call | Create the bridal customer and set it up from the customer's material, with the assistant kept off the customer's live website (bridal checklist). Connect the customer's Outlook diary with them and test a booking and a cancellation (section 16, part B). Run the smoke test again against Detent test in the morning. |
| Thursday 10/12 | Customer tests; Tony and operator on call | Tony switches the customer's assistant on for their test page, watches the first conversations and uses the kill switch (section 12) if anything goes wrong. |

Engineering contact on the day: write the name and phone number on the go-live sheet.

## 0. Go-live sheet (fill in before you start)

Write these down on paper or in the team's password manager. Never in a chat or a ticket.

| Item | Value | Notes |
|---|---|---|
| Public address (PUBLIC_ORIGIN) | `https://...` | HTTPS, no slash at the end |
| Application folder | for example `C:\Apps\Detent\engage` | holds `.env`, `server`, `scripts`, `dist` |
| Previous release folder (rollback) | for example `C:\Apps\Detent\engage-previous` | a full copy of the folder before this release, if there was one |
| Private data folder | for example `C:\DetentData\engage` | STORAGE_PATH is `uploads` inside it |
| SQL Server and port | | |
| Database name (SQL_DATABASE) | | you repeat this when installing tables. The install script writes `Detent-Engage-Live`; an older server may use `Detent-Engage`. Every script uses whatever `.env` says. |
| Application SQL login | | only SELECT, INSERT, UPDATE, DELETE on schema `engage` |
| SQL schema administrator | | used once for the table install; typed into the prompt, never saved |
| API service name | `DetentEngageAPI` | the same in every script and in `deploy/EngageService.xml`. An older install named `DetentEngage` is replaced by running `deploy/Install-Application-Backends.ps1` once (section 7). |
| Worker service name | `DetentEngageWorker` | new in this release |
| API port | `3001` | |
| Backup file name and location | | section 3 |
| Engineering contact | | name and phone |
| Detent test workspace id and key | | section 10 |

## 1. Prerequisites (check on Monday 07/12)

- [ ] Windows Server with IIS, URL Rewrite 2.1, Application Request Routing 3 and the IIS WebSocket Protocol feature. See [IIS-DEPLOYMENT.md](IIS-DEPLOYMENT.md).
- [ ] Node.js 24 LTS and pnpm 11.25.0 on the server.
- [ ] SQL Server 2019 or later, database compatibility level 150 or higher.
- [ ] DNS name and a valid HTTPS certificate for the public address.
- [ ] Outbound HTTPS from the server to `api.openai.com` on port 443, including WebSocket (`wss://api.openai.com`). Typed Live chat keeps a WebSocket open to OpenAI for each conversation; voice uses the browser's own connection to OpenAI.
- [ ] Outbound access to the SMTP server for emails (invitations, password resets, callback notifications).
- [ ] An OpenAI project API key with access to the Realtime model (`gpt-realtime-2` by default) and enough usage limit for testing and the customer's first days.
- [ ] The release package built and tested by engineering: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:workflows`, `pnpm build`, then `pnpm package` (output in `release/engage`).
- [ ] The API binds `0.0.0.0` (`HOST=0.0.0.0`): it listens on every address so that IIS and the health checks can always reach it. The Windows Firewall is what keeps it private: port 3001 is open only to this server itself (IIS runs here and connects to `127.0.0.1:3001`) and blocked from every other computer. Only IIS ports 80 and 443 are open to the internet. `deploy/Install-Application-Backends.ps1` and `Update-Application-Backends.ps1` create this rule on every run (they replace it if it exists). To create it by hand, in an Administrator PowerShell window:
  ```
  Get-NetFirewallRule -Name 'Detent-engage-API-block-remote' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -Name 'Detent-engage-API-block-remote' -DisplayName 'Detent Engage Live API: block port 3001 from other computers' -Direction Inbound -Protocol TCP -LocalPort 3001 -RemoteAddress Any -Action Block -Profile Any
  ```
  Windows Firewall does not filter traffic from the server to itself, so IIS still reaches the API, and a block rule wins over any allow rule (for example one Windows added for `node.exe`). Check: `Get-NetFirewallProfile | Select-Object Name, DefaultInboundAction` shows `Block` for every profile. If IIS ever runs on a different server, use the reverse instead: remove the block rule and allow only that server, `New-NetFirewallRule -Name 'Detent-engage-API-allow-iis' -DisplayName 'Detent Engage API: port 3001 from the IIS server only' -Direction Inbound -Protocol TCP -LocalPort 3001 -RemoteAddress IIS-SERVER-IP -Action Allow -Profile Any`, and rely on the default inbound Block for everything else.

## 2. Environment variables

The settings live in the `.env` file in the application folder. Start from `.env.example` in the package. Only the API service account and administrators may read `.env`. Values are never printed by Engage; do not paste them anywhere else.

"Day one" means it must be set before go-live.

| Name | Day one | What it is for |
|---|---|---|
| `NODE_ENV` | Required: `production` | Production behaviour (secure cookies, no test tools, the provider simulator can never run). |
| `PUBLIC_ORIGIN` | Required | The public address, for example `https://engage.example.co.uk`. HTTPS, no slash at the end. The API refuses to start without it. |
| `HOST` | Required: `0.0.0.0` | The API listens on every address. A loopback-only address leaves the service "running" but unreachable. The firewall (section 1) keeps the port private. |
| `PORT` | Required: `3001` | The API port IIS forwards `/api` to. |
| `ENGAGE_ROLE` | Required: `web` | The API serves visitors only; background work runs in the worker service (section 7). If the worker cannot be installed, leave this out and the API does both. |
| `SQL_SERVER`, `SQL_PORT`, `SQL_DATABASE` | Required | Where the database is. There is no single "database URL" setting: these three, plus the next two, are the connection. |
| `SQL_USER`, `SQL_PASSWORD` | Required | The application SQL login (normal read and write rights only). |
| `SQL_ENCRYPT` | Required: `true` | Encrypted SQL connection. |
| `SQL_TRUST_CERTIFICATE` | Required: `false` | Use a trusted SQL certificate in production. |
| `SQL_POOL_MAX` | Optional (default 20; 50 under heavy load) | Main database connections each Engage process may open. See "SQL connection sizing" below. |
| `SQL_COUNTER_POOL_MAX` | Optional (default 10) | A second, small pool each process uses only for the shared usage counters, outside reply transactions. Keep it small (10). |
| `ENGAGE_SERVING_PROCESSES` | Required with more than one web process | How many web processes serve visitors. With `ENGAGE_VOICE_PER_PROCESS` (default 1,000, measured) it sets the platform voice cap; staff are alerted at 70%. |
| `STORAGE_PATH` | Required | Private uploads, for example `C:\DetentData\engage\uploads`. Outside the web folder. The OpenAI key saved in the console is stored, encrypted, in the folder above it. |
| `TOKEN_ENCRYPTION_KEY` | Required | 32 random bytes in base64. Encrypts saved provider keys, calendar connections and conversation archives. Generate once with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and keep a copy in the password manager. Losing it makes saved keys and archives unreadable. |
| `OPENAI_API_KEY` | Required (or saved in the console) | ChatGPT Live for typed and spoken replies. You can instead save it in Command Centre, OpenAI integration (`/admin/integrations`) after section 9; a saved key takes priority. Without either, the assistant cannot answer. |
| `OPENAI_ADMIN_KEY` | Optional | An OpenAI organisation admin key, used only to import actual daily OpenAI costs for the staff cost reports. Leave it out on day one if you do not have one. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Required | Outgoing email: staff and customer invitations, password resets, callback and booking notifications. |
| `ENGAGE_CAPABILITIES` | Required: `guided_handoff,voice_forms,live_voice,conversation_examples,conversation_web_v1,platform_guardrails` | The features this environment allows. This list deliberately leaves out `commerce_v1` (Shop and payments), `elevenlabs`, the voice pilots and small talk. Setting it replaces the built-in defaults, so copy it exactly. |
| `PRIVACY_ERASURE_LEDGER` | Required | Where the record of erased customers is kept, for example `C:\DetentData\engage\privacy-erasure-ledger.jsonl`. Without it the Dev path is used. Back it up with the database. One person's subject access or erasure request is handled by a platform owner with [PRIVACY-REQUESTS.md](PRIVACY-REQUESTS.md) until RC2.1; its subject erasure ledger lives in the same folder. |
| `ENGAGE_RETENTION` | Required: `on` | Runs the background jobs outside Dev: conversation retention (30-day history, 90-day archive), erasure of archived customers after 30 days, billing upkeep (daily usage summaries, scheduled plan changes, closing voice call records left open by a crash), plan usage alert emails, and the staff audit checkpoint. Needs `PRIVACY_ERASURE_LEDGER`. Without it none of these run: transcripts are never anonymised, archived customers are never erased, scheduled plan changes never apply, customers get no usage alerts and the audit log has no checkpoints. Set it on the worker (or on the API if there is no worker). |
| `ENGAGE_PLATFORM_OWNERS` | Required | Detent staff emails that are always platform owners, comma separated (at least yours). A staff account with no role recorded is an administrator, so without this the only owner is the account made in section 9; if that account is lost, nobody can manage staff, edit prices, export or archive customers, or lift a legal hold. |
| `STAFF_AUDIT_KEY` | Required | A secret of at least 32 characters that signs each staff audit entry. `deploy/Install-Application-Backends.ps1` generates it on the server when `.env` has none. To make one by hand, run this on the server and paste the output into `.env` only: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Keep a copy in the password manager; never put it in the database. Without it entries are only hashed, so someone with database access could rewrite the log undetected. If it is lost or changed, Verify chain reports that keyed entries cannot be checked. |
| `STAFF_AUDIT_ANCHOR_EMAIL` | Required | Who receives the daily staff audit checkpoint email (comma separated, for example the platform owners). The install script sets it to the administrator email; change it to the platform owners' emails if needed. Not a secret. Keep these emails: they prove the log has not been changed since. Without it there is no copy of the checkpoint off the server. |
| `STAFF_AUDIT_ANCHOR_FILE` | Optional | Where checkpoints of the staff audit log are appended. Default: `staff-audit-anchors.jsonl` next to the erasure ledger; the install script writes `C:\DetentData\engage\staff-audit-anchors.jsonl` (inside the private data folder). Back it up with the ledger, outside the database backups. Without a ledger or this file, no checkpoints are kept and Verify chain says so. |
| `ALLOW_REGISTRATION` | Required: `false` | Nobody can sign themselves up. |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | Temporary only | Used once in section 9, then deleted from `.env`. |
| `LIVE_MODEL` | Optional | The Realtime model. Leave unset for the default `gpt-realtime-2`. |
| `LIVE_VOICE_MAX_SESSIONS` | Optional | Overrides the platform voice cap. Leave unset: the cap is `ENGAGE_VOICE_PER_PROCESS` times `ENGAGE_SERVING_PROCESSES`. Customers have no voice cap by default, only an alert at 800 calls at once (docs/CAPACITY.md). |
| `ENGAGE_INTERNAL_SECRET` | Only with more than one web process | Lets several web processes pass a voice call to the process that owns it. Not needed with one API service. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Required for this customer | The Microsoft app that lets a business connect its Microsoft 365 Outlook diary (section 16). The bridal customer uses Outlook. |
| `MICROSOFT_TENANT_ID` | Required: `common` | Lets any business's Microsoft 365 account connect (a multitenant app). |
| `OUTLOOK_CONNECTOR_ID` | Required: `outlook` | The name Engage uses for the Outlook connection. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional | Google sign-in and Google Calendar connections. Not needed on day one. |
| `JINA_API_KEY` | Optional; set it before customers import whole websites | The page reader key. Single pages work without it. Whole-site imports need it for reliable speed: without it the reader's keyless rate limit applies, and each rate-limited page waits (the reader's Retry-After, or 10 s when it gives none, at most 120 s) and is tried again up to 5 times, so a 50-page import can take far longer. |
| `ENGAGE_WEBSITE_IMPORT_MAX_PAGES`, `ENGAGE_WEBSITE_IMPORT_DELAY_MS` | Optional | Website import limits: the most pages one import may read (default 200) and the wait between two page requests (default 2000 ms). Leave unset unless Detent agrees a change. |

Must not be set in production: `DB_ENGINE`, `SQLITE_PATH` (the local copy only), `ENGAGE_PROVIDER_STUB` (the test simulator; it is ignored in production anyway), `LIVE_ENGINE=off` (switches ChatGPT Live off), `STREAM_ANSWERS`, `ELEVENLABS_API_KEY`.

`deploy/Install-Application-Backends.ps1` writes a new `.env` with `HOST`, `ENGAGE_ROLE`, `ENGAGE_RETENTION`, `PRIVACY_ERASURE_LEDGER`, `STAFF_AUDIT_KEY`, `STAFF_AUDIT_ANCHOR_EMAIL`, `STAFF_AUDIT_ANCHOR_FILE`, `ENGAGE_PLATFORM_OWNERS` and (Live) the `ENGAGE_CAPABILITIES` list above. On a server that already has a `.env` it adds only the ones that are missing and never changes an existing value. It prints the names it added, never the values.

Checks:
- [ ] Every required name above is in `.env` with a value.
- [ ] `TOKEN_ENCRYPTION_KEY` is also in the password manager.
- [ ] `STAFF_AUDIT_KEY` is also in the password manager, and `ENGAGE_PLATFORM_OWNERS` lists your own email.
- [ ] `.env` is readable only by the API service account and administrators.

### SQL connection sizing

Each Engage process (every web process and the worker) can open up to `SQL_POOL_MAX` main connections plus `SQL_COUNTER_POOL_MAX` counter connections. The SQL Server must accept:

**(web processes + 1 worker) x (`SQL_POOL_MAX` + `SQL_COUNTER_POOL_MAX`)**

| Setup | Per process | Total |
|---|---|---|
| Day one, one API service and the worker, defaults (20 + 10) | 30 | 60 |
| Shipped scale-out shape: 4 web processes and the worker, `SQL_POOL_MAX=50` (50 + 10) | 60 | 300 (240 for the 4 web processes, 60 for the worker) |

- [ ] The application SQL login is not limited below the total plus headroom for administrators: allow at least 350 connections for the 4-process setup. SQL Server has no per-login connection limit of its own; check that no logon trigger or Resource Governor rule caps this login.
- [ ] The server allows it: `EXEC sp_configure 'user connections'` shows `0` (no limit, the default) or at least 350.
- [ ] `SQL_COUNTER_POOL_MAX` stays at 10. The counters are single short statements; a bigger pool only adds idle connections. Raise `SQL_POOL_MAX` for load, not this.

### Before any "5,000 at once" marketing claim

The 5,000-concurrent typed figures in docs/CAPACITY.md were measured with SQL Server on the same machine as the servers. Before anyone (sales, marketing, the website or a proposal) claims 5,000 typed visitors at once:

- [ ] Repeat one 4-process typed burst of 250 visitors sending at once against the production SQL Server: `node --import tsx scripts/load/capacity-multi.ts --db mssql --procs 4 --voice 0 --users 250` (against a disposable database on that server, never the live one; see scripts/load/seed-local.ts).
- [ ] Confirm the first-reply p95 is within 20% of docs/CAPACITY.md (4 processes, 250 at once: p95 4.47 s, so at most 5.4 s). If it is slower, do not make the claim until the cause is found.
- [ ] Owner: Tony. Record the date and the p95 here: ________

## 3. Backup before go-live (Tuesday morning)

Do this even if the database is new. You need a known starting point to return to.

1. [ ] Stop the API service if one is already running: `Stop-Service DetentEngageAPI` (use your service name). Visitors cannot reach Engage until section 7.
2. [ ] Back up the database in SQL Server Management Studio, or with this command in a query window (replace the names):
   `BACKUP DATABASE [YourDatabase] TO DISK=N'D:\Backups\YourDatabase-before-golive-20261208.bak' WITH COPY_ONLY, CHECKSUM;`
   then check it: `RESTORE VERIFYONLY FROM DISK=N'D:\Backups\YourDatabase-before-golive-20261208.bak' WITH CHECKSUM;`
   It must say "The backup set on file 1 is valid". If not, STOP.
3. [ ] Copy the whole application folder to the previous release folder on the go-live sheet (for example `C:\Apps\Detent\engage-previous`). Skip this on a brand new server.
4. [ ] Copy the private data folder (for example `C:\DetentData\engage`, including `openai-settings.json` if it exists and the erasure ledger) to a dated backup folder.
5. [ ] Confirm `TOKEN_ENCRYPTION_KEY` is in the password manager. The database backup is of little use without it.
6. [ ] Write the backup file name on the go-live sheet.

## 4. Install the release files

1. [ ] Copy the tested package (`release/engage`) into the application folder. Keep the existing `.env`.
2. [ ] In an Administrator PowerShell window in the application folder run:
   `pnpm install --prod --frozen-lockfile`
   Never add `--no-optional`: it breaks a component the server needs to start.
3. [ ] Check that IIS points only at the `dist` folder inside the application folder, never at the application folder itself.

## 5. Database: review, then install tables

The database tables come from `database/001-initial.sql` (the full schema) and the reviewed additions `002` to `024` (018 adds the Your best seller table; 022 and 024 add only lookup indexes, with their indexed lookup columns, to existing tables: six for 022, ProcessLease for 024). Every one of them only creates tables, indexes or lookup columns that do not exist yet. None of them changes or deletes an existing column, table or row. The checksums of all of them are pinned in `deploy/dev-schema-review.json`, and the tool refuses to run anything that does not match.

All commands run in an Administrator PowerShell window in the application folder.

1. Review the package (no database needed):
   `node --env-file=.env --import tsx scripts/prod-schema.ts --review`
   - [ ] It says "Package review passed: 001-initial.sql (85 tables) and 15 reviewed migrations (002 to 024)". Anything else: STOP.
2. Check the database (read only, changes nothing):
   `node --env-file=.env --import tsx scripts/prod-schema.ts --check`
   - [ ] "Schema check passed. Nothing to install." means go to section 6.
   - [ ] "Missing: ..." means continue with step 3. A new database will list every table.
3. Install the tables with the SQL schema administrator. Type the user name and password into this window only; they are not saved and must never go into `.env`:
   ```
   $c = Get-Credential -Message 'SQL schema administrator for the Engage table install (not saved)'
   $env:DETENT_MIGRATION_SQL_USER = $c.UserName
   $env:DETENT_MIGRATION_SQL_PASSWORD = $c.GetNetworkCredential().Password
   node --env-file=.env --import tsx scripts/prod-schema.ts --apply --database YourDatabase
   Remove-Item Env:DETENT_MIGRATION_SQL_USER, Env:DETENT_MIGRATION_SQL_PASSWORD
   ```
   `YourDatabase` must be exactly the `SQL_DATABASE` value in `.env`; the tool refuses anything else.
   The order is fixed: 001 first (its tables in one transaction), then 002, 003, 004, 005, 007, 010, 011, 012, 013, 014, 015, 016, 018, 022 and 024, each in its own transaction (006, 008, 009, 017, 019, 020, 021 and 023 do not exist). 001's own lookup indexes, after its index marker, are each built in their own transaction after its tables. If any step fails, that step is rolled back and the tool stops.
   - [ ] It ends with "Schema install complete" and "After: 85 of 85 Engage tables present". Otherwise STOP.
4. [ ] Run the check once more and see "Schema check passed". The check also lists any missing lookup index (022, 024) and then asks for `--apply`.

Later releases: `deploy/Update-Application-Backends.ps1` runs this same tool from the new package before it stops the API: `--check`, then, only if something is missing, `--apply --database` with the `SQL_DATABASE` from `.env`, then `--check` again. Pass `-SqlMigrationCredential (Get-Credential)` with the SQL schema administrator when tables or indexes are missing. If any step fails it stops, and the running API is not stopped or replaced. The install script (`Install-Application-Backends.ps1`) creates the tables with the same tool.

Rolling the tables back: you should not need to. An earlier release simply ignores tables it does not use, so the safe rollback is to leave the tables in place (section 13). The rollback scripts in `database/rollback/` (003 to 016) exist for a database administrator to use by hand, newest first. Each refuses to drop a table that holds rows. There is no rollback script for 001 and 002; the only way back from those is the backup in section 3.

## 6. Check the configuration once

1. [ ] `.env` has `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3001`, `ENGAGE_ROLE=web`, the `PUBLIC_ORIGIN` from the go-live sheet and the `ENGAGE_CAPABILITIES` list from section 2.
2. [ ] Start the API by hand for one minute to see any error: `node --import tsx server/index.ts`. It should print `Engage API (web) listening on 0.0.0.0:3001`. If it prints an error about PUBLIC_ORIGIN or SQL, fix `.env`. Press Ctrl+C to stop it.

## 7. Start the web and worker services

Engage runs as two Windows services from the same folder and the same `.env`:

- the API (web) service: serves the portal and visitors (`server/index.ts`), configuration `deploy/EngageService.xml`;
- the worker service: knowledge uploads, conversation analysis and the daily and hourly jobs, never visitors (`server/worker.ts`), configuration `deploy/EngageWorker.xml`.

Both use WinSW (see [IIS-DEPLOYMENT.md](IIS-DEPLOYMENT.md), "Start the API and IIS"). For each XML file: check the Node path in it, put a copy of WinSW next to it with the same name (`EngageService.exe`, `EngageWorker.exe`), set the service account to the dedicated least-privilege account, and run from an elevated window in the `deploy` folder:

```
.\EngageService.exe install
.\EngageService.exe start
.\EngageWorker.exe install
.\EngageWorker.exe start
```

`deploy/Install-Application-Backends.ps1` does all of this for you (both services, their file access, and the two recovery tasks below), and replaces an older API service named `DetentEngage` with `DetentEngageAPI`. Use the XML files by hand only when you are not using that script. If the API service already exists from an earlier install, just `Start-Service` it. Then:
- [ ] `Get-Service DetentEngage*` shows both services Running.
- [ ] The worker's log (`logs\worker`) shows `worker_started`.
- [ ] Set both services to start automatically and to restart on failure (the XML files already ask WinSW to restart after 10 seconds).
- [ ] In Windows Task Scheduler, two tasks run from the application folder: `Detent-engage-CalendarRecovery` every 15 minutes (`node --env-file=.env --import tsx scripts/recover-calendar.ts`) and `Detent-engage-CallbackRecovery` every 5 minutes (`node --env-file=.env --import tsx scripts/recover-callbacks.ts`). The install and update scripts register both, as SYSTEM. If you set them up by hand, use the same names and commands.

Updates: `deploy/Update-Application-Backends.ps1 -Application engage` stops the worker, then the API, replaces the code, gives both services their file access again (read the code, change the data folder), starts the API, waits until it reports the new release, then starts the worker. It refuses to run, changing nothing, if the worker service is missing (an API with `ENGAGE_ROLE=web` and no worker would run no scheduled job at all). Only after the new API is running does it publish the new website files: the GitHub workflow never publishes a website ahead of its API (it waits until `/api/health/ready` reports the same `release` commit).

### Scheduled jobs in production

All of these run in the worker service (or in the API when there is no worker and `ENGAGE_ROLE` is not `web`). Each runs once across the server even with several processes. Check the worker log for `maintenance_complete` lines on the first evening.

| Job | How often | What it does | Runs in production when | Switch |
|---|---|---|---|---|
| Retention | every 15 minutes, catching up | 30-day conversation history, 90-day archive, erasure of archived customers after 30 days | `ENGAGE_RETENTION=on` and `PRIVACY_ERASURE_LEDGER` set | `ENGAGE_RETENTION` |
| Billing | every 15 minutes, catching up | daily usage summaries, scheduled plan changes that have come into effect (plan-change settlement), closing voice call records left open by a crash | same as Retention | `ENGAGE_RETENTION` |
| Usage alerts | every 15 minutes | plan allowance alert emails to customers | same as Retention | `ENGAGE_RETENTION` |
| Staff audit checkpoint | every 15 minutes (email once a day) | checkpoint of the staff audit log to the anchor file, and the anchor email once a day | same as Retention | `ENGAGE_RETENTION`; needs `STAFF_AUDIT_ANCHOR_EMAIL` for the email |
| Detent Memory and answer prewarm | daily | relearns from each active customer's recent conversations and prepares spoken answers | always | `MEMORY_AND_WARM=off` stops it |
| Customer care | every 15 minutes | customer health, operations figures and support time limits, staff alert emails | always | `ENGAGE_CUSTOMER_CARE=off` stops it |
| Booking upkeep | every 2 minutes | reconciles unconfirmed calendar reservations, sends booking and callback emails that never went out, checks each connected diary | always | `ENGAGE_BOOKING_MAINTENANCE=off` stops it |
| Housekeeping | hourly | removes expired rate counters, voice and scheduler leases and finished jobs | always | none |
| OpenAI cost import | hourly | imports actual daily OpenAI costs for the staff cost reports | only when `OPENAI_ADMIN_KEY` is set | `OPENAI_ADMIN_KEY` |
| Shop schedule | every minute | expires and reconciles shop orders | only with `commerce_v1` in `ENGAGE_CAPABILITIES` (not on day one) | `ENGAGE_CAPABILITIES` |
| Callback recovery | every 5 minutes | retries callback requests whose reservation did not complete (at most five attempts each) | always (Windows Task Scheduler) | the scheduled task |
| Calendar recovery | every 15 minutes | retires calendar availability that can no longer be trusted, and tells the host about appointments still waiting to be confirmed or needing removal | always (Windows Task Scheduler) | the scheduled task |

`ENGAGE_WORKER_SCHEDULES=off` stops every schedule in the worker (uploads and analysis still run); leave it unset. The daily website refresh and the sector learning run on Dev only.

If the worker will not start, stop here or, to keep going, remove `ENGAGE_ROLE=web` from `.env` and restart the API service: it then does the background work itself.

## 8. Health checks

From a browser or PowerShell on a machine outside the server:

| Address | Expect |
|---|---|
| `https://YOUR-ADDRESS/api/health/live` | `{"status":"ok"}` |
| `https://YOUR-ADDRESS/api/health/ready` | `"status":"ready"` and a list of capabilities including `callbacks-v1`, `transcript-import-store-v1`, `conversation-web-v1` |
| `https://YOUR-ADDRESS/login` | The Engage sign-in page |

PowerShell: `Invoke-RestMethod https://YOUR-ADDRESS/api/health/ready`

- [ ] All three as expected. `database-unavailable` means the SQL settings or SQL login rights are wrong. A 502 or 503 page from IIS means the API service is not running or IIS cannot reach port 3001.
- [ ] `http://YOUR-ADDRESS` redirects to `https://`.
- [ ] Framing protection (security review item 4). The portal and admin pages refuse to be framed by another site, and the widget can still be framed by customers' websites. From PowerShell (`curl.exe`, not the `curl` alias):
  ```
  curl.exe -sI https://YOUR-ADDRESS/admin
  curl.exe -sI "https://YOUR-ADDRESS/widget?key=THE-TEST-EMBED-KEY"
  ```
  The `/admin` response shows both `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'`. The `/widget` response shows neither. If `/widget` shows either header, customers' websites cannot show the chat: STOP and tell engineering. If `/admin` shows neither, IIS URL Rewrite 2.1 is missing or the website's `web.config` is not the one from this release.
- [ ] `https://YOUR-ADDRESS:3001` cannot be reached from outside (the firewall in section 1). On the server, `Get-NetFirewallRule -Name 'Detent-engage-API-block-remote' | Get-NetFirewallPortFilter` shows `LocalPort 3001`, and `Invoke-RestMethod http://127.0.0.1:3001/api/health/live` still answers.
- [ ] Pushed chat replies (RC2.1, audit H-RC21-2). The install or update script prints `Pushed chat replies: on` or `off`. It is `on` only when ARR response buffering is off (`responseBufferLimit` 0) and the check below passed through IIS. From PowerShell on a machine outside the server:
  ```
  curl.exe -sN -w "\n%{time_total}\n" https://YOUR-ADDRESS/api/health/push-probe
  ```
  The first line (`{"probe":1,...}`) appears straight away and the second (`{"probe":2,...}`) about 1.2 seconds later, then the total time. If both lines appear together at the end, IIS or a proxy between you and the server is buffering: leave `ENGAGE_TURN_PUSH` off (or set it to `off` in the API `.env` and restart the API) and tell engineering. Chat still works with it off; replies are collected the previous way. On the server, `node scripts\check-push-iis.mjs engage` runs the same check through the local IIS site and prints `"streaming":true` when it passes.

Repeat these health checks after any restart, and at the start of Wednesday and Thursday.

## 9. Create the first Detent owner account

The first account is a Detent platform owner. It can add other staff later. Staff added without a role are administrators; the emails in `ENGAGE_PLATFORM_OWNERS` are always owners.

1. [ ] Add two temporary lines to `.env`: `BOOTSTRAP_ADMIN_EMAIL=` your Detent email, and `BOOTSTRAP_ADMIN_PASSWORD=` a new password of at least 16 characters from the password manager.
2. [ ] Run `pnpm db:bootstrap` in the application folder. It prints "Administrator created". If it says an administrator already exists, one was made before: sign in with that one instead.
3. [ ] Delete both BOOTSTRAP lines from `.env` straight away, then restart the API service.
4. [ ] Sign in at `https://YOUR-ADDRESS/login`. You land in Command Centre.
5. [ ] If the OpenAI key is not in `.env`: Command Centre, OpenAI integration (`/admin/integrations`), paste the key into the password box, Save API key, then Test connection. The key is never shown again.
6. [ ] Command Centre, Platform settings, Admin access: add Tony and any other staff (Administrator unless they must manage staff). Each gets an invitation email, which also proves SMTP works.
7. [ ] Command Centre, Overview, Platform settings: "Assistants on every customer website" is On.

## 10. Set up the Detent test workspace

Follow [GO-LIVE-TEST-WORKSPACE.md](GO-LIVE-TEST-WORKSPACE.md). It creates an internal workspace whose name contains "Detent test", with a small set of known facts, so real ChatGPT Live can be tested before any customer is switched on. Write its id and embed key on the go-live sheet.

## 11. Production smoke test

`scripts/smoke-prod.mjs` checks, against the Detent test workspace: health, widget configuration (and that Shop and proactive messages are off), one typed chat turn through real ChatGPT Live with time to first words, answer and full reply, a Live voice session start (session issued, no audio), the "Talk to a person" callback route with the list of open times, a saved callback request, and the kill switch off and back on. It also reports "Outlook configured: yes" or "no" (section 16), from the server's own setting, without showing any value. It prints PASS, FAIL, WARN or SKIP with timings against the responsiveness budgets in the code (first words 1 second, answer 3 seconds for a checked answer or 1.5 seconds for an instant reply, kill switch 60 seconds).

Run it from the server or any machine with Node 24, in PowerShell:

```
$env:SMOKE_WORKSPACE_KEY = 'the test workspace embed key'
$env:SMOKE_HOST_ORIGIN   = 'https://the-allowed-test-website'
$env:SMOKE_WORKSPACE_ID  = 'the test workspace id'
$env:SMOKE_ADMIN_EMAIL   = 'your Detent email'
$env:SMOKE_ADMIN_PASSWORD = (Read-Host 'Detent password (not saved)')
$env:SMOKE_EXPECT        = '9'
node scripts/smoke-prod.mjs https://YOUR-ADDRESS
Remove-Item Env:SMOKE_ADMIN_PASSWORD
```

`SMOKE_EXPECT` is a piece of text the test answer must contain (the test workspace's opening hours mention 9am). The full list of settings is at the top of the script.

- [ ] The last line says `PASS`. The exit code is 0.
- [ ] If only timing lines failed, run it once more: the first turn after a restart is slower. Two runs in a row over budget: tell engineering before switching any customer on.
- [ ] `voice: session start` must be PASS. If it says the voice service is unavailable, check the OpenAI key, its Realtime model access and its usage limit.
- [ ] Afterwards, in the Detent test workspace, open Leads, find "Smoke Test" and close it.
- [ ] Also do one real voice call yourself in Try assistant on the Detent test workspace with a headset: ask the opening hours and ask to book a visit. A smoke test cannot hear audio.

- [ ] The line `Outlook configured` says `yes` once section 16 part A is done. Before that it is a warning, not a failure.

The smoke test refuses to save a callback or switch the assistant off on a workspace whose name does not contain "Detent test", so it cannot disturb a customer.

## 12. The kill switch: switching the customer's assistant off and on

Three switches. Any one of them turns an assistant off on the website. Leads, bookings, history and settings are never touched, and the change reaches websites within 60 seconds (measured in `pnpm test:kill-browser`, switching off just after the page's own check, the worst moment: 5.1 s with installation code copied on or after 15/12/2026, with or without a chat open, and 20.1 s with earlier code; a chat that sends a message first learns it at once). Since build 6.1 (16/12/2026) today's code re-checks every 5 s against a 3 s cache, never while its tab is hidden, so an open, visible page makes 12 small requests a minute (about 200 a second for 1,000 such pages), each revalidated with its ETag (304, no body) when nothing changed. A voice call in progress ends within 5 seconds with "Sorry, this chat has been switched off."

| Switch | Who | Where | Use it when |
|---|---|---|---|
| Detent switch for one customer | Detent staff | Command Centre, Customers: the switch button on the customer's row, or open the customer, Staff controls | Something is wrong with one customer's assistant. The customer cannot switch it back on. |
| Platform switch | Detent platform owner | Command Centre, Overview, Platform settings, "Assistants on every customer website", Switch off for every customer | Something is wrong for everyone (for example OpenAI is failing or a bad release). |
| Customer's own switch | Customer owner or admin | Dashboard, or Settings, Add to website: "Assistant on website" | The customer wants it off, for example out of hours. |

To switch off: choose the switch, confirm once, add a short reason (it goes into the staff audit log with your name and the time). To switch on: choose the switch; it takes effect at once.

After switching off, check `https://YOUR-ADDRESS/api/widget-config?fresh=1&key=THE-CUSTOMER-EMBED-KEY` says `{"status":"off"}`. After switching on it says `{"status":"on"}`.

## 13. Rollback plan

Decide quickly. Switching the assistant off (section 12) is always the first, safe move: it stops visitors seeing a problem while you decide.

| Problem | Do this |
|---|---|
| One customer's assistant behaves badly | Detent switch for that customer off. Fix the content (Knowledge, Instant replies, Conversation Web) in the portal, test in Try assistant, switch back on. No rollback needed. |
| Replies fail for everyone (OpenAI errors, quota) | Platform switch off. Check the OpenAI account, key and limits. Switch on when the smoke test passes. |
| The new release is faulty, data is fine | 1. Platform switch off. 2. Stop both services. 3. Rename the application folder to `engage-failed` and copy the previous release folder back in its place (keep the current `.env`). 4. Leave the database as it is: the earlier release ignores the new tables. 5. Start the API service (the worker only if the previous release had one). 6. Health checks (section 8). 7. Platform switch on. |
| The database is damaged or wrong data was written | Stop both services. A database administrator restores the backup from section 3 (`RESTORE DATABASE ... WITH REPLACE`). Everything written since the backup is lost, so note the time first. Restore the private data folder from the same time. Start, health check, smoke test. Emails already sent and calendar events already made are not undone by a restore. |
| A brand new installation fails before any customer is on | Stop the services, fix, and run sections 5 to 11 again. Nothing is lost. |

Never run a rollback script in `database/rollback/` during an incident. They are for a later, planned clean-up by a database administrator.

## 14. Go or no-go (end of Tuesday 08/12)

Go only if every box is ticked:
- [ ] Backup made and verified (section 3).
- [ ] Schema check passed (section 5).
- [ ] Both services running and set to start automatically (section 7).
- [ ] Health checks pass from outside the server (section 8).
- [ ] Owner account works, the bootstrap lines are gone from `.env`, staff invitations arrived (section 9).
- [ ] Detent test workspace set up (section 10) and the smoke test passes twice in a row, including voice session start (section 11).
- [ ] A real voice call on Detent test worked.
- [ ] Kill switch tested both ways (the smoke test does this; also try the Detent switch once by hand on Detent test).
- [ ] Shop and payments is not offered anywhere (ENGAGE_CAPABILITIES has no `commerce_v1`).
- [ ] Command Centre, Overview, Platform settings shows no warning under Features allowed in this environment, and the bridal customer's AI & voice staff controls have Proactive messages, Live conversations, Detent Actions and Shop and payments unticked (docs/DAY-ONE-GATING.md).
- [ ] The smoke test says "Outlook configured: yes" (section 16, part A). If not, the customer can still go ahead on Wednesday with the internal Engage calendar, and Outlook is connected later.

No-go: leave Engage running with no customer switched on, write down what failed, and agree a new time with engineering.

## 15. Wednesday 09/12 and Thursday 10/12

Wednesday morning (operator): health checks (section 8) and the smoke test (section 11). Then Tony follows [GO-LIVE-BRIDAL-SETUP.md](GO-LIVE-BRIDAL-SETUP.md). The customer's assistant stays off on their live website until Tony's checks pass.

Thursday (customer testing):
- [ ] Before 09:00: health checks and the smoke test.
- [ ] Tony confirms the customer's assistant is switched on only where the customer is testing (their allowed website list).
- [ ] Watch the first conversations in the customer's Conversations page and the leads in Leads. Check the API and worker logs for errors at mid-morning and mid-afternoon.
- [ ] Anything that could embarrass the customer: Detent switch off first, then investigate (section 12).
- [ ] At the end of the day: note the number of conversations, voice calls, leads and any issue for the debrief.

## 16. Outlook (Microsoft 365) diary for the bridal customer

The bridal retailer keeps its diary in Microsoft 365 Outlook. Engage can connect to that diary so that the times it offers visitors leave out the customer's busy times, and so that a booked callback appears in Outlook as an event (and disappears when it is cancelled). This needs two things: a one-off app registration by Detent (part A) and the customer connecting their own diary with Tony (part B).

### Part A. Detent, once, before Wednesday 09/12

Someone at Detent with rights to register applications in Detent's own Microsoft Entra (Azure Active Directory) does this, at https://entra.microsoft.com, App registrations, New registration.

1. [ ] Name: for example `Detent Engage`. This is the name the customer sees when asked to allow access.
2. [ ] Supported account types: "Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant)". This matches `MICROSOFT_TENANT_ID=common`, so any business's Microsoft 365 account can connect.
3. [ ] Redirect URI: platform "Web", and the address exactly as Engage builds it (server/runtime/oauth.ts): the public address followed by `/api/oauth/outlook/callback`. For example, if PUBLIC_ORIGIN is `https://engage.example.co.uk`, the redirect URI is `https://engage.example.co.uk/api/oauth/outlook/callback`. Same spelling, `https`, no slash at the end. One wrong character and Microsoft refuses the sign-in.
4. [ ] API permissions: Add a permission, Microsoft Graph, Delegated permissions, and tick exactly these three (Engage asks for these and no others, server/shared/calendar.ts `OUTLOOK_SCOPES`): `offline_access`, `User.Read`, `Calendars.ReadWrite`. Do not add application permissions.
5. [ ] Certificates and secrets: New client secret. Description `Engage production`, and choose an expiry (for example 12 or 24 months). Copy the secret Value at once (it is shown only once) straight into the server's `.env` (step 7). Write the expiry date on the go-live sheet and put a reminder in the team calendar a month before it: when the secret expires, no customer can book against Outlook until a new one is made and put in `.env`.
6. [ ] Overview page: copy the "Application (client) ID". This is not a secret.
7. [ ] On the production server only, in `.env`: `MICROSOFT_CLIENT_ID=` the application (client) ID, `MICROSOFT_CLIENT_SECRET=` the secret value, `MICROSOFT_TENANT_ID=common`, `OUTLOOK_CONNECTOR_ID=outlook`. Never put the secret in git, a chat, an email or a ticket. Restart the API service.
8. [ ] Run the smoke test (section 11). The line `Outlook configured` must say `yes`. It reads only whether the two settings are present and never shows them.
9. [ ] Publisher verification. Microsoft marks a multitenant app from an "unverified" publisher, and many business tenants then do not let ordinary staff allow it themselves. Verifying the publisher (Branding and properties, "Publisher verification", which needs Detent's Microsoft Partner Network ID and a verified domain) removes that, but it can take days. Start it if you can, but plan on the customer's Microsoft 365 administrator giving admin consent on Wednesday (part B, step 3).

Write on the go-live sheet: the application (client) ID, the redirect URI used, the secret's expiry date, and whether the publisher is verified.

### Part B. Tony with the customer, Wednesday 09/12

Do this sitting with the person whose diary takes the appointments (the "diary owner").

1. [ ] The diary owner must sign in to Engage with the same email address as their Microsoft 365 account. Engage refuses a calendar whose email does not match the person signed in ("Connect the calendar matching your sign-in email"). If needed, invite them in Team access with that exact address first.
2. [ ] Signed in as the diary owner, open Calendar. Choose Microsoft 365 / Outlook and select Connect. Microsoft asks them to sign in and to allow Detent Engage to read their profile and read and write their calendar. They choose Accept. They come back to Engage, which now shows the calendar as connected.
3. [ ] If Microsoft says "Need admin approval" (or similar), their organisation does not let staff allow apps themselves. Their Microsoft 365 administrator must grant admin consent once, for the whole organisation, by opening this address while signed in as an administrator:
   `https://login.microsoftonline.com/THEIR-TENANT/adminconsent?client_id=DETENT-CLIENT-ID`
   where `THEIR-TENANT` is their Microsoft 365 domain (for example `bridalshop.co.uk`) or their tenant ID, and `DETENT-CLIENT-ID` is the application (client) ID from part A (not a secret, safe to send to them). The administrator reviews the three permissions and chooses Accept. Then the diary owner repeats step 2.
4. [ ] Still on Calendar, check the Working hours, timezone (Europe/London), call length, buffer and notice, then Publish callback changes.
5. [ ] Test booking. In Try assistant (or on the customer's test page), start a new conversation, choose Talk to a person, fill in the form with a test name and Tony's email, pick one of the offered times and Confirm callback.
   - [ ] In Outlook (the diary owner's calendar), the event appears at that time within a minute or two.
   - [ ] In Engage, Leads shows the request, and Calendar shows the booking.
6. [ ] Test cancellation. In Leads, open the test request and cancel it (status Cancelled).
   - [ ] The event disappears from Outlook.
   - [ ] Engage shows the request as Cancelled.
7. [ ] If the event does not appear or disappear, do not let the customer start testing with Outlook. Use the internal Engage calendar for Thursday (Calendar, choose Internal calendar, Publish callback changes) and tell engineering. Note the time of the test and the lead name, never any password.
8. [ ] Choose the same busy time in Outlook as a test event and check that Engage no longer offers it to a new visitor conversation.
