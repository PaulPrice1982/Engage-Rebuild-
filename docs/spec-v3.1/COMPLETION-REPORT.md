# Spec v3.1: completion report

Build 2026.12.07v0.5, branch `claude/elegant-brown-cys2p4`. **Not deployed.** Production deployment, the 3,000-user
target run, real voice measurement and the two sign-offs are outstanding and named below.

## 1. What was delivered

| Feature | What a customer or visitor sees | Status |
|---|---|---|
| Suggested behaviour updates retired safely | The panel and button are gone. Adopted guidance keeps working, everything is archived and nothing is deleted. Rollback is by flag, panel or command line. | Verified. The move to Retired waits for sign-off. |
| Shared background analysis | A single Analyse run, held as a durable job with progress, feeds both drawers. Real conversations only, redacted. | Verified |
| Suggested quick replies drawer | Amber button and right drawer with search, filter, sort and paging. Select and add, with a result per item. Missing facts become knowledge drafts awaiting approval. | Verified |
| Suggested flows drawer | Amber button and right drawer. Preview, simulate and open in the editor. Approve into the draft only, never live. | Verified |
| Evidence checks | Figures and claim words must be in approved knowledge, at acceptance and again on every use. | Verified (scope: departure 7) |
| Graph drafts, simulation, publication | Revision-aware drafts. Publishing is blocked while a step links to a reply that is not live. A stored position never points at a deleted step. | Verified |
| Answer-first runtime | A typed question matching an accepted reply is answered before any model call. On voice, Live is given only the checked replies. | Text verified. Live voice unverified (departure 10). |
| Durable background uploads with workers | 202 with a job id, separate worker processes, checkpoints, retry and cancel. Reload-safe progress. | Verified |
| Multi-process readiness | Two or more web processes plus workers, draining readiness, shared limits and job leases. | Verified locally. Target environment unverified. |
| No false states | Saved, accepted, drafted or published is shown only after the server confirms it. Failures stay selected. | Verified by UI tests |

## 2. Commits

| Version | Commit | Content |
|---|---|---|
| 2026.12.07v0.2 | 11c5ec5 | WP1: requirement checklist, load harness, baseline |
| 2026.12.07v0.3 | c3d5b59 | WP2: background uploads, workers, short transactions, shared limits, multi-process serving |
| 2026.12.07v0.4 | b35809d | WP3: retirement, shared analysis, both drawers (subject format exception, departure 11) |
| 2026.12.07v0.5 | this commit | WP4/5: answer-first runtime, flow entry and guards, load evidence, voice and quota scripts, handoff |

## 3. Tests

- **Full gate set on SQL Server 2022:**
  - lint, typecheck, build: pass
  - unit and integration tests: all pass
  - workflow tests: pass
  - migration applied twice: pass
  - SQL tests: 5 of 5 pass
- **New test files, one per gate:**
  - spec31-coordination
  - spec31-jobs
  - spec31-serving
  - spec31-retirement
  - spec31-proposals
  - spec31-answer-first (10 tests)
  - tests/spec31-ui.mjs, the UI checks
- **Existing tests changed:** only where a retired feature's assertion or a new component stub required it. The reason is stated in each commit message. No test was skipped, deleted or loosened.

## 4. Performance (simulated provider, single SQLite process)

| Run | Class | p50 | p95 | p99 | Max | Misses |
|---|---|---|---|---|---|---|
| Baseline 300 overlapping | Instant | 1388 | 1720 | 1856 | 2120 | 452 of 461 |
| Baseline 300 overlapping | Verified | 1413 | 1828 | 1922 | 1990 | 0 |
| WP4 300 overlapping | Instant | 5 | 17 | 27 | 83 | 0 of 450 |
| WP4 300 overlapping | Verified | 1178 | 1399 | 1480 | 1496 | 0 of 450 |
| WP4 300 burst | Instant | 492 | 946 | 975 | 981 | 0 of 448 |
| WP4 300 burst | Verified | 1793 | 2171 | 2309 | 2326 | 88 of 452 |
| WP4 1,000 overlapping | Instant | 46 | 283 | 1073 | 1740 | 20 of 1537 |
| WP4 1,000 overlapping | Verified | 1334 | 2126 | 2816 | 3145 | 89 of 1463 |

All runs had zero errors and zero rejects. Raw files are in docs/spec-v3.1/evidence.

**What this means.** The instant class is fixed at 300 users. Under a synchronised burst and at 1,000 users there are
still misses, so the zero-miss qualification is **not met locally**. These runs use one SQLite process and a simulated
model delay. The target layout (SQL Server, two or more web processes, the real provider) has not been measured and
no claim is made for it. The 3,000-user stage was not run here.

## 5. Unverified items and how to verify them

| Item | Script or instruction | Owner |
|---|---|---|
| 300, 1,000 and 3,000-user qualification on the target, text | scripts/load/qualify.mjs (OPERATIONS.md T5) | Tom |
| 60-minute soak, worker restart, drain, provider delay (CAP-M4) | qualify.mjs with long --turns and think time while restarting a worker and a web process | Tom |
| Spoken onset per class, real voice (PERF-01 voice, QQ-proof, FLOW-proof, TEST-F2 voice) | scripts/load/voice-probe.mjs (T6) | Tom |
| Provider quotas (SCALE-06) | scripts/load/quota-check.mjs (A1) | Account owner |
| Retirement to Retired (MIG-03) | Panel or scripts/guidance-retirement.ts sign-off (A2) | Account owner |
| Release sign-off (G4) | Product owner | Account owner |

## 6. Migrations, configuration, flags and rollback

See docs/spec-v3.1/OPERATIONS.md. In brief:

- **Migration.** Migration 004 adds six tables, and its rollback script refuses to drop a table that holds data.
- **Flags.** `ENGAGE_ANSWER_FIRST`, `ENGAGE_GUIDANCE_RETIREMENT` and `ENGAGE_BACKGROUND_UPLOADS` each switch their feature back to the v0.1 behaviour without a data change.
- **Whole-release rollback.** Redeploy 2026.12.07v0.1 (1ba79e5).
