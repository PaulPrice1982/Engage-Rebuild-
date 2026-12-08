# Detent Engage v0.7: pre-go-live security review

Reviewed 07/12/2026 on branch `claude/v07-security` (from `claude/v07-cloud-base`). Scope: tenant isolation, sign-in and permissions, injection, secrets and logs, uploads, data protection and dependencies. Every fix has a test in `tests/server/security.test.ts` that fails without it.

## The short version

- **No customer can see or change another customer's data.** We tried this across every customer, visitor and staff function, with two workspaces on a real copy of the API. Every record is checked against the caller's workspace. Visitor chats also need a secret held only by that visitor's browser.
- **Ten problems were fixed before go-live.** Two were serious:
  - a 25 KB spreadsheet upload could crash the server for every customer;
  - conversation retention (deleting old chats after 30 days) never ran in production.
- **Retention has to be switched on in production** (see the production checklist). It is off until someone does, so nothing is deleted by surprise.
- **Some data-protection gaps are accepted for go-live and need a plan within 30 days.** Erasing a single person's data and erasing a whole customer are both incomplete (see "Accepted for go-live").
- **Dependencies:** `pnpm audit --prod` found no known vulnerabilities. No real secrets are in the repository or its history. Every key-shaped string is a test placeholder.

## Findings fixed on this branch

| # | Risk | What could have happened | Where | Fix |
|---|---|---|---|---|
| 1 | High | A customer admin uploads a crafted 25 KB spreadsheet or Word file. It unpacks to gigabytes in memory, the server process crashes and every customer's assistant goes down. | `server/shared/xlsx-lite.ts`, `server/runtime/integrations.ts`, `server/shared/journey-import.ts` | Everything unpacked from one file is capped at 60 MB in total, with at most 100 sheets. Word files are checked before the Word reader opens them. |
| 2 | High | Conversation retention, customer erasure and the erasure ledger only ran on the Dev server. In production, visitor transcripts would have been kept forever, against our stated 30-day policy. | `server/runtime/retention.ts:14`, `server/runtime/daily-maintenance.ts:16` | Retention now runs on any server with `ENGAGE_RETENTION=on` and `PRIVACY_ERASURE_LEDGER` set. **It must be switched on in production.** |
| 3 | Medium | The login rate limit (30 tries per 15 minutes) was skipped by writing the login address in a slightly different form (`unifiedLogi%6E`). That allowed fast password guessing across many accounts. | `server/app.ts:53` | The limit is now applied to the function the server actually runs. |
| 4 | Medium | Anyone could use "email me a summary" to send their own text, such as a phishing link, from the bridal retailer's email address to any inbox. Changing a browser-chosen id removed the daily limit. | `server/shared/content-send.ts:76` | Each address now gets at most 3 emails a day from a business, and each business sends at most 50 a day. |
| 5 | Medium | A Detent administrator (not an owner) could change plans, prices, the conversation cap and a customer's discount. These are owner-only by our own rules. | `server/functions/manageBilling/entry.ts` | These changes now need a platform owner. |
| 6 | Medium | A pilot user tied to one customer, whose email was also a team member at a second customer, could read the second customer's live chats and reply as that business. | `server/shared/team-access.ts:13` | A pilot sign-in now only ever works for its own workspace. |
| 7 | Low to medium | A visitor, or text planted in a chat, could make a Detent Action call a different address on the business's own API than the one configured, using the business's API key. | `server/shared/detent-actions.ts:189` | Inputs of `.` and `..` are refused. |
| 8 | Low | The calendar connection could send a user to an outside website after sign-in, via an address such as `https://<our site>//evil.example`. | `server/runtime/oauth.ts:9` | The return address must be a plain page on our site. |
| 9 | Low | Any website could sign a user out with a link or image. | `server/app.ts` (`/api/auth`) | Sign-out now needs a POST from our own site. |
| 10 | Low | When a lead or booking failed with a server error, the internal error message was shown to anonymous visitors. | `manageLeadRequest/entry.ts:215`, `calendarBooking/entry.ts:171` | Visitors now see only the generic message. |

## Accepted for go-live (with the reason and the follow-up)

| Risk | Issue | Why it is acceptable now | Follow-up |
|---|---|---|---|
| Medium | **Erasing one person is not possible.** Retention only clears chat transcripts. These tables keep names, emails and phones until the whole customer is erased: leads, contacts, bookings, callback requests, content-send and email logs, orders, live handovers, pipeline events and action runs. | The first customer has no historic data. A subject access or erasure request can be handled by hand in the database within the one-month legal deadline, following [PRIVACY-REQUESTS.md](PRIVACY-REQUESTS.md) (platform owner, tenant-scoped SQL for every table, recorded in the subject erasure ledger). | Add a staff "erase this person" action keyed on email, phone or visitor id. Set retention periods for leads, contacts and bookings. |
| Medium | **Erasing a whole customer leaves some data behind:** sales-content PDFs and support screenshots on disk, unexpired export files, and the customer's user accounts and sessions. | No customer is due for erasure in the next 30 days. | Add these to the erasure job (`server/shared/retention.ts`). |
| Medium | **The customer data export misses some personal-data tables:** content sends, email log, callback activity, support requests, live handovers, orders, pipeline events, action runs, audit events, transcript imports and team people. | Exports are owner-only and rare. Missing tables can be added by hand if asked. | Add them to `EXPORT_PARTS` in `server/shared/customer-export.ts`. |
| Medium | **Portal and admin pages can be shown inside another website's frame** (clickjacking). There is no Content-Security-Policy. | Needs a header set on IIS for every page except `/widget`. That is a server setting, not code. | See the production checklist. |
| Medium (design) | **Detent Actions run with the business's own API key on whatever id the visitor gives.** An action such as "look up order {{order_id}}" lets any visitor look up any order. | No actions are configured for the first customer. | Only approve actions that do not return another customer's data, or link the input to a verified email. Add a warning to the action setup screen. |
| Low to medium | **Login responses reveal which emails have accounts**, through response timing and the "too many attempts" message. | Rate limits now apply properly (fix 3). | Make every login path take the same time and return the same message. |
| Low to medium | **Anyone can register against an invited but not yet verified email**, then keep requesting new 6-digit codes. | Guessing a code needs about 500,000 attempts over many IP addresses, and the invitee gets an email for every code. | Cap codes per email per day. Stop `register` overwriting an invited account. |
| Low | The chat summary email still includes the visitor's own words. | Volume is now capped (fix 4). | Consider sending only the assistant's answers. |
| Low | The widget receives the host's email address and, in some modes, the internal lead score. | The host email is a business address. Changing it touches the widget booking screen, which is too risky this week. | Return the host name only. |
| Low | Visitor usage limits are partly keyed on a browser-chosen id, so one person can use up a customer's daily allowance faster. | The per-IP and per-workspace limits still apply. | Key visitor limits on the client address and the conversation. |
| Low | Test-payment mode can be switched on by a customer. | It only works with the built-in test store, so no real goods or money are involved. | Refuse it in production unless staff allow it. |
| Low | A customer admin can point bookings at a colleague's personal calendar connection. | Only Detent staff can add team members. | Require the colleague to accept the link. |
| Low | `ingestText` stores a file reference supplied by the caller. A bad value would stop that customer's erasure job. | Only that customer's own admin can do this. | Remove `fileUri` from `ingestText`. |
| Low | Any Detent staff role can decrypt archived conversations. Access is audited. | Policy decision. | Make it owner-only if the policy says so. |
| Low | Two owners demoting each other at the same moment could leave no owner. | It needs two owners acting at the same second. | Run staff-access changes under one lock. |
| Low | Repeated wrong passwords lock any account for 15 minutes. | This is the price of brute-force protection. | Consider lockouts that also take the IP address into account. |
| Info | Admin and pilot session tokens are kept in `sessionStorage`, readable by any script on the page. | React escapes all visitor and model text. No unsafe HTML rendering was found. Booking and terms links must be https. | Add a strict Content-Security-Policy. |

## What was checked and found sound

- **SQL injection:** every query goes through `server/runtime/store.ts` and `sql-filter.ts`. Values are always bound parameters on SQL Server and SQLite. Field names are checked against a strict pattern.
  - There is no Postgres path in this code, so the `SET LOCAL app.tenant_id` rule does not apply yet.
  - A few staff-only filters pass request fields straight through, so an operator object could be supplied. They stay inside the caller's workspace.
- **Widget and email content:** visitor and model text is rendered by React, which escapes it. Email templates escape every value, and other emails are plain text. Uploaded SVG logos are cleaned and served under a sandbox policy.
- **Prompt injection into tools:** the chat, voice, booking, callback and shop tools take no record ids from the model, or check every id against the visitor's own conversation and workspace. Detent Actions are tied to the workspace and need confirmation. Outbound calls block private network addresses.
- **Sessions:** all session tokens are 256-bit random values stored only as SHA-256 hashes, and last 8 hours. The cookie is `HttpOnly; SameSite=Lax; Secure` in production. Password reset signs out every session.
- **Cross-site requests:** cross-site requests are refused by an Origin check, and the admin and pilot tokens travel in headers.
- **OAuth (Outlook and Google):** the state value is tied to a cookie, PKCE (S256) is used, and the calendar account must match the signed-in email. Tokens are stored with AES-256-GCM.
- **Card data:** no card numbers are stored. Chat text is scrubbed of card numbers (Luhn check), and only payment-provider references are kept. Payment webhooks are signature-checked and tied to the right customer.
- **Logs:** structured events carry ids and counts, not message text, emails or tokens. The email log records template, recipient and status, never the body. One caveat: the generic `request_failed` log line includes the error message, and a database error can quote a value.
- **Provider keys and SMTP passwords:** stored encrypted and never sent back to the browser.
- **Development API keys:** this code has no development API key feature, so the "print once, store as SHA-256" rule had nothing to check.
- **Uploads:** there is a type allow-list and size caps (10, 20 and 60 MB). Zip uploads take at most 50 files, refuse nested zips, and use only the base file name. Stored files get random names, and the path is re-checked before deletion. The Word reader does not expand XML entities.
- **Website import:** pages are fetched through a fixed reader service. Private addresses, credentials and custom ports are refused.
- **`.env.example`:** contains no real values.

## Production server checklist (must be checked on the server itself)

**Retention and maintenance**
1. Set `ENGAGE_RETENTION=on` and `PRIVACY_ERASURE_LEDGER` to a file outside the database and file backups. Check the ledger survives a restore.
2. With item 1 set, the worker service also runs, in production, billing (daily usage summaries and scheduled plan changes), plan usage alert emails and the staff audit checkpoint. Detent Memory and pre-recorded answers refresh daily (switch `MEMORY_AND_WARM`). Only the daily website refresh and the sector learning run on Dev alone. The full list, with each switch, is in docs/GO-LIVE.md section 7.

**TLS and headers**
3. TLS 1.2 or later only, with a valid certificate. HSTS is already sent by the app and by `public/web.config`.
4. Done in RC2: `deploy/static.web.config` (the website's web.config) and `public/web.config` send `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'` on every response except `/widget`, which customer sites frame through the installation code. They are IIS URL Rewrite outbound rules keyed on the URL the browser asked for (`UNENCODED_URL`), because `/widget` and the portal pages are both served from `index.html`. A response that already has a Content-Security-Policy keeps it with `frame-ancestors 'self'` added. Check on the server with the commands in docs/GO-LIVE.md section 8.
5. Add a Content-Security-Policy for the app pages. Test it against the widget and voice first.

**IIS and network**
6. IIS/ARR must pass the real visitor address in `X-Forwarded-For`. Otherwise every visitor shares one rate-limit bucket of 300 requests a minute.
7. IIS must not decode `%2F` or double-decode paths.
8. The Node API binds `0.0.0.0` (`HOST=0.0.0.0`, the default) behind IIS, and the Windows Firewall allows the API port (3001) only from this server itself, where IIS runs and connects to `127.0.0.1:3001`, and blocks it from every other computer, so only IIS on 80 and 443 is reachable from the internet. The rule (created on every run by `deploy/Install-Application-Backends.ps1` and `Update-Application-Backends.ps1`, replaced if it exists): `New-NetFirewallRule -Name 'Detent-engage-API-block-remote' -DisplayName 'Detent Engage Live API: block port 3001 from other computers' -Direction Inbound -Protocol TCP -LocalPort 3001 -RemoteAddress Any -Action Block -Profile Any`. Windows Firewall does not filter loopback, so IIS is unaffected, and a block rule wins over any allow rule. If IIS ever runs on another server, replace it with an allow rule for that server's address only (`-RemoteAddress IIS-SERVER-IP -Action Allow`) and the default inbound Block (docs/GO-LIVE.md section 1). Why not `127.0.0.1`: a loopback-only bind left the API healthy but unreachable from anything that does not connect over loopback (a proxy or a port mapping, server/index.ts), so the standing rule is one bind setting everywhere and the firewall, not the bind address, keeps the port private. IIS still reaches the API at `127.0.0.1:3001`. Check from outside the server that `https://YOUR-ADDRESS:3001` cannot be reached (docs/GO-LIVE.md sections 1 and 8).
9. IIS serves only `dist`.

**Environment settings**
10. `NODE_ENV=production`, so the session cookie gets `Secure`.
11. `PUBLIC_ORIGIN` must be the exact public https address.
12. `ALLOW_REGISTRATION` is not `true`.
13. `BOOTSTRAP_ADMIN_PASSWORD` is removed after bootstrap.
14. `ENGAGE_INTERNAL_SECRET` is at least 32 random characters.

**SQL Server**
15. The app's login has data read/write and `sp_getapplock` only: no `db_owner`, no DDL at runtime. Migrations use a separate login.
16. `SQL_ENCRYPT=true` and `SQL_TRUST_CERTIFICATE=false`.
17. Backups are encrypted, access-controlled, and have a written expiry.

**Secrets**
18. The `.env` file and the provider-key files can be read only by the service account.
19. `TOKEN_ENCRYPTION_KEY` is 32 random bytes, backed up separately from the database. Losing it disconnects every calendar.
20. `STORAGE_PATH` sits outside the web root, with the same file permissions as the `.env` file.

**Integrations**
21. Microsoft app registration: the redirect URI is exactly `<PUBLIC_ORIGIN>/api/oauth/outlook/callback`. Use `MICROSOFT_TENANT_ID` if only one tenant should connect. The client secret's expiry date is in the diary.
22. The sending domain has SPF, DKIM and DMARC.
23. The bridal retailer's commerce settings do not use test payment mode.
24. Node 24 is installed, as `package.json` requires. This review ran on Node 22.
