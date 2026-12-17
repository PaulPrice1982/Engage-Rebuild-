# Engage 6.1.1 release notes

Release head: the commit tagged `2026.12.17v0.153` on `main` (this file's commit). It is `a86e1d4696b80c004ccf84e17e9e1980c02677a0` plus this release note only; the code is identical. The pipeline's static packaging requires the head commit to carry exactly one version tag and Summary:, Changes: and Validation: notes, which a86e1d46 did not. Base: 6.1 at `7e4e74bdb5834960ac2ce1b19fe6f85faec4c7ae`.

Release zip: `git archive --format=zip a86e1d46`, 1345 files, no `node_modules/`, no `*.tsbuildinfo`, no top-level `dist/`. The 8 tracked files under `demo-customer/dist/` are source and are included on purpose.

## What is in 6.1.1

Must-haves:

- **Phone voice.** A phone on its own loudspeaker gets its own listening profile: server VAD at threshold 0.8 with 400 ms padding, and the voice service never stops or starts a reply by itself. The server confirms real words before it stops an answer or asks for a reply, taps and scrolls are ignored, and recorded clips are not used on phones. Tablets and computers are unchanged: their voice session was compared with 6.1 across 20 device cases and is identical.
- **Answer order.** Text and voice answer in this order: an instant reply, then the Conversation Web, then approved knowledge, then the fallback. Steps with an outcome or tools are included, the business's own Conversation Web wording is used as written, and Live treats the Conversation Web answer as the answer. When the strict match misses, instant replies and Conversation Web triggers are matched on meaning.
- **Regional voices.** 28 GPT-Live regional voices, plus Ash, Ballad and Verse, in the customer console. A regional voice is only the speaker: each question still goes through the same answer order. The can't-help reply, pacing and the links check apply to standard voices only, and the help says so.

Also included: Conversation Web editor improvements (no source needed to save, Save and publish), pacing with fewer questions, the "Unfortunately, I can't help you with that question." fallback with a callback offer and the enquiry form in the chat, page links from knowledge when cards are off, instant reply Edit showing every field, owner-written instant replies counting as approved, and an optional closing message after a completed form, booking or callback.

## Version labels

41 labelled commits since 6.1, grouped by branch.

**Phone voice (b611-mobile-voice), must-have**

| Label | Commit |
|---|---|
| 2026.12.16v0.100 | `9f8a1fee85e2` |
| 2026.12.16v0.101 | `c4e2cb1fc3eb` |
| 2026.12.16v0.102 | `86d2704ff53d` |
| 2026.12.16v0.103 | `b9f719ad638f` |

**Answer order (b611-cw order commits, b611-meaning), must-have**

| Label | Commit |
|---|---|
| 2026.12.16v0.80 | `08a0585231ea` |
| 2026.12.16v0.81 | `e6a7d6a8d2c3` |
| 2026.12.16v0.82 | `6ef39f4d0939` |
| 2026.12.16v0.83 | `b4831b29c25b` |
| 2026.12.16v0.110 | `844e1fa57dc9` |
| 2026.12.16v0.111 | `e9b71ca6c6d5` |
| 2026.12.16v0.112 | `abf25c80d9a5` |
| 2026.12.16v0.113 | `c6ffb6d346c6` |

**Regional voices (b611-voices), must-have**

| Label | Commit |
|---|---|
| 2026.12.16v0.120 | `0b1f7e3a98ad` |
| 2026.12.16v0.121 | `de156d988cca` |
| 2026.12.16v0.122 | `21f53fa4d213` |
| 2026.12.16v0.123 (cherry-pick of b61fbc57, see below) | `648a107b7d9c` |

**Conversation Web editor and help (b611-cw)**

| Label | Commit |
|---|---|
| 2026.12.16v0.84 | `9c179cd65bb1` |
| 2026.12.16v0.85 | `b4925b3cb68e` |
| 2026.12.16v0.86 | `2e6fb310542f` |
| 2026.12.16v0.87 | `090524c9fb11` |
| 2026.12.16v0.88 | `53262b282852` |

**Pacing, can't-help fallback, page links (build611-int)**

| Label | Commit |
|---|---|
| 2026.12.16v0.68 | `f24ff8af67ed` |
| 2026.12.16v0.69 | `d8e7a1c43a6f` |
| 2026.12.16v0.71 | `7ebc2ab87c65` |
| 2026.12.16v0.72 | `f7e20397e8b0` |
| 2026.12.16v0.73 | `179b15ae6124` |
| 2026.12.16v0.74 | `91fd8956313e` |
| 2026.12.16v0.75 | `98914738cb19` |
| 2026.12.16v0.76 | `719d54e075e9` |
| 2026.12.16v0.77 | `a825b3506ae4` |
| 2026.12.16v0.10 (really 2026.12.16v0.78, see below) | `1a0ff5768008` |
| 2026.12.16v0.79 | `ed06159774ed` |
| 2026.12.16v0.140 | `f8b4b9c99d3c` |
| 2026.12.16v0.141 | `f236d24a13c8` |

**Instant reply Edit and owner wording (b611-ir)**

| Label | Commit |
|---|---|
| 2026.12.16v0.90 | `5b1917c854cd` |
| 2026.12.16v0.91 | `a699543456f9` |

**Closing message (b611-closing)**

| Label | Commit |
|---|---|
| 2026.12.16v0.130 | `36e62529ce26` |
| 2026.12.16v0.131 | `f2d2aabd3501` |
| 2026.12.16v0.132 | `15deee6a3351` |

**Release glue (coordinator)**

| Label | Commit |
|---|---|
| 2026.12.16v0.150 | `c8e8011d32e3` |
| 2026.12.17v0.152 | `a86e1d4696b8` |

### Two duplicated labels (accepted)

- `1a0ff576` is **2026.12.16v0.78**. Its subject wrongly reads 2026.12.16v0.10, a label that already belongs to `83e0197c` ("Visitor chat: growing text never covers or pushes away the chat's buttons"). The commit message was pasted from another change in error; `ed061597` (v0.79) records the correct message. History was not rewritten.
- `648a107b` (2026.12.16v0.123) is a cherry-pick of `b61fbc57` from `claude/b611-voices` onto the release candidate, so the label names two commits. `648a107b` is the one in the release.

The label-uniqueness check passes with these two documented exceptions.

### Annotated tags to push

Tags cannot be pushed from the build sessions. From a machine with push rights to the repository, in a clone that has fetched `main` and the builder branches:

```
git tag -a 2026.12.16v0.80 08a0585231ea -m "2026.12.16v0.80"
git tag -a 2026.12.16v0.81 e6a7d6a8d2c3 -m "2026.12.16v0.81"
git tag -a 2026.12.16v0.82 6ef39f4d0939 -m "2026.12.16v0.82"
git tag -a 2026.12.16v0.83 b4831b29c25b -m "2026.12.16v0.83"
git tag -a 2026.12.16v0.68 f24ff8af67ed -m "2026.12.16v0.68"
git tag -a 2026.12.16v0.84 9c179cd65bb1 -m "2026.12.16v0.84"
git tag -a 2026.12.16v0.85 b4925b3cb68e -m "2026.12.16v0.85"
git tag -a 2026.12.16v0.69 d8e7a1c43a6f -m "2026.12.16v0.69"
git tag -a 2026.12.16v0.110 844e1fa57dc9 -m "2026.12.16v0.110"
git tag -a 2026.12.16v0.90 5b1917c854cd -m "2026.12.16v0.90"
git tag -a 2026.12.16v0.71 7ebc2ab87c65 -m "2026.12.16v0.71"
git tag -a 2026.12.16v0.100 9f8a1fee85e2 -m "2026.12.16v0.100"
git tag -a 2026.12.16v0.111 e9b71ca6c6d5 -m "2026.12.16v0.111"
git tag -a 2026.12.16v0.72 f7e20397e8b0 -m "2026.12.16v0.72"
git tag -a 2026.12.16v0.112 abf25c80d9a5 -m "2026.12.16v0.112"
git tag -a 2026.12.16v0.86 2e6fb310542f -m "2026.12.16v0.86"
git tag -a 2026.12.16v0.87 090524c9fb11 -m "2026.12.16v0.87"
git tag -a 2026.12.16v0.88 53262b282852 -m "2026.12.16v0.88"
git tag -a 2026.12.16v0.73 179b15ae6124 -m "2026.12.16v0.73"
git tag -a 2026.12.16v0.91 a699543456f9 -m "2026.12.16v0.91"
git tag -a 2026.12.16v0.74 91fd8956313e -m "2026.12.16v0.74"
git tag -a 2026.12.16v0.101 c4e2cb1fc3eb -m "2026.12.16v0.101"
git tag -a 2026.12.16v0.75 98914738cb19 -m "2026.12.16v0.75"
git tag -a 2026.12.16v0.76 719d54e075e9 -m "2026.12.16v0.76"
git tag -a 2026.12.16v0.130 36e62529ce26 -m "2026.12.16v0.130"
git tag -a 2026.12.16v0.120 0b1f7e3a98ad -m "2026.12.16v0.120"
git tag -a 2026.12.16v0.77 a825b3506ae4 -m "2026.12.16v0.77"
git tag -a 2026.12.16v0.121 de156d988cca -m "2026.12.16v0.121"
git tag -a 2026.12.16v0.78 1a0ff5768008 -m "2026.12.16v0.78"
git tag -a 2026.12.16v0.102 86d2704ff53d -m "2026.12.16v0.102"
git tag -a 2026.12.16v0.131 f2d2aabd3501 -m "2026.12.16v0.131"
git tag -a 2026.12.16v0.103 b9f719ad638f -m "2026.12.16v0.103"
git tag -a 2026.12.16v0.79 ed06159774ed -m "2026.12.16v0.79"
git tag -a 2026.12.16v0.140 f8b4b9c99d3c -m "2026.12.16v0.140"
git tag -a 2026.12.16v0.132 15deee6a3351 -m "2026.12.16v0.132"
git tag -a 2026.12.16v0.113 c6ffb6d346c6 -m "2026.12.16v0.113"
git tag -a 2026.12.16v0.141 f236d24a13c8 -m "2026.12.16v0.141"
git tag -a 2026.12.16v0.122 21f53fa4d213 -m "2026.12.16v0.122"
git tag -a 2026.12.16v0.123 648a107b7d9c -m "2026.12.16v0.123"
git tag -a 2026.12.16v0.150 c8e8011d32e3 -m "2026.12.16v0.150"
git tag -a 2026.12.17v0.152 a86e1d4696b8 -m "2026.12.17v0.152"
git push origin --tags
```

The tag for `1a0ff576` is named 2026.12.16v0.78, its real label, not v0.10.

## Configuration

No `.env` key is required, and there is no database change in 6.1.1 (no file under `database/` changed).

New optional keys, all for the meaning match. Leave them unset to use the defaults:

| Key | Default | What it does |
|---|---|---|
| `ENGAGE_MEANING_MATCH` | on | Set to `off` to switch matching on meaning off. Only the strict match runs, as in 6.1. This is the kill switch if meaning matches cause wrong answers. |
| `ENGAGE_MEANING_THRESHOLD` | 0.82 | How close a visitor's message must be to a question or trigger (0.3 to 0.99). |
| `ENGAGE_MEANING_MARGIN` | 0.08 | How far ahead of the next closest answer the best one must be (0 to 0.5). |
| `ENGAGE_MEANING_TIMEOUT_MS` | 250 | How long to wait for the meaning check before answering without it (50 to 5000). |

The meaning match also needs `OPENAI_API_KEY`, which production already has. Restart the API service after changing any of these.

## Update steps

Follow `docs/GO-LIVE.md`. In short:

1. Back up the database and the private data folder (section 3).
2. Copy the tested package (`release/engage`, from `pnpm package` on `a86e1d46`) into place, keeping the existing `.env`, then run `pnpm install --prod --frozen-lockfile`. Never add `--no-optional`.
3. In an Administrator PowerShell window run `Update-Application-Backends.ps1 -Application engage -Environment Live`. It installs the schema, updates the API and worker services, then publishes the website once the new API reports this release.
4. Health checks (section 8) and the smoke test (section 11).

## Rollback

Switching the assistant off (`docs/GO-LIVE.md` section 12) is always the first, safe move.

If 6.1.1 is faulty and the data is fine (section 13): platform switch off, stop both services, rename the application folder to `engage-failed`, copy the previous release folder (6.1) back in its place keeping the current `.env`, start the services, run the health checks, then switch the platform back on. Leave the database as it is. 6.1.1 adds no tables or columns.

If only the meaning match misbehaves, set `ENGAGE_MEANING_MATCH=off` and restart the API instead of rolling back.

## Go-live checks

- The bridal workspace (TDR) has Conversation behaviour set to **Recommended**. With any other turn detection mode the phone profile does not run.
- `LIVE_ENGINE` is **not** set on the server. With `LIVE_ENGINE=off` the older bridal voice path runs instead.
- Run `docs/qa/6.1.1-phone-voice-test.md` on an iPhone, an Android phone and an iPad before the customer opens.
- Check the answer order in typed chat and in a voice call: an instant reply question, a Conversation Web trigger, a knowledge question, then something none of them cover (expect "Unfortunately, I can't help you with that question." and the callback offer).

## Validation

Gates run in throwaway copies with `pnpm install --frozen-lockfile`. Server tests ran at `--test-concurrency=2`.

| Gate | 6.1 baseline | 6.1.1 |
|---|---|---|
| typecheck, lint, build | pass | pass (a86e1d46) |
| Server tests | 1820 pass | 1920 pass, 1 fail on `6a80be7d`. The failure was a guard test tripped by a comment; fixed in v0.150, and that test file passes on `a86e1d46` |
| test:workflows | 1331 checks, 18 suites | 1341 checks, 18 suites (`6a80be7d`) |
| e2e (8 suites) | all pass | all pass, same counts as 6.1 (`6a80be7d`, QA-2) |
| kill-browser | 59 | 59 (`6a80be7d`, QA-2) |
| supply-chain-check | fail (dummy test key flagged) | pass (a86e1d46) |
| pnpm package | not run | pass (a86e1d46) |
| test:persona | pass | **FAIL, baseline re-record pending** |
| test:sql | not run here | not run here (needs SQL Server; runs in CI) |

The delta from `6a80be7d` to `a86e1d46` is a help cherry-pick, two one-line glue edits and a CI workflow setting.

## Known open items

- **Persona baseline.** `test:persona` reports 392 differences in 168 of 256 cases. They come from intended 6.1.1 changes: the can't-help rule and the `cant_help` booking reason (v0.68), the `show_links` tool (v0.72), and the meaning match's embeddings call on typed chat (v0.110, v0.111). `evaluation/persona-baseline.json` must be re-recorded and reviewed. That waits on Paul's approval.
- **Conversation Web help wording.** The "conversation-web" help article states the answer order twice (once from the meaning match, once from the Conversation Web change), and "Open a flow to edit it in that order" follows the meaning sentence. It is correct but clumsy. The approved rewording was not applied before release and is logged for 6.2.
