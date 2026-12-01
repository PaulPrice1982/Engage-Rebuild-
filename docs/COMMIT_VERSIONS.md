# Commit versions and descriptions

Every commit needs a unique `YYYY.MM.DDv0.N` version based on its committer date in Europe/London. Fetch all branches and tags first. Run `node scripts/commit-version.mjs --next` immediately before committing; coordinate concurrent writers to avoid duplicate numbers. Historical labels are immutable; do not renumber existing tags.

Start the subject with that version and a concrete description. Include detailed `Summary:`, `Changes:` and `Validation:` sections. Explain bugs fixed, improvements, affected workflows, help changes, test results and remaining limits. Distinguish actual validation from unrun checks. Historical descriptions preserve evidence available at the time and must not invent successful test runs.

Write the message to a UTF-8 temporary file outside the repository. Use `git commit -F <file>`, then `git tag -a <version> -F <file>`. Run `node scripts/commit-version.mjs` and push the branch and tag together using `git push --atomic origin HEAD:refs/heads/<branch> refs/tags/<version>`. Never copy historical skip-CI markers into new work. Do not force-push ordinary new changes.

CI requires complete history, a matching version tag, the UK commit date and detailed notes. Static packages carry the commit version, so deploying again keeps its number and rolling back shows the older version. Gaps between installed versions are expected. Legacy packages retain the publication counter fallback.

The authorised historical rewrite is recorded in VERSION_HISTORY.md. Preserve the recovery bundle. Before using another clone, preserve its unpushed work, fetch the rewritten history and realign deliberately; a normal pull can reconnect obsolete history. The rewrite changed hashes, not historical application file contents.
