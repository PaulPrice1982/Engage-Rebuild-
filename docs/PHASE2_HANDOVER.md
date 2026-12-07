# Phase 2 handover

Definition-of-done record for the Phase 2 addendum (01/12/2026), P2-01 to P2-08, on branch `claude/elegant-brown-cys2p4` of Engage-Rebuild-. Phase 2 does not authorise a claim of parity; release needs joint product and engineering approval on the evidence below.

## Commits

| Version | Item | Note |
|---|---|---|
| 2026.12.01v0.15 | CH14 | Phase 1 gate 0 baseline: migration 003 and rollback (needs Tom's review before Dev install) |
| 2026.12.01v0.16 | P2-01 | Native voice for turn-taking only; claims stay word for word ([capability matrix](VOICE_ADAPTER_CAPABILITIES.md)) |
| 2026.12.01v0.17 | P2-02 | Parallel qualification, voice onset timing, partial-speech prefetch ([critical path](CRITICAL_PATH.md)) |
| 2026.12.01v0.18 | P2-03 | Semantic turn-taking ([turn-taking](TURN_TAKING.md)) |
| 2026.12.01v0.19 | P2-04 | Heard-state, atomic commit check, outcome notices ([heard-state](HEARD_STATE.md)) |
| 2026.12.01v0.20 | P2-05 | Typed price facts and deterministic price check ([commercial facts](COMMERCIAL_FACTS.md)) |
| 2026.12.01v0.21 | P2-06 | Multi-intent turns, answer-only visitors, optional Conversation Web steps ([flexible conversation](FLEXIBLE_CONVERSATION.md)) |
| 2026.12.01v0.22 | P2-07 | Channel-switch acceptance, uncertain bookings on reconnect, named device gaps ([device matrix](DEVICE_MATRIX.md)) |
| 2026.12.01v0.23 | P2-08 | Matched evaluation harness, journeys, gates and report ([benchmark protocol](BENCHMARK_PROTOCOL.md)) |

## Test results at handover

Each commit message records its run on Node 24.23.0 and pnpm 11.25.0 with SQL Server 2022 in a fresh container: pnpm test, pnpm test:workflows, lint, typecheck, build, migration applied twice and pnpm test:sql. No live provider, device or listener evidence exists yet.

## Benchmark recordings and scorecard

Not yet produced. [docs/BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) is generated from `evaluation/` and currently reads "Insufficient evidence" because no transcripts, ratings, Phase 1 result or latency profiles have been recorded.

## Residual gap register

| Area | Gap | Needed to close |
|---|---|---|
| CH14 | Pinned schema review, installer and migration 003 changed | Tom's review, then install on Dev |
| P2-01 | Provider events, voice match between native and exact renderers, gap between them | Dev sessions with listening review |
| P2-02 | No measured latency against p95 2.5 s and median 1 s targets | 100 or more turns per device profile on Dev |
| P2-03 | semantic_vad and server_vad settings and mid-call updates unverified; 350 ms confirmation window untuned; 250 ms p95 stop unmeasured | Device recordings |
| P2-04 | Receipt timing on mobile networks; how often a slow receipt causes a re-read | Dev sessions on mobile |
| P2-05 | Prices in tables or without a product name fall back to approved wording more often; no stock or availability tool | Customer knowledge guidance; product decision on availability tools |
| P2-06 | Conversation Web memory updates not editable in the console; real spoken multi-intent turns untested | Console work; Dev sessions |
| P2-07 | Every cell of the device matrix untested | Recorded device runs |
| P2-08 | No ratings, transcripts or recordings; reviewers not appointed | Run the protocol |
| Phase 1 | AT27 logic tested, listening review on devices outstanding; AT50 partial (v0.7: card numbers removed, no payment action; Live wording not checked before delivery) (AT47 and AT49 closed in 2026.12.01v0.24); 16 scenarios partial; 4 need devices | See [acceptance status](ACCEPTANCE_STATUS.md) |

## Rollback

1. **Per feature, no deploy.** Native voice and semantic turn-taking are off unless `native_voice_v1` is in `ENGAGE_CAPABILITIES` and on the workspace; remove either to fall back to the Phase 1 adapter. The Conversation Web follows `conversation_web_v1` the same way. Other Phase 2 behaviour has no switch and rolls back with the release.
2. **Application release.** Reinstall the previous package with the Dev installer; it keeps the previous code in its backup folder. Stored records stay compatible: a conversation state the older release cannot read is preserved, not replaced (CH14), and new fields on records are ignored by older code.
3. **Database.** Leave TranscriptImport in place; older releases ignore it. `database/rollback/003-transcript-import.sql` removes it by hand only while it is empty.

## Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| Product |  |  |  |
| Engineering |  |  |  |

## Changed-file register since CH14 baseline (2026.12.01v0.15)

- `.env.example`
- `.gitignore`
- `docs/BENCHMARK_REPORT.md`
- `docs/COMMERCIAL_FACTS.md`
- `docs/CRITICAL_PATH.md`
- `docs/DEVICE_MATRIX.md`
- `docs/FLEXIBLE_CONVERSATION.md`
- `docs/HEARD_STATE.md`
- `docs/TURN_TAKING.md`
- `docs/VOICE_ADAPTER_CAPABILITIES.md`
- `evaluation/journeys.json`
- `scripts/benchmark.mjs`
- `scripts/build-journeys.mjs`
- `server/content/engage-help.json`
- `server/functions/chatWithAgent/entry.ts`
- `server/functions/converseWithAgent/entry.ts`
- `server/functions/getWidgetConfig/entry.ts`
- `server/functions/manageLiveVoice/entry.ts`
- `server/functions/resumeConversation/entry.ts`
- `server/runtime/bridal-realtime.ts`
- `server/runtime/live-voice.ts`
- `server/shared/action-attempts.ts`
- `server/shared/benchmark.ts`
- `server/shared/capabilities.ts`
- `server/shared/commercial-facts.ts`
- `server/shared/conversation-state.ts`
- `server/shared/conversation-web.ts`
- `server/shared/eleven-voice-output.ts`
- `server/shared/evidence-prefetch.ts`
- `server/shared/live-voice.ts`
- `server/shared/model-comparison.ts`
- `server/shared/native-voice.ts`
- `server/shared/progress.ts`
- `server/shared/speech-engine.ts`
- `server/shared/turn-intents.ts`
- `server/shared/turn-taking.ts`
- `server/shared/turn-trace.ts`
- `server/shared/voice-delivery.ts`
- `server/shared/voice-form.ts`
- `server/shared/voice-timing.ts`
- `server/shared/voice.ts`
- `src/components/bd/ConversationWebPanel.jsx`
- `src/lib/deviceSupport.js`
- `src/lib/liveVoice.js`
- `src/lib/turnTaking.js`
- `src/lib/voiceClipPlayer.js`
- `tests/server/benchmark.test.ts`
- `tests/server/callback-preference-first.test.ts`
- `tests/server/commercial-facts.test.ts`
- `tests/server/critical-path.test.ts`
- `tests/server/device-resilience.test.ts`
- `tests/server/flexible-web.test.ts`
- `tests/server/heard-state.test.ts`
- `tests/server/live-voice-client.test.ts`
- `tests/server/native-voice.test.ts`
- `tests/server/turn-taking.test.ts`
- `tests/server/voice-form-workflow.test.ts`
- `tests/server/voice-streaming.test.ts`
- `docs/BENCHMARK_PROTOCOL.md`
- `docs/PHASE2_HANDOVER.md`
