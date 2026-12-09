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

Migration 024 (`IX_ProcessLease_name`, from claude/v07-fix-limits) is already merged on claude/v07-fix-sql and is in 001. The order is 002, 003, 004, 005, 007, 010, 011, 012, 013, 014, 015, 016, 018, 022, 024 in each of these places:

- `REVIEWED_MIGRATIONS` in `server/runtime/dev-schema-review.mjs`: 024 is the last entry, `{file:'database/024-voice-capacity.sql',lock:'voice-capacity-v1',tables:[],indexOn:['ProcessLease'],indexes:['IX_ProcessLease_name']}`.
- The `migrations` array in `deploy/dev-schema-review.json`: the last entry is `database/024-voice-capacity.sql`, with `"tables": []`, `"indexOn": ["ProcessLease"]` and its `sha256`.
- `deploy/Apply-Dev-Voice.ps1`: `'database\024-voice-capacity.sql'` after `'database\022-scale-indexes.sql'` in the package list, and `'024-voice-capacity'` after `'022-scale-indexes'` in the receipt list.
- `SCHEMA_INDEXES` in `server/runtime/schema-indexes.mjs`: the `IX_ProcessLease_name` entry (`migration:'database/024-voice-capacity.sql'`), so 001 carries it.
- The test inputs in `tests/server/dev-schema-review.test.ts` and `tests/sql/dev-upgrade.test.ts`.

Migration 025 (`CatalogueItem`, the listings catalogue, from feat/catalogue) follows 024 in every list above: `{file:'database/025-catalogue.sql',lock:'catalogue-schema-v1',tables:['CatalogueItem']}` in `REVIEWED_MIGRATIONS`, its manifest entry with `"tables": ["CatalogueItem"]`, and `'database\025-catalogue.sql'` and `'025-catalogue'` in `deploy/Apply-Dev-Voice.ps1`. The table is in 001.

If a merge brings 024 or 025 in a second time, or brings another 025 or anything above, keep one entry per file in number order everywhere listed above. Then run the commands above: regenerate 001, put the new hash in `sourceSchemaSha256` and `compatibleInstalledSchemas` (step 3), and run the guard tests. The RC2 assembler does exactly this after the final merge. The guards fail until it is done.
