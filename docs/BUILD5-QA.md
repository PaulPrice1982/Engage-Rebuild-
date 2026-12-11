# Build five QA report

QA session for Detent Engage build five: widget branding (W), whole-site website import (I), tenant-admin user management (U), build reliability (R), and Shift-click range selection (S). The QA session wrote no product code. This file is the only change on this branch.

- Base: `86ac2ea` (claude/build5-int before any merge).
- **Release head tested: `10fce30`** (claude/build5-int, "Merge I: no Retry for refused-only website imports (QA-F1)"). It is `e4b8847` plus two small I commits: `bd612e7`, a 429 wait default, and `5a620b5`, refused-only jobs offer no Retry. Neither touches the reply path.
- Intermediate heads tested: `a974b36` (pass A: R, S, W), `fef5adf`, `080c099` (U, I, S fixes), `6f6a802` (U fixes, W fix, R persona gate), `fb31e8f` (I canonical fix), `e4b8847` (I audit fixes, U-4).
- Machine: one cloud container, 4 cores, 15 GB, Node 24.22.3, pnpm 11.25.0, `pnpm install --frozen-lockfile`. Every before/after comparison ran on this same machine.
- Report date: 11/12/2026.

## Limits of this testing

- **SQL Server is not available here.** Every run used SQLite (`DB_ENGINE=sqlite`) or the in-memory test store. Nothing in this report proves behaviour on SQL Server: locking (the new `exclusive('website-pages:<ws>')` lock and the user-list lock), transaction timing and the 6 ms-per-query assumption in `bench-typed-path` all need confirming on Dev.
- **The extraction service (r.jina.ai) is not reachable from here.** Website imports were tested end to end with the real API, job lane, worker, UI and database. Only the network edge was replaced: a fixture answered the reader's requests as the service does (JSON `{code, data: {title, content, url}}`, Markdown text, and full HTML when `X-Return-Format: html` is sent), and DNS was faked for the fixture hostnames. See "Dev spot-checks".
- **Model calls are stubbed.** Speed figures are Engage's own time plus the benchmark's provider timing profile, not real OpenAI times. Quality checks are the offline suites and the simulated seller evaluation.
- **Not testable here:** Google and Microsoft sign-in (no OAuth provider); live refresh of an uploaded logo file (the local `PUBLIC_ORIGIN` is http, so the widget configuration leaves the uploaded logo out; the same path was tested with an https Logo URL).

## Verdict

**GO from QA on `10fce30`. No open defects. Dev spot-checks are listed below.**

- Every gate passes on the release head `10fce30`. The server suite runs 1690 of 1690 tests, with every one of the 1625 base cases still passing.
- Model input is unchanged and persona is unchanged: R's gate (256 cases) and QA's independent 8-sector snapshot (40 cases) both pass.
- No speed regression. On alternating base/build runs every row is within the base's own spread. Typed-path server time is 1264 ms on base and 1265 ms on build, and instant hits are unchanged.
- All 11 defects QA raised are fixed and re-tested by hand on the release head. That includes the late QA-F1, which is fixed in `5a620b5`.
- The auditor's blocker, a hostile robots.txt freezing the server, is fixed. QA reproduced the freeze on the pre-fix head (`fb31e8f`): health checks and chat replies stalled for the full 60 s timeout. On the final head, chat replies and lead forms ran at normal speed throughout a hostile crawl.

## Speed

Method: the repository's own scripts. `latency-bench.ts` uses the default profile, 20 samples, concurrency 4, browser concurrency 5 and seed 1. The other scripts are `bench-typed-path.ts`, `measure-instant-latency.ts` and `measure-instant-hits.ts` (normal and `--held-out`). Each table cell gives the median of the per-run p95 values (or p50), with the individual run values in brackets. Times are in milliseconds.

The baseline was taken on `86ac2ea` (3 runs). The final reading is three alternating pairs on this machine: base `86ac2ea`, then build `e4b8847`, three times, with nothing else running. The coordinator confirmed that `4df7bf5` and `10fce30` change nothing on the reply path (a 429 wait default and two boolean checks on the job path), so this reading stands for the release head.

### Final: base 86ac2ea vs build e4b8847, alternating

| Row | Base p50 | Base p95 (3 runs) | Build p50 | Build p95 (3 runs) | p95 change | Flag |
|---|---|---|---|---|---|---|
| bench typed_browser/instant (judged useful) | 122 | 167 [167, 179, 160] | 125 | 169 [186, 153, 169] | +1.2% |  |
| bench typed_browser/own_question (judged first) | 512 | 519 [521, 518, 519] | 513 | 519 [518, 520, 519] | +0.0% |  |
| bench typed_browser/plain (judged first) | 516 | 526 [524, 526, 527] | 517 | 527 [523, 527, 528] | +0.2% |  |
| bench typed_browser/checked (judged first) | 519 | 527 [522, 527, 535] | 517 | 525 [525, 522, 525] | -0.4% |  |
| bench typed_browser/slow_first (judged first) | 516 | 526 [526, 523, 540] | 519 | 525 [531, 523, 525] | -0.2% |  |
| bench typed_browser_buffered/instant (judged useful) | 127 | 161 [161, 168, 150] | 137 | 190 [197, 190, 162] | +18.0% | over +5% (runs overlap base) |
| bench typed_browser_buffered/own_question (judged first) | 514 | 523 [524, 518, 523] | 513 | 518 [518, 524, 518] | -1.0% |  |
| bench typed_browser_buffered/plain (judged first) | 519 | 526 [526, 526, 530] | 517 | 529 [528, 529, 529] | +0.6% |  |
| bench typed_browser_buffered/checked (judged first) | 516 | 527 [528, 527, 521] | 520 | 529 [530, 529, 524] | +0.4% |  |
| bench typed_browser_buffered/slow_first (judged first) | 520 | 526 [524, 530, 526] | 520 | 536 [536, 537, 529] | +1.9% |  |
| bench typed/instant (judged useful) | 117 | 141 [139, 141, 143] | 114 | 141 [136, 148, 141] | +0.0% |  |
| bench typed/own_question (judged first) | 530 | 539 [536, 539, 540] | 532 | 541 [541, 537, 541] | +0.4% |  |
| bench typed/plain (judged first) | 534 | 542 [541, 542, 554] | 531 | 541 [538, 544, 541] | -0.2% |  |
| bench typed/checked (judged first) | 533 | 542 [543, 538, 542] | 533 | 543 [543, 543, 542] | +0.2% |  |
| bench typed/slow_first (judged first) | 532 | 543 [537, 547, 543] | 532 | 543 [543, 539, 543] | +0.0% |  |
| bench converse/instant (judged useful) | 797 | 939 [939, 901, 987] | 769 | 987 [935, 1006, 987] | +5.1% | over +5% (runs overlap base) |
| bench converse/own_question (judged first) | 948 | 989 [975, 989, 999] | 954 | 998 [998, 989, 998] | +0.9% |  |
| bench converse/plain (judged first) | 947 | 989 [987, 1003, 989] | 942 | 989 [983, 1007, 989] | +0.0% |  |
| bench converse/checked (judged first) | 949 | 992 [997, 992, 968] | 949 | 993 [1003, 993, 968] | +0.1% |  |
| bench live_voice/instant (judged useful) | 1266 | 1440 [1440, 1421, 1580] | 1231 | 1581 [1581, 1559, 1581] | +9.8% | over +5% (runs overlap base) |
| bench live_voice/own_question (judged first) | 1211 | 1503 [1503, 1423, 1528] | 1195 | 1474 [1500, 1458, 1474] | -1.9% |  |
| bench live_voice/plain (judged first) | 1764 | 2079 [2080, 2023, 2079] | 1748 | 2029 [2029, 2039, 1889] | -2.4% |  |
| bench live_voice/checked (judged first) | 1771 | 2103 [2103, 2072, 2104] | 1709 | 1978 [2008, 1978, 1926] | -5.9% |  |
| bench live_voice/slow_first (judged first) | 1911 | 2160 [2160, 2001, 2238] | 1927 | 2109 [2097, 2109, 2113] | -2.4% |  |
| instant exact/text ready | 1.6 | 2 [2.7, 2, 2] | 1.6 | 2.5 [2.5, 2.5, 2.2] | +25.0% | over +5% (runs overlap base) |
| instant exact/text total | 2.1 | 2.8 [3.7, 2.6, 2.8] | 2.2 | 3.3 [3.4, 3.3, 2.8] | +17.9% | over +5% (runs overlap base) |
| instant exact/voice ready | 2.2 | 2.9 [2.9, 2.7, 2.9] | 2.3 | 2.9 [3.4, 2.9, 2.6] | +0.0% |  |
| instant exact/voice total | 2.7 | 3.5 [3.5, 3.3, 3.5] | 2.9 | 3.7 [4.3, 3.7, 3.2] | +5.7% | over +5% (runs overlap base) |
| instant near/text ready | 2.9 | 3.8 [4.2, 3.5, 3.8] | 2.9 | 3.6 [3.3, 3.9, 3.6] | -5.3% |  |
| instant near/text total | 3.5 | 4.5 [4.8, 4.2, 4.5] | 3.5 | 4.2 [4, 4.5, 4.2] | -6.7% |  |
| instant near/voice ready | 3.7 | 4.2 [5.1, 4.1, 4.2] | 3.6 | 4.6 [4.9, 4.3, 4.6] | +9.5% | over +5% (runs overlap base) |
| instant near/voice total | 4.3 | 4.8 [5.7, 4.7, 4.8] | 4.2 | 5.4 [5.8, 5, 5.4] | +12.5% | over +5% (runs overlap base) |
| typed-path Server time to completed turn | 1125 | 1264 [1265, 1264, 1264] | 1125 | 1265 [1265, 1265, 1266] | +0.1% |  |
| typed-path before Live starts | 46 | 52 [47, 52, 52] | 46 | 53 [55, 52, 53] | +1.9% |  |
| typed-path Live (two model rounds + lookup) | 1057 | 1199 [1199, 1199, 1200] | 1057 | 1200 [1200, 1199, 1200] | +0.1% |  |
| typed-path lookup between the rounds | 0 | 0 [0, 0, 0] | 0 | 0 [0, 0, 0] | +0.0% |  |
| typed-path after Live (checks and saves) | 20 | 20 [20, 20, 20] | 20 | 20 [20, 20, 20] | +0.0% |  |
| typed-path Time outside Live | 66 | 72 [67, 72, 72] | 66 | 72 [74, 72, 72] | +0.0% |  |

How to read the flags. Every row over +5% overlaps the base's own run-to-run range. The flags fall into two groups.

- **Rows of 2 to 6 ms** (`measure-instant-latency`): a 0.5 ms move shows as +25%. Other instant rows in the same run moved down by 5 to 7%.
- **Three instant rows** (`typed_browser_buffered/instant`, `converse/instant`, `live_voice/instant`). Five more alternating pairs were started on just these paths; 2.5 pairs completed before the run was stopped (the release decision did not need more):

| Row | Base p95 runs | Build p95 runs | Median change |
|---|---|---|---|
| live_voice/instant | 1501, 1444, 1445 | 1455, 1443 | +0.3% |
| typed_browser_buffered/instant | 162, 150, 200 | 156, 151 | -5.2% |
| converse/instant | 1065, 950, 890 | 883, 984 | -1.7% |

The coordinator also ran an independent check on another container: base `86ac2ea` against release `10fce30`, alternating, seed 1.
- live_voice instant: base 1456 and 1443, build 1443 and 1456. Engage's own release time was 3 ms on base and 3 to 4 ms on build.
- typed_browser_buffered instant p95 (server p95): base 226 (14), 211 (22), 209 (14); build 211 (19), 214 (13).
- converse instant p95 (server p95): base 946 (5), 1092 (10), 914 (7); build 976 (9), 1079 (6).

Engage's own server time on the instant rows is 1 to 22 ms on both base and build. The 100 to 150 ms movements are in the simulated provider and browser time, and they move both ways between runs.

**Conclusion: no speed regression.** Every row is within the base's own spread. Typed-path server time is 1264 ms on base and 1265 ms on build. Instant-reply matching is identical: 88.1%, 0 wrong; held-out 87.1%, 0 wrong.

Already failing on the base, not caused by this build: `live_voice/instant` is above its 1 s target on base and build alike (about 1440 to 1580 ms), and `live_voice` plain, checked and slow_first sit around the 2 s target on both.

### History of the speed readings

| Head | Reading | Outcome |
|---|---|---|
| `a974b36` (pass A) | 3 runs; `live_voice/instant` +5.8%, then 3 alternating pairs | Base 1444, 1443, 1456 against build 1442, 1444, 1443: no change |
| `080c099` | 3 runs; `typed_browser/instant` +8.5%, instant micro rows +8 to +17% | Inside the base's spread; superseded |
| `fb31e8f` | 3 runs; `typed_browser/instant` +12.7%, converse and live_voice instant +5% | Superseded by the alternating reading on `e4b8847` |
| `e4b8847` | 3 alternating pairs plus 2.5 extra pairs on the instant rows | No regression |

Lesson for later QA: sequential runs on a shared container drift by 5 to 15% on the instant rows. Only alternating base/build pairs give a fair comparison.

## What the model receives

- `scripts/model-input-snapshot.ts` against `evaluation/model-input-baseline.json`: **PASS, identical for 25 cases and 136 model requests** on every head tested (`86ac2ea`, `a974b36`, `6f6a802`, `e4b8847`, `10fce30`). Diff: none.

## Personality and sectors (owner's added requirement)

- **R's gate** `pnpm test:persona` (baseline from `86ac2ea`): PASS on `6f6a802`, `e4b8847` and `10fce30`. That is 256 cases (8 sectors × 32), 1092 model requests, 16 workspaces and the non-model outputs.
- **QA's independent snapshot**, built outside the repository from the model-input harness:
  - Coverage: every sector in `server/shared/persona.ts` (law_firm, retail, bridal, professional_services, healthcare, hospitality, education, other).
  - Seeding: each sector seeded from its template, with instructions, a tone, a published seller style and a custom opening.
  - Cases per sector: greeting, new question with a lookup, reply to the assistant's own question, a spoken turn, and Live voice. That is 40 cases and 240 model requests, plus each sector's widget configuration (assistant name, business name, greeting, disclosure, voice settings).
  - Determinism: the base run twice is byte-identical.
  - Result: byte-identical to `86ac2ea` on `a974b36`, `fef5adf`, `6f6a802`, `e4b8847` and `10fce30`.
- **Branding does not touch persona.** On `6f6a802`, a full persona was seeded: sector, name, instructions, script, tone, opening, seller style and voice. Colour, Logo URL and an uploaded logo were then saved through the real Assistant page. Only `accent_colour`, `logo_url`, `logo_asset` and `updated_date` changed.
- **Website import does not touch persona.** No persona field on the workspace changed during or after crawls. The only workspace write in that window was the worker's scheduled `detent_memory` refresh.

## Answer quality and use of content

- `scripts/seller-eval.mjs` (simulated, 7 held-back cases): identical on every head. Before: style 67, facts 100, no repeats 100. After: style 97, facts 100, no repeats 100 (sentence length 86, questions 100, answer first 100, greeting 100, avoided 100). Seller: 83.
- Offline quality suites, all passing on base and on every head, with no per-case status change: 158 cases across `journeys`, `conversation-flow`, `document-grounding`, `knowledge-*`, `instant-*`, `answer-*`, `early-answer`, `seller`, `spec31-answer-first` and `v07-knowledge`.
- Instant-reply matching: 88.1% hit rate (74 of 84) with 0 wrong answers; held-out set 87.1% (27 of 31) with 0 wrong. Identical on base and every head.
- Not run (they need a live model): `lean-prompt-regressions.mjs` and `compare-answer-models.mjs`.

## Gates

| Gate | 86ac2ea (base) | a974b36 (A) | 6f6a802 (B) | e4b8847 (final) | 10fce30 (release) |
|---|---|---|---|---|---|
| lint | pass | pass | pass | pass | pass |
| typecheck | pass | pass | pass | pass | pass |
| test:workflows | not run | not run | pass | pass | pass |
| server suite | 1625/1625 | 1649/1649 | 1680/1680 | 1690/1690 | 1690/1690 |
| model-input snapshot | pass 25/136 | pass | pass | pass | pass |
| test:persona | n/a | n/a | pass 256 | pass 256 | pass 256 |
| QA persona snapshot | baseline | identical | identical | identical | identical |
| e2e-widget-layout | 642/0 | 642/0 | 642/0 | 642/0 | 642/0 |
| e2e-portal | 441/0 | 441/0 | 456/0 | 456/0 | 456/0 |
| e2e-staff | 589/0 | 589/0 | 589/0 | 589/0 | 589/0 |
| e2e-a11y | 27/0 | 27/0 | 27/0 | 27/0 | 27/0 |
| e2e-features | 206/1, then 212/0 on a rerun | 212/0 | 212/0 | 212/0 | 212/0 |
| e2e-select | n/a | 35/0 | 169/0 | 169/0 | 169/0 |
| e2e-widget-branding | n/a | 16/0 | 32/0 | 32/0 | 32/0 |

- Server suite on `e4b8847` and `10fce30`: all 1625 base cases still pass, none removed or changed, plus 65 new cases (website-import, range-selection, widget-branding, tenant-users, tenant-users-fixes, schema-determinism).
- Known accepted failures: the 390x844 footer wrap did not reproduce on any run, and the `spec31-serving.test.ts:42` flake did not occur.
- A flake already on the base: `e2e-features` "Move booking: a time taken meanwhile is refused" failed once on the base ("the window says the time has just been taken", no message shown) and passed on rerun. It did not recur on any later head.

## Hands-on testing (real browser and real API)

### Widget branding (W)

- Logo beside every assistant message, including the holding line, and none beside the visitor's. No sideways overflow at 390x844.
- Contrast in the chat for #7F7F7F, #E0457B, #FFD400 and #FFFFFF: text on the colour is 4.5:1 or better. #7F7F7F shows as #757575 at 4.61; #E0457B as #DC2D6A at 4.54; #FFD400 keeps its colour with navy text at 12.1; #FFFFFF has navy text at 17.4.
- Chat button on the shop page (the launcher), after the D1 fix: the label is 4.5:1 or better for all four colours, both when drawn and after a live colour change on an open page (picked up in 16 to 18 s, no reload). Pale fills get a 1px inside line, which stays after keyboard focus leaves.
- Pale-colour edges, after the D2 fix: the visitor's bubble and Send button get an inside line of 3.0:1 or better on #FFD400 and #FFFFFF.
- Live refresh in an open chat: a new colour and logo saved by staff appeared in 52 to 57 s with no reload. A broken https logo falls back to the default avatar everywhere. Clearing the logo and colour returns to the navy default.
- Keyboard and screen reader basics: e2e-a11y 27/0; focus ring visible on the launcher and in the chat; logos are decorative (`alt=""`, `aria-hidden`).

### Shift-click range selection (S)

- Knowledge and Instant replies tested by hand: e2e-select covers 169 checks across the lists.
- After the fixes (D3 to D5):
  - The selected count reads "0 selected" after Clear selection or a bulk action.
  - Rows hidden by a search are dropped from the selection, so Delete acts only on rows shown.
  - The anchor is forgotten after Clear selection, Select all off, and bulk actions.

### Tenant user management (U)

Two customers (A and B) plus a Detent staff account. The browser UI and the same API calls the UI makes. 64 of 65 checks pass on `6f6a802` and again on `e4b8847`. The one failure is QA's own expectation from before U-1, where "There is no open invitation for this user" is the correct answer. On the final head the U-4 re-test passes 6 of 6.

- **Invite:** the status shows "Invited, link expires DD/MM/YYYY", and the email states 7 days.
- **Resend:**
  - An immediate resend is refused ("less than a minute ago") and sends no email.
  - The 11th invitation in 24 hours is refused with a clear message.
  - A resend replaces only this business's earlier link.
- **Refused links:** expired, withdrawn, replaced, used and made-up links are each refused by the page and by the server, with plain words saying why and what to do. A withdrawn invitee cannot register instead.
- **Deactivate and reactivate:**
  - Deactivation signs the user out at once (`/api/auth/me` returns 401) and blocks sign-in.
  - Reactivation works.
  - An admin cannot deactivate themselves.
- **Role limits:**
  - An assistant user is refused list, history and add.
  - A customer admin cannot transfer, deactivate, remove or demote the primary admin, or add a primary admin. The primary admin cannot transfer either.
  - The last active admin cannot demote or remove themselves.
- **Cross-tenant:**
  - An admin of A is refused on B for every action, with the same answer as for a workspace that does not exist, and is refused on the staff endpoint.
  - A cannot deactivate someone who also uses B, and B's name is not revealed.
  - A's invitation to B's pending invitee leaves B's link working. B can withdraw its own, and A's survives that.
  - U-4: A's first invitation to that person is no longer described as a resend.
- **Audit and Change history:**
  - Detent changes show as "Detent staff" with the staff reason hidden.
  - Customer admins are named, and the withdraw reason is kept.
  - Nothing leaks between A and B.
- **Password reset links** still last 15 minutes.

### Whole-site website import (I)

The real API (web role) and a separate worker process, with the fixture extraction service described above.

- **Refused before reading:** `localhost:8080`, `10.0.0.5` and an address with credentials are refused at once. A host resolving to 10.20.30.40, and a host whose IPv6 address is `fd00::1`, are refused with zero reads. On the final head the job then fails, and the page is marked "refused".
- **Whole site with a page cap:**
  - Progress moves on in the UI.
  - With a cap of 25: 25 pages read, the cap reported, and the unread pages counted.
  - robots.txt `Disallow` is obeyed and the robots sitemap is read for links.
  - Other sites, including a private intranet host, are never fetched.
- **De-duplication:**
  - `/about` and `/about/` are stored once.
  - The redirect `/old-page` to `/contact` is stored once, as `/contact`.
  - Tracking parameters are removed.
  - On the final head, `/services`, whose canonical is `/our-services`, is stored once.
  - If the HTML request fails, the import still completes as before, without canonical de-duplication.
- **Worker crash:** a worker killed with SIGKILL mid-crawl and restarted finished the crawl. There were 26 extraction reads in total and no page was read twice.
- **Other customers keep running:** customer B's knowledge upload finished in 1 to 2 s while A's crawl was mid-run.
- **Cancel** in the UI stops the crawl. Pages already read are kept.
- **Re-running** the same import adds no copies (22 to 22, all unchanged).
- **Retry, on the final head:**
  - A crawl or selected-pages import with a page that could not be read ends "Finished with problems" with a Retry button.
  - Retry re-reads only the failed page and then finishes.
- **Check for updates:**
  - A changed approved page becomes a replacement awaiting approval, holding the new text. The approved version stays in use until approved.
  - On the final head this is counted and worded as "1 changed page is waiting for approval; the approved version stays in use until you approve".
- **Findability report:** the UI shows, for example, "Findability check: 15 of 22 new or changed pages are found…" and lists the misses.
- **Hostile input, final head, single process (`ENGAGE_ROLE=all`, the worst case):**
  - Hostile robots.txt: the rule `/*a` repeated 20 times then `*b`, against a 60-character `/aaaa…` link. QA results are under "Hostile input results".
  - Hostile HTML: a 1.8 MB page of unclosed `<a href="` imported in about 2 s, with no stall.

### Hostile input results

| Run | Chat replies (200s) p95 / max | Server health ping p95 / max | Lead form save p95 / max |
|---|---|---|---|
| Pre-fix `fb31e8f`, during hostile robots crawl | max 60,002 ms (timed out) | max 60,000 ms (frozen) | max 60,001 ms (timed out) |
| Final `e4b8847`, before crawl | 1,241 to 1,304 / 1,304 ms | 2 to 3 / 9 ms | 28 / 28 ms |
| Final `e4b8847`, during hostile robots crawl | 1,265 to 1,310 / 1,378 ms | 2 / 7 to 10 ms | 16 / 19 ms (25 of 25 saved) |
| Final `e4b8847`, during hostile HTML import | 1,315 / 1,315 ms | 2 / 6 ms | 23 / 23 ms (16 of 16 saved) |

- On the pre-fix head the frozen process also ignored SIGTERM and kept a core busy until killed with SIGKILL.
- Some chat requests in the probe were refused with 429 ("You are sending messages faster than I can keep up with"). That is Engage's own per-visitor pacing reacting to the probe, not a delay. The figures above are for the replies that were served.

### Reader rate limit (429), release head `10fce30`

The fixture answered the reader with HTTP 429 for one page.

| Case | Wait between attempts | Result |
|---|---|---|
| Two 429s, no `Retry-After` | 10 s, 10 s | Page imported; job finished in 21 s |
| Two 429s, `Retry-After: 3` | 3 s, 3 s | Page imported; job finished in 6 s |
| 429 every time, `Retry-After: 1` | about 2 s | Gives up after 6 attempts; the page fails with "Website extraction is busy. Please try again shortly." The job offers Retry, which is correct because the failure is temporary |
| One 429, `Retry-After: 600` | 120 s (capped) | Page imported |

The requeue does not count as a page read. A 429 failure is retryable, while a refused page is not.

## Defects

### Raised in pass A (`a974b36`): all fixed and re-tested

| ID | Severity | Builder | Defect | Status |
|---|---|---|---|---|
| D1 | Major | W | Launcher drew "Chat" in white on any colour: #FFD400 1.43:1, #FFFFFF 1.00:1 | Fixed in `71f5718`, re-tested 32/32 |
| D2 | Moderate | W | Visitor bubble and Send button invisible on pale colours (1.05:1) | Fixed in `71f5718` |
| D3 | Minor | S | Screen-reader count kept saying "4 selected" after Clear or a bulk action | Fixed in `080c099` |
| D4 | Low | S | Rows hidden by a search stayed selected; Delete removed hidden rows | Fixed: hidden rows pruned |
| D5 | Low | S | Anchor survived Clear selection | Fixed |

### Raised in pass B (`6f6a802`, `fb31e8f`): all fixed and re-tested

| ID | Severity | Builder | Defect | Status |
|---|---|---|---|---|
| I-1 | Major | I | Canonical links never reached the importer (the reader returns text only), so `/services` and `/our-services` were stored twice | Fixed in `f6afb1d` (HTML request), re-tested |
| QA-2 (I-2) | Moderate | I | A website import with failed pages finished as "completed", so Retry was never offered | Fixed in `e4b8847`: partly failed with Retry; Retry re-reads only the failed pages |
| QA-3 (I-3) | Minor | I | A changed page awaiting approval was counted as "updated" | Fixed in `e4b8847`: "awaiting approval" wording |
| U-4 | Minor | U | A first invitation to another business's pending invitee was called a resend, and the audit said `resent:true` | Fixed in `806df92` |
| Cross-tenant replace | Major | U | Before U-1, one business could replace another business's pending invitation link by inviting the same email (found in code review on `fef5adf`; fixed by U-1 before QA could file it) | Verified fixed on `6f6a802` and `e4b8847` |

### Raised on `e4b8847`: fixed and re-tested on `10fce30`

| ID | Severity | Builder | Defect | Status |
|---|---|---|---|---|
| QA-F1 | Minor | I | A job whose only page was refused (private address) showed "Stopped" with a Retry button and `can_retry: true`; Retry did nothing | Fixed in `5a620b5`. On `10fce30`: no Retry button, `can_retry: false`, a forced retry request leaves the job failed and makes no reader request |

### Open on the release head `10fce30`

None.

## Dev spot-checks (cannot be proven here)

1. **r.jina.ai with `X-Return-Format: html`.** Confirm on Dev that `POST https://r.jina.ai/` with `Accept: application/json` and `X-Return-Format: html` returns `data.content` as the page's full HTML, including `<head>`, so canonical de-duplication works on real sites. Also confirm that `data.url` reports the address after redirects.
2. **Reader request volume.** Since `f6afb1d`, every imported page costs two reader requests (text and HTML). Example: 24 text and 10 HTML requests for 12 pages, plus robots.txt and the sitemap. Watch for 429s on the shared key; the new 429 requeue (up to 5 times) should absorb them.
3. **SQL Server behaviour.** Check the `website-pages:<ws>` lock, the user-list lock (U-3) and a crawl running beside lead forms and bookings.
4. **Uploaded logo live refresh** on an https `PUBLIC_ORIGIN`.
5. **Google sign-in with an expired or withdrawn invitation.** Code review shows `invitationBlock` is checked in the OAuth callback; it was not exercised here.

## Release notes and help

- **Launcher fix needs a re-copy.** The launcher's colour logic lives in the embed code each customer copies into their own website. Sites that copied the code before `71f5718` keep the white label until they copy the code again. The help already explains that code copied before 09/12/2026 keeps the old colour behaviour. The release notes should tell affected customers.
- **Process:** none of the builder commits inspected in pass A carried a `YYYY.MM.DDv0.N` version and tag as `docs/COMMIT_VERSIONS.md` requires. Check the final merge before release.

## Evidence and method

- **Speed:** the repository's own scripts (`latency-bench.ts`, `bench-typed-path.ts`, `measure-instant-latency.ts`, `measure-instant-hits.ts`). Three runs each, and on the final head three alternating base/build pairs. Nothing else ran on the machine during speed runs.
- **Browser:** the pre-installed Chromium through Playwright. Screenshots and logs are in the QA session's scratchpad, not committed.
- **QA harnesses, kept outside the repository and not committed:**
  - Two-customer and website-import environments built on `scripts/e2e-booking-seed.ts`.
  - The fixture extraction service and DNS hook.
  - The 8-sector persona snapshot.
  - The hostile-input probe.
- **No credentials** were used or printed. All data was synthetic; test addresses used `.invalid` domains.
