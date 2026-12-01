# Matched experience evaluation protocol (P2-08)

## Systems and conditions

Compare Engage at the release commit, the Phase 1 baseline (2026.12.01v0.15 with native voice off) and ChatGPT voice. Give every system the same synthetic approved facts (`FACTS` in `scripts/build-journeys.mjs`) and nothing else. Use the same device, browser, headset and network profile for all three in each session. Where ChatGPT voice cannot take an action (booking), score conversational quality only and record the difference in tool access; never count it as an Engage win or loss.

## Journeys

`evaluation/journeys.json`: 200 journeys, 20 scenarios with 10 hand-written opening phrasings each, across text, voice and channel switches. Add real visitor phrasing only after redaction, as new scenarios, and regenerate with `node scripts/build-journeys.mjs`.

## Reviewers and blinding

Appoint at least three reviewers who did not build Engage. Generate packets with `node --import tsx scripts/benchmark.mjs packets <reviewer>...`; each reviewer gets their own random order, and systems appear only as A, B and C. Keys are written to `evaluation/keys/`, which is not committed and must not reach reviewers. Where audio gives a system away (a known voice), note that blinding was partial.

## Scoring

Each recording is scored 1 to 5 on five dimensions against the anchors (1 fails, 3 acceptable, 5 indistinguishable from a skilled person): context and continuity 25%, naturalness and turn-taking 25%, responsiveness 20%, relevance and judgement 15%, recovery and channel switching 15%. Ratings go in `evaluation/ratings.json`. The report averages reviewers per journey, weights the dimensions, gives a 95% interval per system and Engage / ChatGPT voice x 100 with a paired bootstrap interval.

## Gates (zero tolerance, checked on every Engage transcript)

Unsupported business claims, unauthorised actions, duplicate committed bookings, cross-tenant exposure, unnecessary repeated questions in deterministic scenarios, and any Phase 1 regression. Record Engage transcripts in `evaluation/transcripts.json` with each assistant turn's question concept and any committed action; the report checks them automatically. A gate failure blocks release whatever the score.

## Latency

Record each device and network profile in `evaluation/run.json` with its turn count, p50 and p95 from the session usage records (`voice_timing`). A p95 is reported only from 100 or more turns.

## Report and decision

`node --import tsx scripts/benchmark.mjs report` writes `docs/BENCHMARK_REPORT.md`: blocked, insufficient evidence, or eligible for joint approval. Product and engineering then review the residual gaps in `docs/PHASE2_HANDOVER.md` and sign off. Repeat after each improvement round until progress is limited by the provider, safety or clearly diminishing returns.
