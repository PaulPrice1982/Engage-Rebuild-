# Accessibility fixes for RC2 as a tested patch series

Made by replaying the accessibility commits from `claude/v07-fix-a11y` onto `origin/claude/v07-rc2` at `12da56a`
(conflicts resolved, Visio-only parts left out), then exported with `git format-patch --binary`.

Apply on RC2:

    git am --keep-cr --3way docs/reviews/a11y-rc2-series/*.patch

`--keep-cr` is required: several files are CRLF.

Checked on 12da56a with the series applied (Node 22): eslint clean, tsc clean, `node scripts/test-workflows.mjs` exit 0,
supply-chain secrets PASS, `node --import tsx scripts/e2e-a11y.mjs` 23 passed 0 failed, full server suite 1165 tests,
1165 pass, 0 fail, 0 cancelled. Applying the series to 12da56a gives exactly the tested tree.

| Patch | From commit | Covers |
|---|---|---|
| 0001 | 691b80e | H1, H2, H3, H4, M1, M2, M3, M5, L1 (BdCallbackForm resolved onto RC2's manual-booking form) |
| 0002 | bb359c9 | M4, chat text sizes, H5 focus CSS hook, customer-ui checks, help (website-embed, visitor-memory). Visio designer parts and the e2e-voice test change left out |
| 0003 | 383d81c | Focus on first open; `scripts/e2e-a11y.mjs` |
| 0004 | 4d0f1c3 | L4, L5, L6 (the line-ending-only changes to three other files left out) |
| 0005 | 70a91fc | L2 (help: one sentence added to RC2's navigation article) |
| 0006 | c2b8a30 | L7 |
| 0007 | a08f638 | L8 |
| 0008 | new | H5, H6, M6 on RC2's older Conversation Web designer, with 8 spec31 checks and help |
