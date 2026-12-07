# Scaling Engage (v0.7)

The plan is 1,000 customers within 12 months and 2,000 within 24, each with hundreds to thousands of conversations open at once. Production is SQL Server; development and the tests use the SQLite copy, which runs the same statements.

This page says what v0.7 changed, what was measured and how, what must still be checked on production SQL Server, and where the next limits are. Every number here was measured on SQLite in a 4-core development container with the load-test model simulator. None of it is SQL Server or production evidence.

## What changed

### Work that used to grow with the number of customers

| Area | Before v0.7 | Now |
| --- | --- | --- |
| Tenant lookups on SQL Server (`workspace_id`, `embed_key`, `conversation_id` and the other indexed fields) | Filters tested `JSON_VALUE([data], ...)`, so SQL Server read every customer's rows in the table, even though `[idx_<field>]` columns and indexes existed | Equality and `$in` filters also test the indexed `[idx_<field>]` column (found from `sys.index_columns` when the pool connects), so each lookup can seek the index. The JSON test stays, so results are exact. |
| Workspace by embed key | Read 3 times per visitor request (kill switch gate, request lock key, the function itself) | Served from the configuration cache (below); 0 reads per request once warm |
| Widget configuration check (every open page every 20 seconds, every 2 seconds in a voice call) | 1 or more statements per check, plus a write to the shared rate-limit counter | Served from the configuration cache; its per-address limit is counted in the process, not in the database |
| Background job poll (each worker lane, about once a second) | Took the platform-wide claim lock every poll | One indexed read; the lock is taken only when a job is waiting |
| Daily jobs (memory and warm-up, customer health) | Each process's timer ran the whole job for every customer, so N processes ran it N times a day | Split into shards (`runShards`, 16 by default, `ENGAGE_SCHEDULER_SHARDS`); each shard runs once a day across all processes, a failed shard is retried, a crashed process's shard is taken over when its lease expires |
| Reading every row of a table (telemetry, health) | `OFFSET` paging, which re-reads every earlier row for each page | Key paging (`id` greater than the last one, or `created_date` and `id` for windowed reads) |
| Hourly operations run | Read every workspace, every model call and every reply of the last 24 hours into memory, at most 50,000 of each, and silently left out the rest | Streams the window a page at a time with only the fields it uses; keeps only per-customer totals; no ceiling; snapshots looked up 200 customers at a time |
| Staff Operations view | Read the newest 1,000 snapshots, so above about 1,000 customers the platform row and some customers dropped out | Platform row by scope; every customer's latest figures, without their history |
| Staff Customers list | Loaded the newest 100 whole workspaces and filtered them in the browser; company-record summaries stopped at 1,000 | Searched, filtered, sorted and paged on the server (`listCustomers`), 50 a page; the earlier list, used only by an API without `listCustomers`, now has summaries for every customer |
| Care figures and the 15-minute go-live check | Up to 20,000 rows by `OFFSET`; every whole workspace; one checklist lookup per live customer | Key-paged with no ceiling; a few fields; only newly live customers read in full |
| Expired leases (finished voice calls, finished scheduler shards) | Kept for ever | Deleted by housekeeping an hour after they expire |
| Voice call ceilings | Fixed at 200 on the platform and 10 per customer | Same defaults; `ENGAGE_VOICE_PLATFORM_CEILING` and `ENGAGE_VOICE_TENANT_CEILING` raise the bounds for a deployment sized for more |

### The configuration cache

`server/runtime/config-cache.ts` keeps each process's copy of the workspace for an embed key or id, and the platform kill switch.

- Any write to `Workspace` or `PilotSettings` through the store clears the writing process's cache and adds one to a shared "configuration epoch" row in the database after the write commits.
- Each process reads the epoch at most once a second, however busy it is, and drops everything it holds when the epoch has moved. A change made on any process reaches every other process within about a second (measured: under 1.5 seconds across two operating-system processes). That is inside the 5 seconds the kill switch allows for live calls and the 60 seconds it allows for the website.
- No entry is used for more than 30 seconds whatever happens to the epoch, and for no more than 3 seconds while the epoch cannot be read.
- Callers get a copy, so a handler that changes its object cannot change the cache. Unknown keys are cached too, so a flood of made-up keys does not reach the database; a new workspace's key is found at once because creating it moves the epoch.
- Limits per process: 10,000 entries and 128 MB (`ENGAGE_CONFIG_CACHE_ENTRIES`, `ENGAGE_CONFIG_CACHE_MB`). 2,000 customers need about 4,000 entries.
- Rollback: `ENGAGE_CONFIG_CACHE=off` sends every read to the database again, as before v0.7. It takes effect on the next request; no restart is needed.

### Database migration 022 (index-only)

`database/022-scale-indexes.sql` adds, and `database/rollback/022-scale-indexes.sql` removes:

- lookup columns and indexes on three small tables: `BackgroundJob.status`, `PilotSettings.name`, `OperationsSnapshot.scope`;
- three composite indexes on existing columns of the large tables: `IX_Message_workspace_created`, `IX_Conversation_workspace_created`, `IX_AgentUsage_workspace_created` (`[idx_workspace_id],[created_date]`).

It creates no table and changes no row. The rollback loses no data; lookups then read whole tables again.

Production runs only `database/001-initial.sql`, so the same guarded batches are generated into 001 (after every table, behind the `-- engage:index-batches` marker, from `server/runtime/schema-indexes.mjs`). `deploy/Update-Application-Backends.ps1` and `pnpm db:migrate` run the tables in one transaction and then each index batch in its own transaction. On Dev, `server/runtime/apply-dev-schema.ts` runs 022 the same way (one short transaction per batch) and stops if any 022 index is then missing. See `docs/SQLSERVER-SCHEMA.md`.

## What was measured

### Statements per visitor turn and per widget check

`tests/server/scale.test.ts` runs the real API and store on SQLite. Each turn is sent exactly as the widget sends it (the question, then the same turn resent every 150 ms until it is complete) with the simulated model's default times (450 ms, then 650 ms). Three turns per run, three runs. "Cache off" is `ENGAGE_CONFIG_CACHE=off`, the earlier behaviour.

| | Cache off (before) | Cache on (v0.7) |
| --- | --- | --- |
| Database statements per text turn | 46 to 52 | 32 to 34 |
| Requests per turn (the widget resending the turn) | 5 to 6.3 | 5 to 6.3 |
| Statements per request | 8.3 to 9.1 | 5.8 to 6.3 |
| Workspace reads by embed key per request | 3 | 0 |
| Statements per widget-config check | 1 | 0 |

What is left in a cached turn, per request: about 2 updates to the shared rate-limit counters (the per-address API limit and chat admission) and about 2.6 reads of the same conversation by id. Those are the next things to cut (see Next limits).

The test also checks:

- a change made in a second operating-system process sharing only the database is seen within about a second, including by `/api/widget-config`;
- 60 interleaved reads for two workspaces never return the other workspace; keys are exact; changing a returned copy does not change the cache;
- a daily job over 200 customers in 8 shards, started at the same moment in two processes, runs each customer once; does not run again that day; retries only a failed shard; takes over a crashed process's shard after its lease expires;
- housekeeping removes expired call and shard leases and keeps live ones;
- the hourly operations run, read in pages of 7, counts every row once, including rows that share a creation time, and its figures equal the figures over all rows at once;
- the 15-minute care run over 1,238 customers costs 6 statements;
- the Customers list and the earlier list's summaries cover every customer past the old 1,000 ceiling.

### Load runs: many customers, many conversations, one and two processes

`scripts/load/scale-run.mjs` creates a new SQLite database in a temporary folder, seeds synthetic businesses, starts one or more serving processes on it, and runs `scripts/load/qualify.mjs` with every visitor on its own conversation, spread over every customer and every process. Each open page also checks the widget configuration every 20 seconds. It samples `/api/metrics` on each process every 2 seconds.

Settings: 2 knowledge facts per customer, visitor think time 2 to 6 seconds (all visitors arrive within 6 seconds, so this is a burst), simulated model, Node 22.23.5, 4 CPU cores shared by the load generator, the servers and SQLite.

| Run | Turns served | Turns a second | Instant reply onset p50 / p95 | Checked reply onset p50 / p95 | Deadline misses | Memory per process: start, peak | Statements per chat request | Statements per widget check |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 500 customers x 2 conversations, 1 process | 2,000 of 2,000, 0 errors, 0 refused | 55.6 | 70 ms / 4.4 s | 1.43 s / 6.3 s | 441 of 2,000 | 261 MB, 349 MB | 9.1 | 0.14 |
| Same, 2 processes | 2,000 of 2,000, 0 errors, 0 refused | 59.2 | 36 ms / 332 ms | 1.32 s / 3.3 s | 184 of 2,000 | 254 MB, 305 MB; 257 MB, 347 MB | 8.9; 8.8 | 0.18; 0.23 |
| Same, 2 processes, cache off (`ENGAGE_CONFIG_CACHE=off`) | 2,000 of 2,000, 0 errors, 0 refused | 59.3 | 80 ms / 278 ms | 1.42 s / 3.2 s | 165 of 2,000 | 256 MB, 311 MB; 254 MB, 312 MB | 12.0; 12.2 | 1.0; 1.0 |
| 2,000 customers x 1 conversation, 2 processes, arrivals spread over 50 s | 2,000 of 2,000, 0 errors, 0 refused | 28.3 | 6 ms / 19 ms | 1.18 s / 1.40 s | 0 | 254 MB, 299 MB; 254 MB, 283 MB | 9.6; 9.7 | 0.67; 0.66 |

Deadlines: instant replies under 1 second, checked replies under 2 seconds. The simulated model alone takes about 1.1 seconds for a checked reply. In the 2,000-customer run each customer's page was open only briefly, so most widget checks were that customer's first on that process (one read, then cached); with pages open for longer the figure falls towards 0, as in the 500-customer runs. On SQLite the cache makes no visible difference to reply times, because SQLite reads are in-process; on SQL Server each removed statement is a network round trip.

What these runs show:

- Memory per process is flat in the number of customers: about 250 MB when started, 300 to 350 MB at the peak of 1,000 simultaneous visitors, and the configuration cache holds one entry per customer key. With 2,000 customers the peak was 283 to 299 MB per process.
- Statements per chat request are 8.8 to 9.7 with the cache on and 12.0 to 12.2 with it off. They are higher than the 6 in the test because every visitor here starts a new conversation (the first turn creates it).
- No turn failed or was refused. Deadline misses under the burst are this box running out of CPU and SQLite allowing one writer at a time across processes; a second process more than halved them. These are not SQL Server figures.

### How to repeat

```
pnpm install --frozen-lockfile
node --import tsx --test tests/server/scale.test.ts
node scripts/load/scale-run.mjs --customers 500 --conversations 2 --turns 2 --instances 2 --out report.json
ENGAGE_CONFIG_CACHE=off node scripts/load/scale-run.mjs --customers 500 --conversations 2 --turns 2 --instances 2 --port 3601
node scripts/load/scale-run.mjs --customers 2000 --conversations 1 --turns 1 --instances 2 --think 30000-50000 --port 3701
```

`ENGAGE_QUERY_TRACE=on` (refused when `NODE_ENV=production`) adds statement shapes to `/api/metrics` so a hot path can be read statement by statement. `/api/metrics` always reports statements per API route.

## What must be checked on production SQL Server

None of the following has been run against SQL Server yet.

### 1. Index seeks in the query plans

Run on a restored copy of production (or Dev with production-sized data), with Query Store on, and look at the actual execution plans of the statements below. Each should be an Index Seek (plus Key Lookup) on the index named, not a Clustered Index Scan or Table Scan.

| Statement | Index that should be sought |
| --- | --- |
| Workspace by embed key | `IX_Workspace_embed_key` (database/001) |
| Any table by customer (`workspace_id` equality or `$in`) | `IX_<Table>_workspace_id` |
| Messages and conversations by conversation | `IX_<Table>_conversation_id` |
| A customer's latest messages, conversations, usage | `IX_Message_workspace_created`, `IX_Conversation_workspace_created`, `IX_AgentUsage_workspace_created` (022) |
| Worker job poll (`status` in queued, processing, cancel requested) | `IX_BackgroundJob_status` (022) |
| Platform switch and settings by name | `IX_PilotSettings_name` (022) |
| Operations snapshots by scope, 200 at a time | `IX_OperationsSnapshot_scope` (022) |
| Hourly operations window (`created_date >= @from`, then key pages) | `IX_AgentUsage_created`, `IX_Message_created` (database/001) |

Things to look for:

- On start, the API reads which `[idx_<field>]` columns lead an index. If the log shows `index_map_unavailable`, the account cannot read `sys.index_columns` and every lookup falls back to reading whole tables. Grant `VIEW DEFINITION` on the `engage` schema.
- Parameters are sent as `nvarchar(max)`; the lookup columns are `nvarchar(254)` and `created_date` is `nvarchar(30)`. Check the plans show a seek with no `CONVERT_IMPLICIT` on the column. The filter converts the parameter (`CONVERT(nvarchar(254), @p)`) for the lookup columns; `created_date` comparisons have no such conversion yet, so check those plans in particular.
- The Customers list reads a few fields of every customer for each page view. At 2,000 customers that is a scan of `Workspace`, `CustomerProfile` and `CustomerHealth` by design; check it stays under about 200 ms.

### 2. Connection pool sizing

Each process opens up to `SQL_POOL_MAX` connections (default 20, allowed 5 to 200). The total is (web processes + workers) × `SQL_POOL_MAX`.

- Work it out from the statement rate: connections busy on average = statements per second × average statement time. For example 1,000 turns a second × 33 statements × 2 ms = 66 busy connections across all processes, before peaks.
- Keep the total below about 70% of the SQL Server's `max worker threads` and its licence's practical limit, and watch for `THREADPOOL` waits and for requests waiting on the pool.
- Check `sys.dm_exec_sessions` for the count per host during a load run on staging, and lock waits per family in `/api/metrics`.

### 3. How long the 022 index builds take, and whether to build them online

The three composite indexes on `Message`, `Conversation` and `AgentUsage` read each table once. As written, 022 builds them offline: while each builds, writes to that table wait, and `Message` is written on every visitor turn. The three lookup columns are added to small tables and are quick.

Production gets these indexes from 001 on its next backend update (above). Before that update on a production database that already holds data:

1. On a restored copy, record each table's size (`sp_spaceused 'engage.Message'` and the same for the other two) and time the script with `SET STATISTICS TIME ON`. Nothing here estimates that time; it depends on the data and the server.
2. If the edition supports online index builds (Enterprise, Developer, Azure SQL), build the three large-table indexes online and resumable before the update; 001 (and 022 on Dev) then finds them and skips them:

```sql
CREATE INDEX [IX_Message_workspace_created] ON [engage].[Message] ([idx_workspace_id],[created_date]) WITH (ONLINE = ON, RESUMABLE = ON, MAXDOP = 2);
CREATE INDEX [IX_Conversation_workspace_created] ON [engage].[Conversation] ([idx_workspace_id],[created_date]) WITH (ONLINE = ON, RESUMABLE = ON, MAXDOP = 2);
CREATE INDEX [IX_AgentUsage_workspace_created] ON [engage].[AgentUsage] ([idx_workspace_id],[created_date]) WITH (ONLINE = ON, RESUMABLE = ON, MAXDOP = 2);
```

3. On Standard edition (no online builds), run the update in a quiet window. Expect visitor turns to wait while the `Message` index builds.
4. Check the log and tempdb have room for the largest index.

### 4. A load run against SQL Server

`scripts/load/qualify.mjs` can drive any environment (`--bases`, `--spread`, `--widget-poll`). Run it against staging on SQL Server with production-like data, with `/api/metrics` sampled, before relying on any throughput figure. `scale-run.mjs` only creates local SQLite databases.

## Next limits

In rough order of when they bite. The arithmetic uses the measured 32 to 34 statements per turn.

1. **Total visitor traffic on one SQL Server.** 2,000 customers with 300 conversations open each is 600,000 conversations. If each sends a turn every 45 seconds, that is about 13,000 turns a second, about 440,000 statements a second, far more than one SQL Server will serve for this workload. At "thousands" of conversations per customer it is several times more. v0.7 removed the costs that grew with the number of customers; it did not change the cost of a turn enough for the top of the range. Before the platform carries that level of traffic it needs the next three items and, most likely, customers split across several databases.
2. **Polling for the answer.** The widget resends a turn every 150 ms until the answer is ready, so a turn is about 5 to 6 requests and each one reads the conversation and counts against the rate limits. Streaming the answer to the page (one request per turn) would cut statements per turn by about two thirds.
3. **Shared rate-limit counters.** About 2 database updates per request, all on one table. Options: count in each process and reconcile every few seconds, or move the counters to a shared in-memory store.
4. **Repeated reads of the same conversation.** About 2.6 reads by id per request; one read per request is enough.
5. **Widget checks over HTTP.** 600,000 open pages checking every 20 seconds is 30,000 requests a second. They cost no database work now, but each still reaches Node. The response is public and cacheable (`max-age`), so put a CDN or IIS output caching in front of `/api/widget-config`.
6. **The staff Customers list** reads a few fields of every customer per page view; fine to about 10,000 to 20,000 customers.
7. **Hourly operations snapshots** are written one per customer (about 4 statements each); 8,000 statements an hour at 2,000 customers is fine.
8. **Configuration cache size.** Above about 5,000 customers raise `ENGAGE_CONFIG_CACHE_ENTRIES`.

## Switches

| Variable | Default | What it does |
| --- | --- | --- |
| `ENGAGE_CONFIG_CACHE` | on | `off` reads every workspace and the platform switch from the database again (rollback) |
| `ENGAGE_CONFIG_CACHE_ENTRIES`, `ENGAGE_CONFIG_CACHE_MB` | 10,000, 128 | Configuration cache size per process |
| `ENGAGE_SCHEDULER_SHARDS` | 16 | Shards for daily jobs (1 to 256) |
| `SQL_POOL_MAX` | 20 | Connections per process (5 to 200) |
| `ENGAGE_VOICE_PLATFORM_CEILING`, `ENGAGE_VOICE_TENANT_CEILING` | 200, 10 | Upper bounds for the voice call limits |
| `ENGAGE_QUERY_TRACE` | off | `on` adds statement shapes to `/api/metrics` (not in production) |
