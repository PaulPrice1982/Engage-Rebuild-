# Architecture

Browser → IIS HTTPS → static dist files or /api reverse proxy → Node.js API on 127.0.0.1:3001 → Microsoft SQL Server.

The frontend API adapter retains the existing import name src/api/base44Client.js so UI components continue using the same call shapes. It sends requests exclusively to the local /api routes. The production package contains no Base44 SDK.

server/functions contains 29 migrated endpoint handlers; server/shared retains authorization, evidence validation, lead qualification, booking and voice rules. server/runtime supplies account authentication, SQL storage, SMTP, local document extraction, OpenAI calls and optional Google/Microsoft OAuth. Internal service entities are never exposed as a public generic CRUD API. The admin console has its original entity/operation allowlist; customer operations enforce current workspace ownership and membership.

## SQL storage

Each entity has a separate table in the engage schema. IDs and creation/update metadata are ordinary SQL columns. The full record is stored in an ISJSON-checked data column to retain arrays, optional fields and the original schema's extensibility. Typed computed SQL columns expose the schema fields directly for reporting. Bounded, persisted lookup columns index workspace, conversation, email, public embed key and token digests where available. The database has 28 tables, including independent account/session/OAuth tables.

The adapter binds every query value as a SQL parameter and validates identifiers. It implements the original filters, sorting, pagination, counts and batch operations. Numbers compare numerically; array membership uses OPENJSON. Request transactions and SQL application locks serialize writes for each workspace. Returned server failures and thrown exceptions roll back the request; expected sign-in failures commit lockout counters. External SMTP/provider side effects are not part of the SQL transaction and cannot be rolled back.

The runtime SQL account needs SELECT, INSERT, UPDATE and DELETE on the engage schema. Use a separate migration account for DDL. Native account email, native session digests and OAuth state digests have unique lookup indexes. Do not expose SQL Server to browser clients.

## Authentication and integrations

Native passwords use salted scrypt hashes; server-side sessions store only SHA-256 digests. Cookies are HttpOnly and SameSite=Lax, with Secure enabled in production. Registration and recovery use expiring, single-use challenges. Role assignment stays server-side. Issued admin/pilot sessions retain their existing token-digest, expiry and credential-version checks. The bootstrapped admin signs in at /login; issued expiring administrators use /admin-login.

Google sign-in is optional. Microsoft calendar authorization uses per-account OAuth with PKCE, state bound to an HttpOnly browser cookie, email matching, and AES-256-GCM encrypted provider tokens. Store TOKEN_ENCRYPTION_KEY securely and back it up: changing it requires reconnecting calendars. Native sessions are required to connect host calendars.

OpenAI serves evidence selection and voice through server credentials. PDF/DOCX text extraction runs locally. Website ingestion retains the existing Jina reader integration and public-address checks. Configure outbound network access to these providers and the SMTP host as needed.

Health: GET /api/health/live checks the process; GET /api/health/ready checks the migrated SQL schema. Function calls use POST /api/functions/{name}. Authentication uses /api/auth/* and OAuth uses /api/oauth/{provider}/{start|callback}. The API denies cross-origin direct requests; the public widget is embedded as a same-origin iframe on approved customer websites.
