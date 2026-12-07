# SQL Server schema: the rule

Production runs **only** `database/001-initial.sql`. It is generated from `server/schemas/*.jsonc` (plus `server/runtime/schema-indexes.mjs`) by `scripts/generate-schema.mjs`. The numbered migrations from `002` run **only on Dev**, through the reviewed installer (`server/runtime/apply-dev-schema.ts`). The SQLite tests create their own tables, so they cannot notice a table or index that production lacks.

So a schema file or migration on its own never reaches production. That is how `SellerProfile` (018) shipped with every seller-profile call failing on SQL Server with "Invalid object name".

## Adding a table or an index

Every new table or index needs all four of these, in the same change:

1. **The definition.** A table is a `server/schemas/<Name>.jsonc` file. An index on an existing table is an entry in `SCHEMA_INDEXES` in `server/runtime/schema-indexes.mjs`.
2. **A regenerated 001.** Run `node scripts/generate-schema.mjs`. Never edit `database/001-initial.sql` by hand.
3. **An updated `deploy/dev-schema-review.json`.** Set `sourceSchemaSha256` to the new 001's hash and add the same hash to `compatibleInstalledSchemas`, with a description and the date. Earlier entries stay.
4. **A numbered migration for Dev.** Add `database/NNN-<name>.sql` with a rollback in `database/rollback/`. List it in **number order** in both `REVIEWED_MIGRATIONS` (`server/runtime/dev-schema-review.mjs`) and the `migrations` array of `deploy/dev-schema-review.json`, because the two lists are matched by position. Add it to the package and receipt lists in `deploy/Apply-Dev-Voice.ps1`. For an index, its batches must match the generated 001 word for word, one guarded statement per batch.

## Commands

```sh
node scripts/generate-schema.mjs
node -e "import('./server/runtime/dev-schema-review.mjs').then(m=>console.log(m.schemaHash(require('fs').readFileSync('database/001-initial.sql','utf8'))))"
node -e "import('./server/runtime/dev-schema-review.mjs').then(m=>console.log(m.schemaHash(require('fs').readFileSync('database/NNN-name.sql','utf8'))))"
node --import tsx --test tests/sql/dev-upgrade.test.ts
pnpm test
```

- The first command regenerates 001. It writes CRLF line endings, as committed.
- The second prints the value for `sourceSchemaSha256` and the new `compatibleInstalledSchemas` entry.
- The third prints the new migration's `sha256` for its manifest entry.
- The fourth runs the guards. Without SQL Server they check 001 and the manifest. In CI's SQL Server job (`SQL_TEST=true`) they also apply every reviewed migration twice, then run 001 twice as production does.
- The checksum ignores line endings, so CRLF and LF give the same hash.

## What the guards in `tests/sql/dev-upgrade.test.ts` stop

- A schema in `server/schemas` with no table in 001.
- A table in a reviewed Dev migration that is missing from 001.
- A 001 that is not exactly what the generator writes today.
- A manifest `sourceSchemaSha256` that does not match 001, or a fresh 001 that is not a compatible baseline.
- Migrations listed out of number order, or a manifest and `REVIEWED_MIGRATIONS` that disagree.
- A reviewed index missing from 001, or a 001 index batch that differs from its migration or is unguarded.

## How the indexes run

001 ends with a `-- engage:index-batches` marker. Everything before it creates tables and runs in one transaction, as before. Each batch after the marker is one guarded statement (`IF NOT EXISTS` / `COL_LENGTH ... IS NULL`). `deploy/Update-Application-Backends.ps1` and `pnpm db:migrate` run each of those batches in its own transaction, after the table transaction commits. An index build on a busy table therefore holds locks only for that one statement. If a run fails part-way, the next run skips what is already built.

On Dev, `apply-dev-schema.ts` runs an index-only migration (such as 022) the same way, one short transaction per batch, and stops if any reviewed index is still missing afterwards. On Standard edition, index builds are offline: run updates that add an index to `Message`, `Conversation` or `AgentUsage` in a quiet window. `docs/SCALING.md` covers timing and online builds.

## For branches that merge after this

Migration 024 (`IX_ProcessLease_name`, from claude/v07-fix-limits) is already merged here and in 001. A later branch may add 025 or above. Keep the number order in both lists. The RC2 assembler re-runs `node scripts/generate-schema.mjs` after the final merge and updates `deploy/dev-schema-review.json` as in step 3. The guards fail until both are done.
