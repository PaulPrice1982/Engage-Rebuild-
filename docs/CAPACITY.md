# Engage capacity (v0.7, measured 07/12/2026 to 08/12/2026)

## The short version

- **Target (product owner):** each customer can run 1,000 voice calls and 5,000 typed conversations at the same time.
  Engage's own limits never turn a genuine visitor away; only a real infrastructure limit or clear abuse does.
- **One server process holds 1,000 voice calls at once.** It admits them in under 0.2 s (p95) when they arrive over
  about 30 seconds, keeps them steady for 10 minutes with no memory growth, and uses about 1 GB of memory.
- **One server process carries about 2,500 typed conversations** with visitors replying every 15 to 35 seconds (about
  70 messages a second), first words on screen within 1.8 s for 95% of replies (300 ms simulated model time included).
  At 3,000 it slows (p95 8 s) without failing. If everyone sends in the same few seconds, one process answers about
  250 at once within about 2 to 2.5 s; beyond that it slows rather than failing.
- **Beyond that, add server processes.** The app already runs as several processes on one database (v3.1 WP2):
  voice capacity, abuse limits and alerts are counted across all of them, a call is reachable from any process, and if
  one process dies the others carry on.
- **OpenAI's limits apply separately.** Every customer shares Detent's OpenAI organisation limits (Realtime sessions,
  requests and tokens per minute) unless a customer is given its own OpenAI project. Check them with
  `node scripts/load/quota-check.mjs` before raising capacity (docs/spec-v3.1/OPERATIONS.md, A1).

| | One customer at full load (1,000 voice + 5,000 typed) | Each extra customer at full load |
|---|---|---|
| Voice | 1 process holds it; 2 recommended so a restart does not drop calls | +1 process (+2 for restart headroom) |
| Typed, visitors replying every 15 to 35 s (normal) | 2 processes (measured: 2,500 per process at p95 1.74 s) | +2 processes |
| Typed, all 5,000 sending in the same few seconds (worst case) | about 20 processes for p95 under 2.5 s (extrapolated from 250 per process) | +20 processes |
| Suggested server size | 4 vCPU, 8 GB, 4 serving processes, plus SQL Server sized for the write rate | +1 such server |

Set `ENGAGE_SERVING_PROCESSES` to the number of processes and keep `ENGAGE_VOICE_PER_PROCESS=1000` (the measured
figure) so the platform voice cap is right; staff are alerted at 70% of it.

## What was measured

All runs: one container with 4 vCPU (shared by the server processes and the load clients), Node 22, the local SQLite
store, the provider stubbed (a fake OpenAI Realtime call in-process for voice; text model stub 300 ms to first text,
900 ms to the answer). Harnesses: `scripts/load/capacity-mixed.ts` (one process) and `scripts/load/capacity-multi.ts`
(several processes, one shared store); typed chat is driven by the spec v3.1 harness `scripts/load/qualify.mjs`.
These are Engage's own overheads, not OpenAI latency, and not SQL Server. Re-run on the target before relying on the
exact figures.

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
   the conversation) and per-turn configuration reads (callback settings twice, enquiry setup, guidance, calendar
   connections) that the configuration cache does not yet cover. Caching those and replacing polling with a pushed
   result are the next steps; both touch other streams' files and were not changed tonight.
2. **"5,000 simultaneous typed conversations" depends on how often visitors send.** Measured on one process: 2,500
   conversations with visitors replying every 15 to 35 seconds hold p95 1.74 s, so 5,000 need 2 processes. If all
   5,000 send in the same few seconds, about 20 processes (extrapolated).
3. **Not measured: real OpenAI sockets.** Voice keeps one server-side WebSocket per call for events (audio goes
   browser to OpenAI directly); typed Live keeps one WebSocket per active conversation (closed after 3 idle minutes).
   Their memory and CPU at 1,000 and 5,000 are not in these figures.
4. **Not measured: SQL Server.** The runs use SQLite. On SQL Server, set `SQL_POOL_MAX` (20 connections per process by
   default) to about 50 per process at these loads and check two query plans: the voice lease count (migration 024's
   index) and a conversation's latest messages (Message filtered by customer and conversation, newest first: it should
   use the conversation lookup column, not scan the customer's messages by time). If it does not, add an index on
   Message (idx_conversation_id, created_date) through the schema-index list (docs/SQLSERVER-SCHEMA.md).
5. **Typed chat when OpenAI rate-limits:** a failed Live text turn answers "Sorry, I can't reply just now. Please try
   again in a moment." Retrying with backoff and then offering the enquiry form belongs in the Live conversation
   logic (server/shared/live-chat.ts, another stream); not changed here. Nothing is billed for a failed turn (no reply
   is recorded).
6. **A burst of 1,000 voice starts in the same instant** takes up to 7 s to admit on one process (CPU). Spread over 30
   seconds it is under 0.2 s at p95. More processes spread a burst.
