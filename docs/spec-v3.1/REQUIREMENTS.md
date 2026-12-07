# Detent Unified Implementation Specification v3.1: requirement checklist

Living checklist. Created before any code change (WP1) and updated as work lands. The final status of every row is
in the omission audit at the end of this file.

- Spec baseline named in the document: 2026.12.06v0.10. That version does not exist in this repository. `main` holds
  only the initial commit; the current build is branch `claude/elegant-brown-cys2p4` at 2026.12.07v0.1 (1ba79e5). All
  work is applied on top of that build. Recorded as a discrepancy.
- Status values: **Planned**, **Implemented and verified**, **Implemented, unverified** (code exists, the required
  evidence needs the target environment), **Blocked** (needs a person or system named in the row).
- Requirement vs engineering setting: rows marked *(setting)* are the specification's proposed defaults, used as-is
  unless a departure is listed in "Departures".

## Verified architecture findings (WP1)

| Source claim | Verified in code | Evidence |
|---|---|---|
| S3: long account-wide transactions during extraction and saving | **True.** Every function not on the direct list runs inside `atomic(workspaceId)`: one SQL transaction plus an exclusive `sp_getapplock` with a 120 s timeout. ingestDocument parses zip, PDF, DOCX and XLSX and inserts every chunk inside it. | server/app.ts execute(), server/runtime/store.ts atomic() |
| S3: file parsing on the live conversation process | **True.** Synchronous inflate (knowledge-files.ts unpackZip, xlsx-lite.ts), pdf-parse with no worker, all in the API process event loop. No queue, worker or child process exists. | server/functions/ingestDocument/entry.ts, server/shared/knowledge.ts indexKnowledge |
| S3: up to two minutes of queued edits or voice operations | **True.** The lock timeout is 120 000 ms. manageLiveVoice start/stop/ready, transcribeVoice and speakAgentReply also take the workspace lock while calling providers. | store.ts, app.ts |
| S3: browser waiting without true progress | **True.** AddKnowledgeDialog uploads one file at a time and waits for the whole response; no job record or polling. | src/components/knowledge/AddKnowledgeDialog.jsx |
| SCALE-01: single serving process | **True.** One WinSW service per environment (deploy/EngageService.xml), IIS ARR to 127.0.0.1:3001/3003. | public/web.config, deploy/ |
| SCALE-01: pool limit 20 | **True.** `pool:{max:20}`; each atomic() holds a connection while it waits for its lock. | store.ts |
| SCALE-01: shared provider key | **True.** One OPENAI_API_KEY (also ANTHROPIC, ELEVENLABS) per environment. | server/shared/ai.ts, runtime/*-key.ts |
| SCALE-01: direct browser-to-provider voice | **Partly.** Media is browser to OpenAI over WebRTC, but the server posts the SDP and holds a sideband WebSocket per call in process memory; tool calls run in that process. | server/runtime/live-voice.ts, live-brain-voice.ts |
| SCALE-09: per-visitor rate limits | **Partly.** Per-IP limits use the express-rate-limit memory store (per process). Per-workspace chat limits are counted in the database inside admission. | app.ts, chatWithAgent admission |
| SCALE-09: conversation requests take no account-wide lock | **Partly.** Chat retrieval and generation run outside the workspace lock, but admission takes `atomic(workspace.id)`; voice start/stop/ready take it. | chatWithAgent/entry.ts, app.ts |
| MIG-02: guidance injected in buildInstructions line 97 | **True.** Also injected in Live voice (live-voice.ts), the older engine (persona.ts profileGuidance via answer-prompt.ts and bd.ts SECTOR GUIDANCE), and published sector insights are added without adoption. | live-brain.ts:97, persona.ts:176-198 |
| QQ-04: manageInstantReplies list/refresh/confirm/edit/remove/restore | **True.** Decisions are an array on Workspace.instant_replies. No revision, no idempotency, no cache invalidation; only a numeric figure check. | manageInstantReplies/entry.ts |
| RUN: instant replies answer first | **False for the default engine.** With Live enabled (the default when an OpenAI key exists) typed and spoken turns never use instant match; every turn waits for a serial model call. Removed questions are not honoured at chat time. | chatWithAgent/entry.ts:150, live-chat.ts |
| FLOW-03: manageConversationWeb operations | **True.** get, simulate, save, approve, answerItem, resolveConflict, publish, withdraw, rollback. Revision checks on save, approve and publish only. Graph has no aliases or linked reply IDs. | manageConversationWeb/entry.ts |
| FLOW-04: active journeys | Conversations are pinned to the BDConfigVersion stamped at creation, so a publish never moves an active journey. | chatWithAgent admission, bd.ts activeConfig |
| Pre-existing defects found | (1) manageLearning `retire` writes a status outside the LearningInsight enum and returns 500 after saving guidance. (2) manageKnowledgeSource called with only `sourceId` falls back to a lock key shared by every tenant. (3) Client learning analysis sends raw visitor text, with no test-conversation filter or redaction. | |

## Requirement rows

Columns: **Existing** = what the code does today (verified). **Change** = what this work adds. **Verify** = how it is proved.

### Binding priorities and document rules
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| P0-speed | Preserve speed, accuracy, isolation, bookings, handovers, continuity | Working engine | No rewrite; changes are additive and flag-gated | Full regression suite; baseline vs changed timings |
| P0-sync | Visible saved/approved/published/completed only after durable result | Partly | Job, revision and item-outcome contracts | API + UI tests |
| P0-isolation | Uploads/analysis isolated; prove concurrency before claims | No | Worker process, short locks, load harness | Interference tests, load runs |
| P1-boards | Replace behaviour updates with two surfaces using existing stores | No | Sections 5 to 7 | Tests per section |
| DOC-use | Investigate first; small commits; flags; permissions; sign-off | | This checklist; commits per slice; flags in docs/spec-v3.1/OPERATIONS.md | Review |

### 1. Performance and capacity
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| PERF-01 | <1000 ms instant, <2000 ms verified, both channels, under load and background work; instant never waits for serial model/flow/analytics | Live path always waits for model | Answer-first instant path before Live; uploads/analysis off the serving process | Timing tests; load harness |
| PERF-02 | Text: submit to visible answer; voice: end of speech to audible answer; provider and server timings recorded separately; filler excluded | Partial: client_displayed_ms, speech_end_to_audio_ms | Response class and meaningful-answer timing in turn trace; harness measures client-side | Harness output; trace tests |
| PERF-03 | Onset deadline; short factual text fully delivered in class deadline; record full delivery, audio duration, stalls, next prompt | Partial | full_delivery_ms, next_prompt_ms recorded | Harness output |
| PERF-04 | p50/p95/p99/max, miss counts/rates per channel/class/scenario/load; zero misses in qualification | No tooling | scripts/load/qualify.mjs report | Report files |
| PERF-05 | No material regression vs baseline, warm and cold | | Baseline run before changes, same harness after | Comparison report |
| CAP-01 *(setting 3,000; stages 300, 1,000)* | Thousands of concurrent conversations on one agent | Untested | Harness supports stages; target-env run by Tom | Blocked on target environment |
| CAP-02 | Sessions vs in-flight turns; overlap and burst; text, voice, 50:50; multi-tenant | No | Harness profiles | Local engineering run; target run blocked |

### 2. Runtime conversation behaviour
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| RUN-01 | Quick Questions answer, Webs guide, Knowledge supplies facts; one shared state; no cross-visitor memory | Shared conversation_state; Live path has no instant answers | Instant answer layer reads the same state and graph | Runtime tests |
| RUN-01a | Server-side tenant/agent/conversation/version resolution; load only this visitor's state and validated indexes | Yes | Version-stamped reply index | Isolation tests |
| RUN-01b | Exact or conservative paraphrase match; flow matching concurrent; reuse similarQuestion; calibrate 0.8 against negation, numbers, entities | similarQuestion exists, legacy path only | Used for approved replies in Live text path, concurrently with route selection; calibration set | Calibration test |
| RUN-01c | Evidence fingerprint check; stale or conflicting never emitted | Fingerprint on answer cache only | Approved reply carries evidence fingerprint; stale falls through to verified path | Stale-evidence test |
| RUN-01d | Enter matching graph node by alias or linked reply; one coherent answer + next prompt; no duplicates | No aliases | `aliases` and `linked_reply_ids` on nodes; entry by linked reply | Node-entry tests |
| RUN-01e | Skip known facts; keep corrections, pending bookings, declined handovers, interrupted journeys; resume; no forced conversion | Legacy path suspends/resumes; Live path does not | Instant layer uses suspendRoute/resumeRoute and allowedFollowUps | Journey tests |
| RUN-02 | Same rules both channels; validate before speech; barge-in, cancellation, ordering; stale results cannot overwrite | Turn ledger for text; voice saves under conversation lock | Voice instant reply lookup through the same validated index; stale-turn guard on voice tool results | Parity tests; real voice blocked |
| RUN-03 | Reuse readState/recordFacts/selectRoute/advance/allowedFollowUps; one service, no second store | Shared module | Shared `quick-answer.ts` used by text and voice | Code review + tests |
| RUN-worked | Appointment duration example incl. known date skip and topic switch | | Scenario test | Test |

### 3. Upload isolation and persistence
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| UP-01 | Investigate locks, execution model, timeouts | See findings | Documented above | This file |
| UP-01a *(setting ack <2 s after bytes arrive)* | Durably store upload, create job, return job ID promptly | Synchronous | Stage files to storage, BackgroundJob row, 202 with job id | Timing test |
| UP-01b | Durable queue, separate worker processes, bounded concurrency/CPU/memory/DB/per-tenant | None | server/worker.ts process; lease-claimed jobs; per-tenant and global limits | Worker tests |
| UP-01c | Small bounded transactions; no account-wide lock through parsing/external calls | Workspace lock held throughout | Chunk batches in short per-source locks; request wrapper no longer wraps long handlers | Lock tests |
| UP-01d | Stage versions until validation/approval; atomic activation; invalidate fingerprints and caches | Source status processing→ready | Source invisible until job commits; single activation update; revision bump | Partial-upload test |
| UP-01e | Retryable, idempotent steps; checkpoints, leases, bounded retries, failed path; restart recovery; disconnect safe | None | Per-file checkpoints, lease expiry reclaim, attempt cap | Crash/restart test |
| UP-02 | Persist queued/processing/partially_failed/completed/failed/cancelled, per-file stages, counts, timestamps, sanitised errors; processed vs approved vs live; never 100% early | No | Job schema and UI | API + UI tests |
| UP-03 | Poll/restore after reload, reconnect, second tab; safe retry/cancel with confirmed result; timeout = unknown, reconcile | No | manageJobs get/list/retry/cancel; UI restores active jobs; request-id reconciliation | UI test |
| UP-04 | Edits/approvals/replies/bookings/voice usable during uploads; revisions and conflicts; settings avoid long locks; pending until commit | Blocked by workspace lock | Upload no longer holds workspace lock; revisions on replies | Interference test |

### 4. Front-end and backend consistency
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| SYNC-01 | Every change UI→API→validation→persistence→cache→runtime | | Each slice built end to end | E2E per slice |
| SYNC-T1 | Upload/Generate: durable job, progress, retry/cancel; survives reload | No | Jobs | UI test |
| SYNC-T2 | Edit/supply missing facts: authorisation, validation, expected revision, committed revision; drafts await approval | Partly | Knowledge draft with provenance | Test |
| SYNC-T3 | Review/Add selected replies: per-item approval, evidence check, idempotency, live-store update; only successes leave selection | No | acceptQuickReplies item outcomes | Test |
| SYNC-T4 | Approve selected flows: revision-aware draft; draft status and editor link; never "live" | No | applyFlowProposals into draft | Test |
| SYNC-T5 | Publish/withdraw/rollback: live only after activation; propagation shown | Publish exists | Activation acknowledgement + version in response | Test |
| SYNC-T6 | Dismiss/disable/restore: durable, audited, runtime invalidation | Partly | Audit events; reply index version bump | Test |
| SYNC-02 | Typed schemas (existing mechanism), canonical IDs, revision/status, structured errors, job IDs, item outcomes, request IDs, idempotency keys | Hand-checked bodies; turnId/action ledger only | Shared validation helpers; IdempotencyRecord; `requestId` | Contract tests |
| SYNC-03 | Pending until confirmed; reconcile on reject; outcome query on network loss; keep unsaved input; stale revision conflicts | Partly | UI pending states; 409 paths | UI tests |
| SYNC-04 | Cache invalidation per tenant/agent/version; other tabs converge; runtime uses active revision; no false Live | Live core pack 2 min TTL | content version keys; tab refresh on focus/interval | Tests |
| SYNC-05 | Loading/empty/pending/partial/failure/conflict/reconnect/terminal states; retired button + blocked backend; permissions server-side | | Covered per UI | UI tests |

### 5. Shared analysis and retirement
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| MIG-01 | Remove tenant-facing Suggested Behaviour Updates (generation, adoption, editing, injection); keep knowledge features and mandatory safety; no third board | Present | UI removed behind flag; endpoints blocked; injection gated | Tests |
| MIG-02 | Inventory callers; archive LearningInsight, AgentGuidance and audit; no deletion | | Inventory above; GuidanceArchive copies | Migration test |
| MIG-03 | Classify: journey→flow draft, factual→knowledge draft, safety→enforced; sign-off before disabling injection; block obsolete endpoints; prove no hidden injection; reversible + flag rollback | | Staged flag `guidance_retirement`: off / archived / retired (needs recorded sign-off); rollback script | Tests + rollback test |
| ANA-01 *(setting cap 1,000)* | Eligible real transcripts; exclude test/spam/duplicates; redact; untrusted text; checkpoints; lookback | Raw, unfiltered | conversation-analysis.ts | Tests |
| ANA-02 | Cluster; distinct counts, unanswered, next intents, abandonment; compare with replies and flows; rank; show sample size and date range; no predicted conversion | Topic counts only | Clustering with similarQuestion | Tests |
| ANA-03 | Durable background job; manual Generate with progress/retry/last run; dedupe; keep dismissed unless materially new evidence | Synchronous LLM call under lock | Analysis job type | Tests |
| DATA-01 | Proposal record fields; server-side access; auditable | No | ConversationProposal schema | Schema test |

### 6. Suggested quick replies
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| QQ-01 | Amber Suggested quick replies button; right drawer; close restores width; keep search, filter, selection, amber rows, ellipsis, bulk actions, quick actions | Toolbar has no button | Drawer in InstantRepliesPanel | UI test + screenshot |
| QQ-01a | Search question/aliases/answer/category; filter needs answer/ready/accepted/dismissed/frequency/date; sort; server pagination; accurate counts; selection scope defined | | listProposals with paging | API + UI tests |
| QQ-01b | Show question, variants, distinct count, date range, redacted excerpts, proposed answer if supported, sources, status, edit; label missing facts; never invent | | Drawer card | UI test |
| QQ-01c | Review/edit/dismiss/add selected; validate evidence, duplicates/disabled, permissions, revision per item; recheck wording beyond numbers | Numbers only | Claim check: every figure and every content word sequence must be supported | Tests |
| QQ-02 | Supply unknown answer → knowledge draft with provenance → existing approval → revalidate; Add disabled until resolved; no bypass | No | supplyAnswer action | Test |
| QQ-03 | Explicit approval activates; per-item results; failures stay selected; audit; undo/disable; link to existing live reply record | No | acceptQuickReplies | Test |
| QQ-04 | Extend manageInstantReplies; reuse fingerprints and invalidation; validate all claims | | New actions in same handler | Tests |
| QQ-proof | Browser: generate, missing fact, approve knowledge, accept, refresh, ask by text and voice; plus rejection, duplicate, stale, network loss, partial failure | | E2E script | Text run here; voice blocked |

### 7. Suggested flows
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| FLOW-01 | Amber Suggested flows button and matching drawer; search/filter/selection/bulk | No | Drawer in ConversationWebPanel | UI test |
| FLOW-02 | Proposal = title, aliases, entry node, ordered steps, branches/conditions, capture fields, outcomes, evidence, linked QQ IDs, transition counts, graph preview, missing facts, ambiguity; visitor claims never policy | No | graph_patch built from observed intent sequences | Tests |
| FLOW-02a | Open in existing editor; edit; evidence; simulate before acceptance | Editor + simulate exist | "Open in editor" loads patch into draft view; simulate with patch | Test |
| FLOW-02b | Approve selected into draft only; validate structure, permissions, base revision, conflicts; revision-aware patches | | applyFlowProposals with expectedRevision | Test |
| FLOW-02c | Keep approval, role separation, publication, withdrawal, rollback; draft vs live distinct | Exists | Unchanged; drawer never publishes | Test |
| FLOW-02d | Validate referenced replies, knowledge, capture fields, outcomes; show unresolved before publish; coherent revision to all processes | Partly | publicationBlockers extended for linked replies | Test |
| FLOW-03 | Reuse manageConversationWeb and import machinery; no parallel editor/runtime | | New actions in the same handler | Review |
| FLOW-04 | Revision policy for in-progress journeys; never point to deleted node | Version pinned per conversation | Documented; node-existence guard on read | Test |
| FLOW-05 | Distinguish committed, activated, propagation failure; rolling deploy safe; no unapproved facts during uploads | | Publish response carries activation; staged uploads invisible | Test |
| FLOW-proof | UI create/amend/simulate/accept/publish/rollback; durable revisions; linked entry, skip, interruption, resume in text and voice; drafts never live | | E2E | Text here; voice blocked |

### 8. Serving architecture
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| SCALE-01 | Verify topology; keep direct audio | Verified above | Unchanged audio path | Findings table |
| SCALE-02 | ≥2 restartable serving processes, separate workers, readiness, draining, connection-aware routing; shared durable state; affinity only for transport | One process | Launcher for N serving processes + worker; draining readiness; voice requests forwarded to the owning process | Multi-process test |
| SCALE-03 | Namespacing by tenant/agent/visitor/revision; serialise per conversation; dedupe; idempotent side effects | Per-conversation lock, turn ledger, action ledger | Unchanged; added to cache keys | Isolation test |
| SCALE-04 | Size pools from demand; count every process; track pool wait, transaction, lock wait, query latency | Fixed 20; no metrics | SQL_POOL_MAX setting; pool/lock timing metrics endpoint | Metrics test; sizing by Tom |
| SCALE-05 | Version-keyed caches, stampede protection, prewarm, slow work off live path, bounded queues, per-tenant budgets | Partly | Single-flight loaders; queue limits | Tests |
| SCALE-06 | Verify provider quotas; record evidence; forecast headroom | Unknown | Quota check script and forecast sheet | Blocked: account owner |
| SCALE-07 | Deadline budgets, timeouts, cancellation; late results cannot mutate cancelled turns; clear admission rejects; safe fallback | Partly | Deadline-aware lookup timeouts; overload rejection counted | Tests |
| SCALE-08 | Restart/drain recovery without losing committed state or duplicating actions | | Draining; job leases; turn ledger | Restart test |
| SCALE-09 | Keep per-visitor limits and tenant separation; deployment-wide limits; no account-wide lock on conversation/voice | Memory store; voice takes workspace lock | Shared rate-limit store; voice start/stop off the workspace lock | Cross-process limit test |

### 9. Acceptance tests and release evidence
| ID | Requirement | Existing | Change | Verify |
|---|---|---|---|---|
| TEST-01 | Baseline on identical conditions; run existing tests; update retired assertions; add migration, contract, consistency, isolation tests | 721 tests | New tests per slice | Suite |
| TEST-F1 | Exact/paraphrase match; negation and different intents do not match; stale/unsupported never reach text or speech | | Calibration + stale tests | Tests |
| TEST-F2 | Linked entry no restart; corrections, known facts, interrupt/resume, barge-in, booking, declined handover, fallback both channels | Text tests exist | New text tests; voice by tool simulation only | Real voice blocked |
| TEST-F3 | Both proposal types use redacted real evidence; reruns dedupe; drawers' search/filter/sort/paging/selection; redaction in API; missing facts block; partial failures, conflicts, permissions, dismiss, undo | | Tests | Tests |
| TEST-F4 | Reload agreement; commit-before-ack disconnect; double click; concurrent tabs; background completion while closed | | Tests | Tests |
| TEST-F5 | Retired endpoints reject; archives and safety intact; migration and rollback coherent; no cross-tenant/visitor data | | Tests | Tests |
| CAP-M1 | 300/1,000/3,000; text, voice, mixed | | Harness | Blocked: target env |
| CAP-M2 | Warm, cold, session setup separate, bursts | | Harness options | Blocked: target env |
| CAP-M3 | Large ZIP, concurrent analysis, same-tenant edits, other tenants | | Harness interference mode | Local run; target blocked |
| CAP-M4 *(setting 60 min soak)* | Soak; worker restart; drain; stale cache; DB contention; provider delay; quota refusal | | Harness fault hooks | Blocked: target env |
| TEST-02 *(setting 10,000 turns)* | Turn counts, real voice, zero misses/breaches/leaks/lost actions; zero rejects at normal peak | | Harness counts | Blocked: target env and real voice |
| TEST-03 | Client timings, full delivery, percentiles, throughput, sessions, in-flight, errors, rejects, provider usage, pool/lock wait, queue age, resources; correlation IDs; no extra personal data; quality alongside speed | Partial | Harness report + /api/metrics | Report |

### 10. Sequence, responsibilities and gates
| ID | Requirement | Change | Verify |
|---|---|---|---|
| WP1–WP5 | Ordered work packages | Followed in commit order | Commit log |
| ROLES | Claude Code / Tom / account owner / product owner | Handoff in docs/spec-v3.1/OPERATIONS.md | Handoff |
| G1 | Reviewable changes; regressions pass; visible success durable | | Suite |
| G2 | Jobs cannot block conversations or saves; recovery, retries, approval versioning, archived guidance, rollback tested | | Tests |
| G3 | Target-environment capacity and deadlines pass | | Blocked |
| G4 | Per-tenant flags, dashboards, alerts, compatibility, rollback, sign-off | Flags + metrics + rollback doc | Sign-off is the product owner's |
| REPORT | Completion report contents | docs/spec-v3.1/COMPLETION-REPORT.md | |

### Appendices
| ID | Item | Change |
|---|---|---|
| FIG-A1 | One continuous conversation: Quick Questions → Web step → outcome, over shared state | Section 2 rows |
| FIG-A2 | Real conversations → two boards → business approval; knowledge is the source of truth; no separate behaviour updates | Sections 5–7 rows |
| FIG-B | Instant replies drawer mock-up: amber button, drawer, proposed answer card with pencil, source count expander, Cancel and Add selected (n); example facts never seeded | QQ rows; no example data seeded |
| FIG-B-boundary | Drawer proposes; review activates; flow approval = draft; publication separate | QQ-03, FLOW-02b/c |
| C-01..C-13 | Appendix C source groups S1 §01–§06, S2, images, S3 ×3, S4 ×2 | Mapped to the rows above (see omission audit) |
| C-interp | Interpretations: deadlines replace p95 gate; voice measured to audible onset; settings are proposals | Departures section |

## Status by work package

Updated as each work package is committed. Rows not listed here are **Planned**.

### WP2: shared coordination, multi-process serving, background uploads (2026.12.07v0.3)

| ID | Status | Evidence |
|---|---|---|
| SCALE-01 | Implemented and verified | Findings table above; audio path unchanged |
| SCALE-02 | Implemented and verified locally; target-environment run unverified | `scripts/serve-cluster.mjs`; tests/server/spec31-serving.test.ts; evidence/wp2-cluster-smoke.json (2 web + 1 worker: worker processed an upload, draining process reported 503 while the balancer kept serving, clean restart) |
| SCALE-03 | Implemented and verified | Per-conversation admission key replaces the workspace key; existing isolation tests pass |
| SCALE-04 | Implemented and verified; pool sizing for the target is an action for Tom | `SQL_POOL_MAX`; `/api/metrics` lock wait and hold per lock family (internal requests only) |
| SCALE-07 | Partly implemented (admission rejects are clear and counted); deadline work lands in WP4 | spec31-coordination admission test |
| SCALE-08 | Implemented and verified | Draining readiness; job lease expiry reclaim; spec31-jobs crash recovery test |
| SCALE-09 | Implemented and verified | Shared RateCounter limits across processes (spec31-coordination, spec31-serving); per-visitor chat limit; voice start/stop off the workspace lock |
| UP-01a | Implemented and verified | 202 with job id after staging; spec31-jobs enqueue test |
| UP-01b | Implemented and verified | server/worker.ts; per-tenant and global limits; no double claim (spec31-jobs) |
| UP-01c | Implemented and verified | lock-policy.ts; upload interference test |
| UP-01d | Implemented and verified | Sources stay invisible until one activation step (spec31-jobs) |
| UP-01e | Implemented and verified | Per-file checkpoints, lease reclaim, attempt cap (spec31-jobs) |
| UP-02 | Implemented and verified | publicJob never reports 100% before the end; per-file stages; UI test spec31-ui.mjs |
| UP-03 | Implemented and verified | manageJobs get/list/cancel/retry; request-id reconciliation after a dropped connection (spec31-ui.mjs) |
| UP-04 | Implemented and verified | Upload holds no workspace lock (spec31-coordination interference test) |
| CAP-01 | Not met yet locally (instant answers above 1 s); 3,000-user target run blocked on target environment | evidence/wp2-300-o.json, wp2-300-b.json, wp2-cluster-300-o.json against baseline-300-*.json |

WP2 load comparison (simulated provider, 300 users, 3 turns, 2 tenants; milliseconds):

| Run | Class | p50 | p95 | p99 | Max | Deadline misses | Errors / rejects |
|---|---|---|---|---|---|---|---|
| Overlapping, baseline | Verified | 1413 | 1828 | 1922 | 1990 | 0 | 0 / 0 |
| Overlapping, WP2 | Verified | 1175 | 1379 | 1485 | 1523 | 0 | 0 / 0 |
| Overlapping, baseline | Instant | 1388 | | 1856 | | 452 of 461 | 0 / 0 |
| Overlapping, WP2 | Instant | 1173 | | 1471 | | 417 of 444 | 0 / 0 |
| Burst, baseline | Verified | 4256 | | 6624 | | 445 of 445 | 0 / 0 |
| Burst, WP2 | Verified | 1903 | 2150 | 2229 | | 129 of 429 | 0 / 0 |
| Burst, WP2 | Instant | 1869 | | 2234 | | 471 of 471 | 0 / 0 |

Instant answers still miss the 1 s deadline because every turn goes through the full generation path. The
answer-first path (WP4) is what closes that gap.

### WP3: retire behaviour updates, shared analysis, Suggested quick replies and Suggested flows (2026.12.07v0.4)

| ID | Status | Evidence |
|---|---|---|
| MIG-01 | Implemented and verified | Panel and button hidden when readiness reports `behaviour-updates-retired-v1`; generate, adopt, edit, adopt_sector, restore and sector publish return 410 (spec31-retirement, workspace-navigation.mjs) |
| MIG-02 | Implemented and verified | Caller inventory as a test: only five server files may read the three tables; GuidanceArchive holds every original record; nothing deleted; repeat-safe (spec31-retirement) |
| MIG-03 | Implemented and verified; production sign-off is an action for Tom | Classifier (safety, factual, journey, style, obsolete); facts to knowledge drafts, journeys to flow proposals, safety kept; `retired` needs every record archived and a recorded sign-off; rollback by panel, CLI or `ENGAGE_GUIDANCE_RETIREMENT` (spec31-retirement) |
| ANA-01 | Implemented and verified | Eligibility, exclusions counted (test, erased, empty, spam, duplicate, over cap), redaction, 90-day lookback, 1,000 cap (spec31-proposals) |
| ANA-02 | Implemented and verified | Clusters with distinct counts, unanswered, next questions, abandonment; existing replies, warm list and flow phrases not proposed again; sample size and date range shown |
| ANA-03 | Implemented and verified | `conversation_analysis` background job, checkpoint per 100 conversations, one active run per customer, progress and last run in both drawers; dismissed stays dismissed unless at least 1.5 times and 5 more conversations |
| QQ-01, QQ-01a, QQ-01b | Implemented and verified | Amber button and right drawer; server-side search, status filter, sort, paging and counts (spec31-proposals, spec31-ui.mjs) |
| QQ-01c | Implemented and verified (see departure 7) | Per-item revision, duplicate, disabled-question, needs-answer and evidence checks |
| QQ-02 | Implemented and verified | Supply answer creates a knowledge draft with provenance; never auto-approved; ready only after approval |
| QQ-03 | Implemented and verified | Per-item results; failures stay selected; idempotency key returns the first result; audit trail on each proposal |
| QQ-04 | Implemented and verified | New actions in manageInstantReplies; accepted replies keep aliases, evidence and fingerprint; `instant_reply_version` bumps on change |
| QQ-proof | Text path covered by tests here; browser and voice run unverified | Voice needs the live provider (blocked here) |
| FLOW-01, FLOW-02, FLOW-02a | Implemented and verified | Amber button and drawer; preview, simulate and Open in editor write nothing (spec31-proposals, spec31-ui.mjs) |
| FLOW-02b, FLOW-02c | Implemented and verified | Approve into draft only, at the revision seen, clears approval; publishing unchanged and separate |
| FLOW-02d, FLOW-04, FLOW-05 | See WP4 below | |

### WP4 and WP5: answer-first runtime, flow entry, load evidence and handoff (2026.12.07v0.5)

| ID | Status | Evidence |
|---|---|---|
| RUN-01 | Implemented and verified | server/shared/answer-first.ts reads the same conversation state and published graph as the full path (spec31-answer-first) |
| RUN-01a | Implemented and verified | Workspace resolved server-side from the key; replies come from that workspace record only; approved-knowledge cache keyed per workspace and knowledge revision |
| RUN-01b | Implemented and verified | Exact match on question or alias, else the strict similarQuestion matcher (negation, numbers, fact words must agree); a removed question never matches (spec31-answer-first test 1). The existing calibration tests for similarQuestion still pass |
| RUN-01c | Implemented and verified | Figures and claim words re-checked against approved knowledge on every use; withdrawn evidence falls through to the full path (test 5). Live voice is given only replies that pass the same check (test 9). See departure 7 for the limit of the check |
| RUN-01d | Implemented and verified | Entry by linked reply id or by the entry step's aliases; the next turn continues from that step (test 6) |
| RUN-01e | Implemented and verified | A journey in progress is suspended onto the stack when a linked reply enters another route (test 8); an unlinked side question leaves the journey where it was (test 10). Active forms and booking steps are never interrupted (test 2) |
| RUN-02 | Text and application voice: implemented and verified. ChatGPT Live voice: implemented, unverified | Same handler and early-release hook for application voice (test 4). Live voice speaks through the provider, so see departure 10 |
| RUN-03 | Implemented and verified | One module (answer-first.ts) shared by text, application voice and Live voice; no second store |
| RUN-worked | Implemented and verified (text) | Test 10: side question answered instantly mid-journey, journey kept. Known-fact skipping is the existing selector, covered by conversation-web and flexible-web tests |
| PERF-01 | Text: met locally for instant at 300 users (0 misses), not met under burst or at 1,000 users. Voice: unverified | Table below. Target-environment run is action T5, real voice T6 |
| PERF-02, PERF-03 | Implemented; text verified, voice unverified | `responseClass` in every chat response; `answer_ready_ms` in the instant turn trace; Live voice records `speech_end_to_audio_ms` and `response_class`; scripts/load/voice-probe.mjs summarises them |
| PERF-04 | Implemented and verified | qualify.mjs reports p50, p95, p99, max and misses per channel and class; voice-probe.mjs for voice |
| PERF-05 | Verified locally | WP4 is faster than the baseline in every row below |
| CAP-01, CAP-02 | Local stages 300 and 1,000 run; 3,000 and the target environment unverified | evidence/wp4-300-o.json, wp4-300-b.json, wp4-1000-o.json |
| FLOW-02d | Implemented and verified | Publication is blocked while a step links to a quick reply that is not confirmed or edited; flows approved into the draft link only to live replies (test 7) |
| FLOW-04 | Implemented and verified | guardPosition: a stored step that no longer exists restarts the route at its entry, or leaves the route (test 7) |
| FLOW-05 | Implemented and verified | Publish response unchanged (activation in the same transaction); staged uploads invisible until activation (WP2) |
| SCALE-05 | Partly | Approved-knowledge cache per workspace with revision key and 30 s expiry; bounded job queues (WP2). No prewarm beyond the existing core pack |
| SCALE-06 | Unverified; script supplied | scripts/load/quota-check.mjs; action A1 |
| SCALE-07 | Implemented and verified | Instant turns commit under the conversation lock and are discarded (409) if a newer message superseded them; admission rejects counted (WP2) |

WP4 load runs (simulated provider, ENGAGE_PROVIDER_STUB=on, one SQLite process, 3 turns per visitor; milliseconds to the
first meaningful answer, measured by the client):

| Run | Class | Turns | p50 | p95 | p99 | Max | Deadline misses | Errors / rejects |
|---|---|---|---|---|---|---|---|---|
| 300 overlapping | Instant | 450 | 5 | 17 | 27 | 83 | 0 | 0 / 0 |
| 300 overlapping | Verified | 450 | 1178 | 1399 | 1480 | 1496 | 0 | 0 / 0 |
| 300 burst | Instant | 448 | 492 | 946 | 975 | 981 | 0 | 0 / 0 |
| 300 burst | Verified | 452 | 1793 | 2171 | 2309 | 2326 | 88 | 0 / 0 |
| 1,000 overlapping, 2 tenants | Instant | 1537 | 46 | 283 | 1073 | 1740 | 20 | 0 / 0 |
| 1,000 overlapping, 2 tenants | Verified | 1463 | 1334 | 2126 | 2816 | 3145 | 89 | 0 / 0 |

Against the baseline (300 overlapping: instant p50 1388 ms with 452 of 461 misses) instant answers are now about 280
times faster at the median and every one is inside 1 s at 300 users. The remaining misses are all in runs where
every visitor submits at once, or at 1,000 users, on a single SQLite process with a simulated model delay. Those runs
do not meet the zero-miss qualification rule. Whether the real deployment meets it (SQL Server, two or more web
processes, real provider) can only be shown by the target-environment run (action T5). It is not claimed here.

## Omission audit (final, 2026.12.07v0.5)

Every row in this file, with its final status. **Verified** = implemented and proved by a test or run in this
environment. **Unverified** = implemented, but the proof needs the target environment, real voice or a person.

| Group | Verified | Unverified or blocked (and who) |
|---|---|---|
| Binding priorities | P0-speed (suite plus load), P0-sync, P0-isolation (local), P1-boards, DOC-use | P0-isolation at scale (T5) |
| 1. Performance | PERF-02 to PERF-05 for text | PERF-01 zero misses under burst and at 1,000+ (T5); all voice timing (T6); CAP-01 and CAP-02 at 3,000 (T5) |
| 2. Runtime | RUN-01, 01a to 01e, RUN-03, RUN-worked, RUN-02 for text and application voice | RUN-02 for ChatGPT Live voice (T6, departure 10) |
| 3. Uploads | UP-01, 01a to 01e, UP-02 to UP-04 | None |
| 4. Consistency | SYNC-01, T1 to T6, SYNC-02, SYNC-03, SYNC-05 | SYNC-04 other-tab convergence is by refresh and polling while a job runs, not push (departure 12) |
| 5. Analysis and retirement | MIG-01, MIG-02, ANA-01 to ANA-03, DATA-01 | MIG-03 move to Retired needs sign-off (A2) |
| 6. Quick replies | QQ-01, 01a to 01c, QQ-02 to QQ-04 | QQ-proof browser run with voice (T6) |
| 7. Flows | FLOW-01, 02, 02a to 02d, FLOW-03 to FLOW-05 | FLOW-proof voice (T6) |
| 8. Serving | SCALE-01 to 03, 07 to 09; SCALE-04 metrics | SCALE-04 sizing (T4); SCALE-05 partly (prewarm); SCALE-06 quotas (A1); SCALE-02 on the target (T3) |
| 9. Acceptance | TEST-01, TEST-F1, TEST-F3, TEST-F5; TEST-F2 and TEST-F4 for text; CAP-M3 locally; TEST-03 harness | CAP-M1, M2, M4 and TEST-02 (T5, T6); TEST-F2 voice (T6) |
| 10. Gates | G1, G2 | G3 (T5); G4 release sign-off (A3) |
| Appendices | FIG-A1, FIG-A2, FIG-B (no example facts seeded), FIG-B-boundary, C-01 to C-13 mapped to rows above, C-interp | None |
| Report | docs/spec-v3.1/COMPLETION-REPORT.md and OPERATIONS.md | |

## Departures

1. **Rate limits moved to a shared store.** The per-IP limits (API 300 a minute, sign-in 40 per 15 minutes, each
   login function 30 per 15 minutes) keep their values but are now counted in the database so several processes share
   one allowance. If the database is unreachable each process falls back to counting in memory; limits never switch off.
2. **Per-minute message limit is a setting, not a schema column.** `minute_message_limit` is stored on the workspace
   record without a new column, because adding a schema property would alter an existing business table, which the
   migration review forbids. Defaults are unchanged (20 a minute, 500 a day); the account owner can raise the
   ceilings with `ENGAGE_MAX_MINUTE_MESSAGES` and `ENGAGE_MAX_DAILY_MESSAGES`.
3. **New per-visitor limit.** 12 messages a minute per visitor (`ENGAGE_VISITOR_MINUTE_LIMIT`), so one visitor cannot
   use a whole workspace's allowance.
4. **SQLite is single-process.** The local SQLite engine only locks within one process. Multi-process serving needs
   SQL Server. Job claims use compare-and-set and stay safe either way.
5. **STORAGE_PATH must be shared** when workers run on a different machine from the web processes, because uploads
   are staged there before the worker reads them.
6. **Retirement defaults to Archived, not Retired.** On upgrade customers stop seeing and creating behaviour updates
   at once, but guidance they already adopted keeps applying, so visitors see no change. Moving to Retired (only
   safety rules still applied) needs every record archived and a named sign-off, as the specification requires.
7. **The evidence check covers figures and claim words, not every phrase.** A proposed or edited answer is refused if
   it states a figure, or a claim such as free, guaranteed, same day or full refund, that approved knowledge does not
   contain. A full sentence-level entailment check would need a model call on the approval path; that is not done.
8. **Proposed answers are extracts only.** When approved knowledge has a sentence that answers the question it is
   copied word for word. Otherwise the suggestion is marked Needs an answer. No wording is generated.
9. **The classifier for old guidance is rule-based.** Classification uses fixed patterns, so it is repeatable and can
   be reviewed before sign-off; Detent staff see the counts per class in the retirement panel.
10. **ChatGPT Live voice is answered first by Live itself, not by Engage.** In a Live call the browser's audio goes
    straight to the provider and Live speaks its own reply, so Engage cannot put the instant reply in front of it.
    Instead Live is given only the accepted replies that pass the evidence check at call start, it answers them
    without a lookup, and each spoken turn records its class and speech-end-to-audio time. Spoken onset is therefore
    bounded by the provider's response time and is unverified until measured on real calls (action T6). The
    application-voice path (transcribe, answer, speak) uses the Engage instant path directly.
11. **Build 2026.12.07v0.4 has a colon after the version in its commit subject**, against docs/COMMIT_VERSIONS.md.
    Rewriting a pushed commit needs a force-push, which is not done from this session. Later commits follow the rule.
    Tom can reword it when merging (action T7).
12. **Other tabs converge by refresh, not push.** The drawers poll while an analysis job runs and reload on open;
    there is no server push to other open tabs. Runtime always reads the current reply list and published version, so
    visitors never see a stale reply.
