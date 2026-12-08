# Accessibility L2, L7 and L8 for RC2 as a tested patch series

RC2 (`claude/v07-rc2`) already holds the rest of the accessibility work: this branch was merged into it at
`28353ea` as `eb44dc3`. These three patches are the only accessibility commits made after that, replayed onto
`eb44dc3` and exported with `git format-patch --binary`.

Apply on RC2 at `eb44dc3` (or later, with three-way merging):

    git am --keep-cr --3way docs/reviews/a11y-rc2-series/*.patch

`--keep-cr` is required: several files are CRLF.

Checked on `eb44dc3` with the series applied (Node 22, the version in this container): eslint clean, tsc clean,
`node scripts/test-workflows.mjs` exit 0, supply-chain secrets PASS, `node --import tsx scripts/e2e-a11y.mjs` 23 passed
0 failed in Chromium, full server suite 1212 tests, 1212 pass, 0 fail, 0 cancelled. Applying the series to `eb44dc3`
gives exactly the tested tree.

| Patch | From commit | Covers |
|---|---|---|
| 0001 | 70a91fc | L2: phone section menu fades at the edge with more sections and keeps the current one in view (help: navigation) |
| 0002 | c2b8a30 | L7: 20px row checkboxes on touch screens, 24px (32px on touch) info dismiss button |
| 0003 | a08f638 | L8: the chat's holding line is no longer a live region nested inside the conversation log |

Alternatively, merging `claude/v07-fix-a11y` into RC2 brings the same three changes plus this folder: the branch
already contains `eb44dc3`.
