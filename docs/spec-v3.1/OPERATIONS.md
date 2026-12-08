# Spec v3.1: operations, flags, rollback and handoff

Applies to builds 2026.12.07v0.2 to 2026.12.07v0.5 on branch `claude/elegant-brown-cys2p4`. Nothing here has been
deployed. Production deployment, the target-environment capacity run and the retirement sign-off are not done and
need the people named below.

## 1. Deployment steps (staging first, then production)

1. **Back up the database.**
2. **Apply migration 004.**
   - Run `node --import tsx scripts/migrate.ts` with the target's SQL_* settings. It applies `database/004-spec-v31.sql`.
   - The migration only adds tables: BackgroundJob, ConversationProposal, GuidanceArchive, IdempotencyRecord, ProcessLease and RateCounter. No existing business table changes.
   - It is safe to run twice; the second run reports nothing to do. Verified twice on SQL Server 2022 by the gates.
3. **Set the environment** (section 2). The defaults reproduce the behaviour these builds were tested with.
4. **Shared upload storage.** Set `STORAGE_PATH` to a folder that every web and worker process can read and write. A network share is fine. Uploads are staged there before a worker reads them.
5. **Serving processes.**
   - Run at least two web processes and one worker. Either use `node scripts/serve-cluster.mjs --web 2 --workers 1 --port 3101`, or define separate WinSW services with `ENGAGE_ROLE=web` or `ENGAGE_ROLE=worker`.
   - Put every web process in the IIS ARR farm with the health test `/api/health/ready`.
   - `ENGAGE_ROLE=all` (the default) keeps the old single-process layout, with jobs running in the API process.
6. **Size the SQL pool.** Each process opens up to `SQL_POOL_MAX` connections (default 20) plus `SQL_COUNTER_POOL_MAX` for the usage counters (default 10; keep it small). The SQL Server must accept (web + workers) x (SQL_POOL_MAX + SQL_COUNTER_POOL_MAX) connections (docs/GO-LIVE.md, SQL connection sizing).
7. **Smoke test.**
   - `/api/health/ready` returns 200 on every web process.
   - Upload a file and watch it move from queued to completed.
   - Ask a confirmed instant reply in the widget. The stored reply has turn trace engine `instant`.

## 2. Feature flags and settings

All are environment variables, read at start-up. Restart the processes after a change.

| Variable | Default | What it does | Rollback value |
|---|---|---|---|
| `ENGAGE_ANSWER_FIRST` | on | Typed questions that match a confirmed or edited instant reply, still supported by approved knowledge, are answered before any model call (instant class). | `off`: every turn takes the full Live path, as in 2026.12.07v0.1 |
| `ENGAGE_GUIDANCE_RETIREMENT` | not set (stage from the database, `archived` after upgrade) | Caps the retirement stage for Suggested behaviour updates. It can only lower the stage. | `off`: behaviour updates as before (panel and endpoints back). `archived`: hidden, but adopted guidance still applies |
| `ENGAGE_BACKGROUND_UPLOADS` | on | Uploads return a job id and are processed by a worker. | `off`: uploads are processed in the request, as before |
| `ENGAGE_ROLE` | all | `web`, `worker` or `all` | `all` |
| `ENGAGE_DRAIN_MS` | 0 (5000 in serve-cluster) | How long a stopping process reports not-ready before it closes | |
| `ENGAGE_WORKER_CONCURRENCY` | 1 | Jobs at once per worker process | |
| `ENGAGE_JOBS_PER_TENANT`, `ENGAGE_JOBS_GLOBAL` | see server/shared/jobs.ts | Per-customer and overall running-job limits | |
| `ENGAGE_JOB_LEASE_MS`, `ENGAGE_JOB_MAX_ATTEMPTS`, `ENGAGE_JOB_KEEP_DAYS` | see jobs.ts | Lease expiry before another worker reclaims a job, retry cap, retention | |
| `ENGAGE_ANALYSIS_CAP` | 1000 | Most conversations read by one analysis run | |
| `ENGAGE_ANALYSIS_LOOKBACK_DAYS` | 90 | Analysis window | |
| `ENGAGE_ANALYSIS_MIN_CONVERSATIONS` | 2 | Distinct conversations before a question is proposed | |
| `ENGAGE_VISITOR_MINUTE_LIMIT` | 30 | Messages a minute per visitor (abuse limit; staff can set `visitor_minute_limit` per customer) | v0.7: the only per-visitor refusal |
| `ENGAGE_ADDRESS_MINUTE_LIMIT` | 1,000 | Messages a minute per network address (abuse limit; shop wifi, carrier NAT and office testing share an address) | v0.7 |
| `ENGAGE_API_ADDRESS_LIMIT` | 3,000 | General API requests a minute per network address (was a fixed 300); Live voice calls are exempt | v0.7: two voice callers behind one address were cut off at 300 |
| `ENGAGE_MAX_MINUTE_MESSAGES`, `ENGAGE_MAX_DAILY_MESSAGES` | 10,000, 1,000,000 | Upper bounds staff can set for a customer's minute and day alert thresholds | v0.7: alerts only, never stops |
| `LIVE_VOICE_MAX_SESSIONS` | measured | Optional override of the platform voice cap. Default: `ENGAGE_VOICE_PER_PROCESS` (measured, docs/CAPACITY.md) x `ENGAGE_SERVING_PROCESSES` (1), bounded by `ENGAGE_VOICE_PLATFORM_CEILING` (100,000). Alert at 70%; when full: logged as `voice_platform_capacity_full`, flagged, one email a day to platform owners | v0.7 |
| `ENGAGE_VOICE_PER_PROCESS`, `ENGAGE_SERVING_PROCESSES` | measured, 1 | Measured voice calls one serving process holds, and how many serving processes run | v0.7: per-customer voice has no cap by default (alert at 800; optional staff `voice_hard_cap`) |
| `ENGAGE_VOICE_CALL_MINUTES` | 20 | Voice call length for customers without their own `voice_call_minutes` (5 to 120) | v0.7 (was a fixed 15) |
| `ENGAGE_LIVE_TEXT_PER_CUSTOMER`, `ENGAGE_LIVE_TEXT_ALERT`, `ENGAGE_LIVE_TEXT_PER_VISITOR` | none, 4,000, 2 | Open ChatGPT Live typed-chat connections per process: optional per-customer cap, per-customer alert, per-visitor | v0.7 |
| `SQL_POOL_MAX` | 20 | Connections per process | |
| `STORAGE_PATH` | ./storage | Upload staging, which must be shared across machines | |

## 3. Exact rollback

Roll back in this order and stop at the first step that clears the problem.

1. **Instant answers wrong or unwanted.** Set `ENGAGE_ANSWER_FIRST=off` and restart. No data changes. Every turn uses the full Live path again.
2. **Retirement causing a problem.** Run `node --import tsx scripts/guidance-retirement.ts rollback --to archived`, or `--to off`. Alternatively set `ENGAGE_GUIDANCE_RETIREMENT=off` and restart. Archived records are never deleted, so nothing needs restoring.
3. **Uploads or workers misbehaving.** Set `ENGAGE_BACKGROUND_UPLOADS=off` and `ENGAGE_ROLE=all` on one process, then stop the workers. Queued jobs stay in BackgroundJob and resume when workers return.
4. **Whole release.**
   - Redeploy 2026.12.07v0.1 (commit 1ba79e5) with the flags above at their rollback values.
   - The 004 tables can stay: v0.1 does not read them.
5. **Remove the 004 tables (last resort).**
   - Run `database/rollback/004-spec-v31.sql`.
   - It refuses to drop a table that still holds rows, so archived guidance and job history are never lost by accident.
   - Export the rows first if you really mean to remove them.

## 4. Actions for Tom (CTO)

| # | Action | Why | How |
|---|---|---|---|
| T1 | Review and merge the branch | No production change without review | Branch `claude/elegant-brown-cys2p4`; commits 2026.12.07v0.2 to v0.5 |
| T2 | Apply migration 004 on staging, then production | New tables | Section 1 step 2 |
| T3 | Provision shared `STORAGE_PATH` and two or more web processes plus a worker | SCALE-02, UP-01b | Section 1 steps 4 to 6 |
| T4 | Size the SQL Server pool | SCALE-04 | (web + workers) x SQL_POOL_MAX; watch `/api/metrics` lock and pool wait |
| T5 | Run the staged capacity qualification on staging | CAP-01, CAP-M1 to M4, TEST-02, G3 | `node scripts/load/seed-local.ts` style tenants on staging, then `qualify.mjs` at 300, 1,000 and 3,000 users, overlapping and `--burst`, with `--spread`. Use the real provider and a 60-minute soak. Zero deadline misses is the pass mark |
| T6 | Real voice timing | PERF-01 voice, QQ-proof voice, FLOW-proof voice | Real calls on a test workspace with confirmed replies, then `node scripts/load/voice-probe.mjs --sql`, export, `--in` |
| T7 | Fix the v0.4 commit subject if CI's version check blocks the merge | v0.4's subject has a colon after the version | Reword it in a fresh branch when merging, or accept the one exception; later commits are correct |

## 5. Actions for the account owner (Paul)

| # | Action | How |
|---|---|---|
| A1 | Check provider quotas against the target | Read the limits in the OpenAI console (Settings, Limits), then on the target run `node scripts/load/quota-check.mjs --check --rpm N --tpm N --realtime-sessions N --out quota.json`. The key stays in the environment and is never printed. The default forecast for 3,000 users is 3,150 typed Live requests a minute, 18.9m tokens a minute and 2,250 concurrent Realtime sessions, all including 1.5x headroom. |
| A2 | Retirement sign-off | When the classification counts in the Command Centre retirement panel have been reviewed, sign off there (name, note) or run `scripts/guidance-retirement.ts sign-off --by "Name, role" --note "..." --confirm RETIRE`. Until then the stage stays Archived and visitors see no change. |
| A3 | Release sign-off (G4) | The specification requires product-owner sign-off before production. Not given here. |
