# Engage capacity (v0.7, measured 07/12/2026 to 08/12/2026, SQLite and SQL Server)

## The short version

**Typed chat, worst case, stated plainly: 5,000 typed visitors sending at once needs about 50 servers of 4 vCPU; the
shipped configuration (one 4 vCPU server, 4 serving processes) supports about 100 at p95 2.5 s.** Measured on SQL
Server 2022 with Node 24: 100 visitors sending within the same 3 seconds, spread over 4 processes, first reply p95
2.51 s; 150 gave p95 2.72 s; 1,000 gave p95 19.8 s, all answered, no errors. The 50 is extrapolated from that figure
(5,000 / 100) and also needs a SQL Server sized for the write rate; it was not measured. SQL Server ran on the same 4
vCPU machine as the servers and load clients (it used about 1.5 cores), so a separate database server should do
better; re-measure on the target before relying on it.

**Typed chat, normal pace:** visitors reply every 15 to 35 seconds. On SQL Server one process carries 1,000 open
conversations at first reply p95 2.66 s (no errors); 1,500 slowed to p95 8.3 s. So 5,000 open conversations need
about 5 processes, 2 servers of 4 vCPU (measured per process, extrapolated to 5; not measured as one run).

- **Target (product owner):** each customer can run 1,000 voice calls and 5,000 typed conversations at the same time.
  Engage's own limits never turn a genuine visitor away; only a real infrastructure limit or clear abuse does.
- **Voice: one server process holds 1,000 calls at once.** On SQL Server, 1,000 of 1,000 calls arriving over 30
  seconds were admitted, p50 96 ms, p95 1.9 s. On SQLite p95 0.18 s, held steady for 10 minutes with no memory growth,
  about 1 GB of memory.
- **Beyond that, add server processes.** The app already runs as several processes on one database (v3.1 WP2):
  voice capacity, abuse limits and alerts are counted across all of them, a call is reachable from any process, and if
  one process dies the others carry on.
- **OpenAI's limits apply separately.** Every customer shares Detent's OpenAI organisation limits (Realtime sessions,
  requests and tokens per minute) unless a customer is given its own OpenAI project. Check them with
  `node scripts/load/quota-check.mjs` before raising capacity (docs/spec-v3.1/OPERATIONS.md, A1).

| | One customer at full load (1,000 voice + 5,000 typed) | Each extra customer at full load |
|---|---|---|
| Voice | 1 process holds it; 2 recommended so a restart does not drop calls | +1 process (+2 for restart headroom) |
| Typed, visitors replying every 15 to 35 s (normal) | about 5 processes, 2 servers (SQL Server: 1,000 per process at p95 2.66 s) | +2 servers |
| Typed, all 5,000 sending in the same few seconds (worst case) | about 50 servers of 4 vCPU (100 per server at p95 2.5 s, extrapolated) | +50 servers |
| Suggested server size | 4 vCPU, 8 GB, 4 serving processes, SQL Server on its own machine sized for the write rate | |

Set `ENGAGE_SERVING_PROCESSES` to the number of processes and keep `ENGAGE_VOICE_PER_PROCESS=1000` (the measured
figure) so the platform voice cap is right; staff are alerted at 70% of it. On SQL Server set `SQL_POOL_MAX=50` per
process at these loads; usage counters use their own pool of `SQL_COUNTER_POOL_MAX` connections (default 10).

## RC2.1 typed-chat speed-up (Live review F14 and F17), measured 08/12/2026 on SQLite, Node 24

What changed: a typed Live turn now reads the enquiry questions, the adopted guidance (with the workspace record and
guidance stage it needs) and the calendar connections through a 15-second cache in each serving process
(server/shared/turn-config-cache.ts), instead of from the database on every turn. A write to any of those tables
through the store clears it in that process at once; another process sees the change within 15 seconds.
ENGAGE_CONFIG_CACHE=off turns it off with the rest of the configuration cache. Nothing the visitor is told changed.

Not changed, because each would change what Live is told and so could change answers (left for a product decision):
capping knowledge lookups at 5 results of 600 characters, deleting earlier lookup results from the Live session after
each turn, and reading history only when a new Live session opens (since F6, history is also used to pass replies Live
did not give, such as instant replies, into an open session). Resending instructions only when they change was
already shipped in RC2.

Same harnesses and settings before and after, provider stubbed (300 ms to first text, 900 ms to the answer), one
container with 4 vCPU shared by the servers and the load clients. SQL Server was not re-measured, so the SQL Server
figures elsewhere in this document are unchanged.

Statements per typed turn (scripts/load/capacity-mixed.ts, one process, 1,000 visitors, 2 messages each, sent within
3 seconds, one customer). Five runs each, before and after run alternately:

| | Statements per served turn | First reply p95 (ms) | Served, errors |
|---|---|---|---|
| Before | 32.0, 32.8, 32.5, 32.0, 32.1 (median 32.1) | 6,361, 6,269, 9,456, 8,108, 7,343 (median 7,343) | 2,000 of 2,000, 0 |
| After | 30.7, 30.8, 30.7, 30.5, 30.4 (median 30.7) | 8,018, 7,509, 6,142, 6,601, 8,639 (median 7,509) | 2,000 of 2,000, 0 |

Statement trace (ENGAGE_QUERY_TRACE=on, one process, 300 visitors, 3 messages each, 900 turns, about half of them
Live): adopted guidance reads 452 before, 2 after; calendar connection reads 452 before, 2 after; 31.8 statements per
served turn before, 30.9 after.

Four processes on 4 vCPU (scripts/load/capacity-multi.ts --procs 4 --voice 0, each visitor sends one message within 3
seconds), two runs each:

| Typed visitors at once | First reply p95 before (ms) | After (ms) | Mean CPU per process before / after | Served, errors |
|---|---|---|---|---|
| 100 | 1,497 and 1,452 | 1,509 and 1,476 | 13% / 12% | all, 0 |
| 250 | 1,453 and 1,440 | 1,525 and 1,472 | 24% / 19% | all, 0 |
| 1,000 | 2,661 and 1,798 | 1,701 and 2,801 | 52% / 54% | all, 0 |

Plainly: about 1.4 fewer database statements per typed turn (about 3 fewer per Live turn), and no first-reply change
that these runs can tell apart from run-to-run variation. On SQLite at these loads the first reply is mostly the
simulated model time and the widget's polling. The largest single remaining cost per turn is that polling: each request,
including each poll, re-reads the conversation and counts against the per-address limit, about 8 of the 31 statements
in the trace. That is Live review F15, not changed here. On SQL Server each statement costs the server more, so the saving may be larger there; it has not
been measured.

## SQL Server (measured 08/12/2026, SQL Server 2022 in a local container, Node 24)

SQL Server ran in the same 4 vCPU container as the servers and the load clients. Provider stubbed as below.

| Run | Before tonight's SQL Server fixes | After |
|---|---|---|
| Voice: 1,000 calls over 30 s, one process | 533 of 1,000 admitted, admission p50 76 s | 1,000 of 1,000, p50 96 ms, p95 1.9 s |
| Typed: 250 sending at once, one process (2 messages each) | p95 10.3 s, 6 failed turns | 500 of 500 answered, p95 7.2 s, 0 errors |
| Typed: 250 at once through converseWithAgent | p95 17.6 s, 14 failed turns | 500 of 500, p95 8.0 s, 0 errors |
| Typed: 100 at once, one process | | p95 1.77 s, 0 errors |
| Typed: 150 at once, one process | | p95 2.82 s, 0 errors |
| Typed normal pace: 1,000 open conversations, one process | | 3,000 of 3,000, p95 2.66 s, 0 errors |
| Typed normal pace: 1,500 / 2,000, one process | | p95 8.3 s / 19.7 s, 0 errors |
| **4 processes on 4 vCPU (C2b)**: 100 / 150 / 200 / 250 sending at once | 400 at once: p95 12.4 s | p95 2.51 / 2.72 / 3.52 / 4.47 s, 0 errors |
| 4 processes: 400 / 600 / 1,000 sending at once | | p95 8.8 / 12.9 / 19.8 s, all answered, 0 errors |

In the 4-process runs each process used about 45% of one core: the machine, not Engage, was the limit (SQL Server
about 1.5 cores, 4 load clients). Across the 4 processes about 45 to 50 replies a second were answered (about 12 a
second per process). One process on SQLite answers about 250 at once within p95 2.5 s; on SQL Server each statement
costs the server more (the SQL Server driver), so about 100 to 150.

Three causes were found with SQL Server's own wait statistics and fixed:

- **Usage counter rows were locked for the whole turn.** The shared counters (per-visitor limit, daily usage) were
  updated inside each turn's transaction, so a busy customer's turns queued on the same rows until each turn
  committed: 2,144 s of update-lock waits and 197 deadlocks in one 250-visitor burst, which failed 6 to 14 turns. The
  counters now run outside the turn transaction, each as one short statement, on their own small connection pool (on
  the main pool a turn holding a connection would wait for a second one, which deadlocked the pool at 250 at once).
- **The voice capacity count was quadratic.** It looked up each call's process with a correlated query (about 10 s
  per count at 1,000 calls). It now reads the few process records first and counts the calls in one pass.
- **Crossing a usage alert stalled replies.** When a busy customer crossed 80% or 100% of the daily allowance, every
  turn in flight on every process queued for the same alert lock, each holding a database connection (4 processes, 400
  at once: p95 9 to 12 s, 4,700 lock samples on one lock). Each process now makes one attempt at a time.

## What was measured

The runs below: one container with 4 vCPU (shared by the server processes and the load clients), Node 22 and 24, the
local SQLite store, the provider stubbed (a fake OpenAI Realtime call in-process for voice; text model stub 300 ms to first text,
900 ms to the answer). Harnesses: `scripts/load/capacity-mixed.ts` (one process) and `scripts/load/capacity-multi.ts`
(several processes, one shared store); typed chat is driven by the spec v3.1 harness `scripts/load/qualify.mjs`.
These are Engage's own overheads, not OpenAI latency. SQL Server figures are in the section above. Re-run on the target
before relying on the exact figures.

### One process: voice

| Run | Admitted | Admission p50 / p95 / max | Peak memory | Event-loop p99 | Notes |
|---|---|---|---|---|---|
| 100 at one instant | 100 / 100 | 410 / 658 / 708 ms | 416 MB | 75 ms | |
| 250 at one instant | 250 / 250 | 851 / 1,596 / 1,690 ms | 440 MB | 105 ms | |
| 500 at one instant | 500 / 500 | 1,658 / 2,950 / 3,241 ms | 585 MB | 205 ms | |
| 1,000 at one instant | 1,000 / 1,000 | 3,725 / 6,754 / 7,056 ms | 986 MB | 424 ms | degrades: one CPU core |
| 1,000 over 30 s, one customer, plus 500 past the cap, 5% provider 429s, 300 typed | 964 (36 got a simulated 429) | **8 / 179 / 1,842 ms** | 929 MB | 147 ms | final code (lock-free admission) |
| Soak: 965 calls held 10 minutes | all stayed open | | RSS 856 to 844 MB, heap 676 to 667 MB | 21 ms | no growth; about 4% of one core while holding |

Overload (500 starts past a full platform): every one was offered typed chat (503 with the "voice is busy, type here"
line), existing calls kept working, and the platform-full alert was logged and recorded. Simulated OpenAI 429s at call
start were offered typed chat the same way. Nothing is billed for a refused or failed call: the call's usage record is
created only after OpenAI accepts the call (server/runtime/live-voice.ts).

### One process: typed chat (all visitors send within 3 seconds)

| Typed visitors | Served | First reply p50 / p95 | Peak memory | Errors |
|---|---|---|---|---|
| 250 (with 250 voice) | all | 61 to 1,512 / 2,100 to 3,520 ms | 626 MB | 0 |
| 500 (with 250 voice) | all | 84 to 1,537 / 5,155 to 6,907 ms | 797 MB | 0 |
| 1,000 | all | 4,693 / 6,872 ms | 504 MB | 0 |
| 2,500 | 88% | 9,490 / 18,721 ms | 843 MB | 12% timed out at 30 s |
| 5,000 | 46% | 11,524 / 23,512 ms | 859 MB | 54% timed out at 30 s |

No visitor was refused by an Engage limit in any run.

### One process: typed chat at a normal pace (the widget's path, after the fixes)

Visitors reply every 15 to 35 seconds (three messages each), through converseWithAgent, one customer.

| Open conversations | Messages a second | First reply p50 / p95 | Errors | CPU (one core) | Peak memory |
|---|---|---|---|---|---|
| 1,000 (before the profiling fixes) | 29 | 39 / 1,437 ms | 0 | 42% | 718 MB |
| 2,000 (before / after) | 56 | 984 / 1,773 ms, then 173 / 1,477 ms | 0 | 76% / 63% | 794 / 753 MB |
| 2,500 (before / after) | 70 | p95 23,381 ms, then 458 / 1,737 ms | 30 / 0 | 80% / 72% | 834 / 870 MB |
| 3,000 (after) | 77 | 1,038 / 8,156 ms | 0 | 75% | 884 MB |

### Several processes on one store

| Run | Voice admitted | Admission p50 / p95 | Typed | Kill one process |
|---|---|---|---|---|
| 3 processes, one customer: 1,000 voice over 30 s + 5,000 typed at once | 996 (one process's share was 331 to 333) | 37 / 328 ms | 79% served, p95 22.7 s (CPU: 3 servers and their clients on 4 vCPU) | other calls 200 of 200 still working; callers on the killed process told "please retry or type your question"; conversations 50 of 50 kept; new calls admitted |
| 3 processes, 3 customers: 3,000 voice over 60 s + 3,000 typed (earlier code) | 3,000 of 3,000 | 10 / 82 ms | all served, p95 15.3 s | as above, but a new call was refused for up to 45 s (since fixed: capacity is now freed within 15 s) |

Each process held about 1,000 calls in about 740 MB. A call's status asked of a different process was forwarded to
the owning process correctly (200 of 200).

## What was fixed tonight because of these tests

- A daily count on voice starts refused a customer's 201st voice call of the day and the 21st in a minute. Removed.
- The general per-address API limit (300 a minute) cut off a second voice caller on the same shop wifi or mobile
  network (each call polls about 240 times a minute). Voice is exempt; the limit is now 3,000 a minute.
- Every voice start queued on one platform-wide lock (mean wait 170 ms, maximum 1.4 s), and on a per-customer lock held
  for the whole provider call (up to 20 s). Admission is now lock-free and starts take no transaction lock.
- Every typed message for a customer updated one counter row (a hot row for one busy customer on SQL Server). Spread
  over 8 rows.
- Provider rate limits or outages at call start showed a bare error. They now offer typed chat.
- Typed turns through converseWithAgent (the widget's path when spoken forms are on) had no shared admission: no
  per-visitor abuse limit, no usage counting, a scan of up to 1,000 message rows a turn and a whole-workspace lock.
  Fixed; at 1,000 visitors sending at once the median first reply fell from 6.4 s to 1.4 s.
- Profiling a typed turn (node --cpu-prof under the harness) found two hot spots: every message near a customer's
  daily alert read all 8 usage rows (now at most every 5 s), and the conversation history on SQLite sorted every
  message the customer had (now a conversation index). One process went from collapsing at 2,500 sustained
  conversations (p95 23 s) to p95 1.74 s, and from 38.6 to about 31 queries a turn.
- Root cause of the silent process exits seen in multi-process runs: a port already in use. Express 5 passes a listen
  failure to the callback, which ignored it, so the process said it was listening and then exited with code 0 (the
  production start-up in server/index.ts had the same pattern). A listen failure now exits with code 1 and says why;
  the harness lets the operating system choose ports. 20 multi-process runs in a row with a process killed mid-load:
  no exits, no errors.
- A dead process's voice calls held platform capacity for up to 45 s. Each process now renews a liveness lease every
  5 s (15 s expiry) and only calls of live processes count, so capacity is freed within 15 s.

## Known limits and open items

1. **Typed chat throughput per process is CPU-bound** (Node runs request work on one thread). Carry more by adding
   processes. Remaining per-turn cost after tonight's fixes (profiled): about 31 database statements a turn, most of
   them the widget's polling while an answer is prepared (each poll is counted by the per-address limiter and re-reads
   the conversation). RC2.1 (above) caches the per-turn enquiry setup, guidance and calendar connection reads; the
   callback settings are still read twice when a conversation starts. Replacing polling with a pushed result is the
   next step (Live review F15).
2. **"5,000 simultaneous typed conversations" depends on how often visitors send.** On SQL Server one process holds
   1,000 conversations with visitors replying every 15 to 35 seconds at p95 2.66 s, so 5,000 need about 5 processes
   (2 servers). If all 5,000 send in the same few seconds, about 50 servers of 4 vCPU (extrapolated from 100 per
   server).
3. **Not measured: real OpenAI sockets.** Voice keeps one server-side WebSocket per call for events (audio goes
   browser to OpenAI directly); typed Live keeps one WebSocket per active conversation (closed after 3 idle minutes).
   Their memory and CPU at 1,000 and 5,000 are not in these figures.
4. **SQL Server on its own machine is not measured.** The SQL Server runs shared 4 vCPU with the servers and clients.
   Check two query plans on the target: the voice lease count (migration 024's index) and a conversation's latest
   messages (Message filtered by customer and conversation, newest first). If the second scans the customer's messages
   by time, add an index on Message (idx_conversation_id, created_date) through the schema-index list
   (docs/SQLSERVER-SCHEMA.md). The burst figure (100 per server at p95 2.5 s) is the one to re-measure first.
5. **Typed chat when OpenAI rate-limits:** a failed Live text turn answers "Sorry, I can't reply just now. Please try
   again in a moment." Retrying with backoff and then offering the enquiry form belongs in the Live conversation
   logic (server/shared/live-chat.ts, another stream); not changed here. Nothing is billed for a failed turn (no reply
   is recorded).
6. **A burst of 1,000 voice starts in the same instant** takes up to 7 s to admit on one process (CPU). Spread over 30
   seconds it is under 0.2 s at p95. More processes spread a burst.
