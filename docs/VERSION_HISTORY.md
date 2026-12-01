# Historical commit versions

All 55 historical commits were relabelled on 19 November 2026 with explicit authorisation. Every file tree was verified identical. Messages and ancestry changed commit hashes. One original signature was invalidated and removed. Historical skip-CI markers prevented application deployments during the rewrite.

Recovery bundle: `../Recover/Engage-history-before-version-relabel-20261119.bundle`. Back up and realign other clones before pushing; do not merge the old history back.

## 2026.11.10v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/a02cb185d66198792270438bada76598ec1e12bf)

Original: `8f0e635ee7b3d9c9c7f86351a30fb67e24d88441`

2026.11.10v0.1 Initial commit

Summary
Create the repository README as the starting point for Engage source history.

Changes, fixes and improvements
- This baseline contains documentation only; it does not introduce an application runtime, database or deployment.

Scope
1 file changed, 1 insertion(+)
- README.md

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 8f0e635ee7b3d9c9c7f86351a30fb67e24d88441
Original committer date: 2026-11-10T16:24:34Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.10v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/a3c2c5c5d766e606af43595082ad922be05469fd)

Original: `2e3cb2204f5ad9ad8b8b89133bf3ea7765855947`

2026.11.10v0.2 Migrate Detent Engage to IIS frontend and SQL Server backend

Summary
Replace the initial README-only repository with the standalone Engage application and its retained migration reference UI.

Changes, fixes and improvements
- Serve the React frontend through IIS and run the migrated API workflows in a Node service backed by SQL Server.
- Add schema generation, migration/bootstrap scripts, tenant-scoped storage, authentication and the original knowledge, enquiry and calendar workflows.
- Provide environment examples, packaging/deployment instructions and a repeatable frozen dependency setup.
- Introduce server, workflow, guardrail and SQL integration coverage so the migrated routes can be checked independently of the former hosting platform.

Scope
306 files changed, 28220 insertions(+), 1 deletion(-)
- .env.example
- .github/workflows/build.yml
- .gitignore
- AGENTS.md
- CLAUDE.md
- README.md
- components.json
- database/001-initial.sql
- deploy/EngageService.xml
- deploy/Install-IIS.ps1
- deploy/Start-Engage.ps1
- docs/ARCHITECTURE.md
- docs/IIS-DEPLOYMENT.md
- docs/MIGRATION.md
- eslint.config.js
- index.html
- jsconfig.json
- migration/reference-ui/components/MfaFlow.jsx
- migration/reference-ui/components/MfaManage.jsx
- migration/reference-ui/components/MfaMethodSetup.jsx
- migration/reference-ui/components/MfaParts.jsx
- migration/reference-ui/lib/authMfa.js
- 283 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/admin-password.mjs, tests/ai.mjs, tests/auth.mjs, tests/bd-storyboard.mjs, tests/bd-workflow.mjs, tests/browser-website.mjs, tests/customers.mjs, tests/embed.mjs, tests/engage-improvements.mjs, tests/guardrails.mjs, tests/pilot.mjs, tests/server/runtime.test.ts, tests/sql/integration.test.ts, tests/users.mjs, tests/voice.mjs, tests/website.ts.
- Regression scenario: A01 known need and intended use are skipped.
- Regression scenario: A03 direct booking bypasses optional questions.
- Regression scenario: A04 callback refusal does not satisfy yes condition.
- Regression scenario: Publication rejects cyclic references.
- Regression scenario: Qualified needs relevant evidence and contact.
- Regression scenario: Budget is disabled by default.
- Regression scenario: Summer availability uses the host local zone.
- Regression scenario: Busy periods and buffers remove conflicting slots.
- Regression scenario: Closed dates remove availability.
- Regression scenario: SQL injection values remain parameters.
- Regression scenario: SQL filter identifiers and operators are allowlisted.
- Regression scenario: numeric sorting and filters use numeric SQL conversion.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

Original recorded notes
Preserve the React UI and TypeScript workflows, replace Base44 services with an independent Node API and transactional SQL storage, and include IIS deployment, data import, regression tests and SQL Server CI.

History relabel
Original commit: 2e3cb2204f5ad9ad8b8b89133bf3ea7765855947
Original committer date: 2026-11-10T17:16:04Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.10v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/b4159610f663a0c18a0eafdad90db0564f4390b2)

Original: `72159201d3aedcd109dd4f198003749edf7f5253`

2026.11.10v0.3 Fix SQL metadata column collisions and migrate atomically

Summary
Exclude metadata fields already supplied by the common SQL table definition when generating entity property columns.

Changes, fixes and improvements
- Remove the duplicate metadata/property column from the generated initial schema.
- Execute the migration as an atomic operation so a schema failure does not leave a partially applied database.
- Add a regression check for duplicate generated SQL columns.

Scope
4 files changed, 7 insertions(+), 4 deletions(-)
- database/001-initial.sql
- scripts/generate-schema.mjs
- scripts/migrate.ts
- tests/server/runtime.test.ts

Validation
- Coverage added or updated in: tests/server/runtime.test.ts.
- Regression scenario: generated SQL has no duplicate metadata/property columns.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 72159201d3aedcd109dd4f198003749edf7f5253
Original committer date: 2026-11-10T17:18:45Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.10v0.4

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/c7547da32053de51b9b68af5d57fe7e92db39607)

Original: `d2540b936e367e83f83719df4efb10f1105d88ae`

2026.11.10v0.4 Avoid duplicate ID ordering in SQL pagination

Summary
Keep pagination deterministic by adding an ID tie-breaker only when the requested ordering does not already include ID.

Changes, fixes and improvements
- Pass ordering through the shared SQL compiler instead of constructing a second ID ordering in storage.
- Cover direct ID sorts and ordinary field sorts to prevent duplicate ORDER BY entries.

Scope
3 files changed, 7 insertions(+), 3 deletions(-)
- server/runtime/sql-filter.ts
- server/runtime/store.ts
- tests/server/runtime.test.ts

Validation
- Coverage added or updated in: tests/server/runtime.test.ts.
- Regression scenario: pagination adds a unique ID tiebreaker without duplicating ID sorts.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: d2540b936e367e83f83719df4efb10f1105d88ae
Original committer date: 2026-11-10T17:21:20Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.10v0.5

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/b7971c009dd56d1f9b6ad955986c6b0b3c5f467f)

Original: `eaaefd1a83ce488c3e993a3114c745559967fe81`

2026.11.10v0.5 Queue parallel workflow queries on each SQL transaction connection

Summary
Queue queries that share one SQL transaction connection instead of attempting parallel commands on that connection.

Changes, fixes and improvements
- Preserve each transaction's execution order while allowing callers to request workflow operations concurrently.
- Adjust the real-SQL integration scenario to exercise the transaction-backed runtime.

Scope
2 files changed, 4 insertions(+), 3 deletions(-)
- server/runtime/store.ts
- tests/sql/integration.test.ts

Validation
- Coverage added or updated in: tests/sql/integration.test.ts.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: eaaefd1a83ce488c3e993a3114c745559967fe81
Original committer date: 2026-11-10T17:22:24Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/8ded1bc87a23823f15cd29af46920cd393aec8d5)

Original: `c1a77db5b5e8230d90ead2c6a5f7e64409c2432e`

2026.11.11v0.1 Deploy tested static frontend to existing IIS site

Summary
Package the built frontend separately from the backend and private configuration.

Changes, fixes and improvements
- Add a Windows deployment job that copies the verified static artifact into the existing IIS site.
- Create a backup of the current static files before replacing them and check the served release afterwards.
- Supply IIS SPA routing and deployment safeguards without creating a new customer site.

Scope
4 files changed, 114 insertions(+)
- .github/workflows/build.yml
- deploy/Deploy-Static.ps1
- deploy/static.web.config
- scripts/package-static.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: c1a77db5b5e8230d90ead2c6a5f7e64409c2432e
Original committer date: 2026-11-11T11:26:55Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/b96764c1600df725677e59f44149f51865ec3489)

Original: `9307a025bc3671f2c300f3d6104d4bb6083780a6`

2026.11.11v0.2 Prepare SQL-backed services and preserve API routing on frontend deploys

Summary
Stage SQL-backed Node services and provide the backend initialization/Windows service installation tools.

Changes, fixes and improvements
- Keep the API routing configuration when publishing a new frontend, so a static deployment cannot silently discard an installed backend.
- Initialize application data and runtime settings through the dedicated setup script.
- Extend the workflow artifact preparation to include the backend setup package.

Scope
4 files changed, 355 insertions(+)
- .github/workflows/build.yml
- deploy/Deploy-Static.ps1
- deploy/Install-Application-Backends.ps1
- scripts/initialize-backend.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 9307a025bc3671f2c300f3d6104d4bb6083780a6
Original committer date: 2026-11-11T12:40:02Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/ff22e1a66a9d88a5bc4dd4b9c78c8cb65318c282)

Original: `c92a5af1d4e734ad0a1a45d1a2a0f5c9ae06fb05`

2026.11.11v0.3 Check IIS locally over HTTPS and preserve partially configured APIs

Summary
Verify the IIS site locally over HTTPS using its intended hostname and TLS identity rather than relying on an external loopback route.

Changes, fixes and improvements
- Retain API proxy handling when a backend has been only partially configured.
- Bundle the local IIS check with the static package and use it during deployment health checks.
- Improve recovery from partially completed installation without claiming a working API prematurely.

Scope
4 files changed, 68 insertions(+), 5 deletions(-)
- deploy/Deploy-Static.ps1
- deploy/Install-Application-Backends.ps1
- scripts/check-local-iis.mjs
- scripts/package-static.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: c92a5af1d4e734ad0a1a45d1a2a0f5c9ae06fb05
Original committer date: 2026-11-11T13:07:33Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.4

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/6ed2c1b17f7a55c660b63e7e3cbda4cb319e7001)

Original: `b4fe2fd7905d50baab197b0e2ef0e01bd3a25076`

2026.11.11v0.4 Add administrator SMTP settings with encrypted credentials and test email

Summary
Add a super-admin SMTP settings screen and server endpoint for the Engage application.

Changes, fixes and improvements
- Persist email settings with encrypted credentials and keep provider authentication details out of returned errors.
- Route application email through the configured SMTP adapter and expose an explicitly requested test-email action.
- Add backend update tooling so the new server email configuration can be installed with the application.

Scope
11 files changed, 355 insertions(+), 19 deletions(-)
- .github/workflows/build.yml
- deploy/Update-Application-Backends.ps1
- server/functions/smtpAdmin/entry.ts
- server/runtime/integrations.ts
- server/runtime/smtp.ts
- server/smtp-admin.mjs
- server/smtp-settings.mjs
- src/App.jsx
- src/components/ConsoleLayout.jsx
- src/pages/SmtpSettings.jsx
- tests/server/smtp-settings.test.ts

Validation
- Coverage added or updated in: tests/server/smtp-settings.test.ts.
- Regression scenario: SMTP provider errors never expose authentication details.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: b4fe2fd7905d50baab197b0e2ef0e01bd3a25076
Original committer date: 2026-11-11T13:38:59Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.5

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/e7675d641c76bbe7b4e536f6a6c88e4e0f46d925)

Original: `af1790d180174f8e97e23143990899545804229a`

2026.11.11v0.5 Separate Dev and Live sites, databases and branch deployments

Summary
Separate Dev and Live application folders, websites, databases and branch deployment targets.

Changes, fixes and improvements
- Add configuration tooling that prepares the environment-specific SQL/runtime and IIS settings.
- Select the intended environment in the build and deployment workflow rather than treating all branches as one site.
- Keep health checks and frontend routing consistent with the selected environment.

Scope
8 files changed, 231 insertions(+), 50 deletions(-)
- .github/workflows/build.yml
- deploy/Configure-Dev-Live.ps1
- deploy/Deploy-Static.ps1
- deploy/Install-Application-Backends.ps1
- deploy/Update-Application-Backends.ps1
- scripts/check-local-iis.mjs
- scripts/initialize-backend.mjs
- src/App.jsx

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: af1790d180174f8e97e23143990899545804229a
Original committer date: 2026-11-11T13:54:35Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.6

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/bb54bbd64075d9e6420bfa03b14cb916dadede68)

Original: `4a8c4e626389aacb363d3dfd4c7d83a42b736e03`

2026.11.11v0.6 Verify database backups before renaming and start Dev sites

Summary
Verify the SQL backup before renaming an existing database during environment configuration.

Changes, fixes and improvements
- Start the configured Dev IIS sites after setup so successful configuration also makes the intended Dev websites available.
- Retain the existing database/configuration workflow while strengthening its recovery and completion checks.

Scope
1 file changed, 3 insertions(+)
- deploy/Configure-Dev-Live.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 4a8c4e626389aacb363d3dfd4c7d83a42b736e03
Original committer date: 2026-11-11T13:57:09Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.7

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/79be9f0eab810372600a5f6c42d76105654fcc26)

Original: `02d43162ee7b1eabc45762c0c4d614d460b112f4`

2026.11.11v0.7 Use supported SQL connection keywords in PowerShell migration

Summary
Use supported SQL connection-string keywords in the PowerShell environment migration helper.

Changes, fixes and improvements
- Correct the administrative and application connection construction without changing the intended database separation.
- Keep credential entry in the existing secure setup flow rather than embedding credentials in source.

Scope
1 file changed, 4 insertions(+), 4 deletions(-)
- deploy/Configure-Dev-Live.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 02d43162ee7b1eabc45762c0c4d614d460b112f4
Original committer date: 2026-11-11T14:04:16Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.8

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/1de2aa30cbd22317293860bfa86a5f14cf215c04)

Original: `d43f69b98dc34010c45f3d06f0b5c65249bb81cc`

2026.11.11v0.8 Repair service runtime access and register environment HTTPS certificates after SNI

Summary
Repair Windows service access to the installed runtime and application directories.

Changes, fixes and improvements
- Register the environment HTTPS certificate after configuring the SNI binding, in the order required by IIS.
- Apply the runtime-access repair in installation and backend-update paths.
- Keep environment-specific service and site setup consistent when resuming deployment.

Scope
3 files changed, 39 insertions(+), 6 deletions(-)
- deploy/Configure-Dev-Live.ps1
- deploy/Install-Application-Backends.ps1
- deploy/Update-Application-Backends.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: d43f69b98dc34010c45f3d06f0b5c65249bb81cc
Original committer date: 2026-11-11T15:04:48Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.9

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/356abb14d7ffdb6713e26bb256787c64d7f0b60d)

Original: `64c1526e4716114ca6a33076412ef4db2fa2a750`

2026.11.11v0.9 Discover IIS certificates in Personal and WebHosting stores and bind from the selected store

Summary
Look for usable IIS certificates in both the Personal and WebHosting certificate stores.

Changes, fixes and improvements
- Remember which store supplied the selected certificate and bind IIS from that store.
- Avoid assuming every valid certificate is installed in the default Personal store.

Scope
1 file changed, 20 insertions(+), 8 deletions(-)
- deploy/Configure-Dev-Live.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 64c1526e4716114ca6a33076412ef4db2fa2a750
Original committer date: 2026-11-11T15:16:48Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.10

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/0a67403e2da07a8f1df364bdd63ad43acfcdc168)

Original: `f6842bf2fdeaff15e71cd84b471df82bb95607b3`

2026.11.11v0.10 Resume configured IIS sites without rewriting SNI or committing redundant SSL changes

Summary
Allow already configured IIS sites to be resumed rather than rebuilding their HTTPS/SNI configuration unnecessarily.

Changes, fixes and improvements
- Preserve existing SNI values when the target binding is already correct.
- Skip redundant SSL configuration writes that can fail or disturb a working certificate binding.

Scope
1 file changed, 26 insertions(+), 9 deletions(-)
- deploy/Configure-Dev-Live.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: f6842bf2fdeaff15e71cd84b471df82bb95607b3
Original committer date: 2026-11-11T15:29:41Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.11

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/4de2d413258c8c2f7de1b2e88b7b28ddf0dd8a3f)

Original: `9ef7e8c7b720a6820ba5a752f25d208491bc40f5`

2026.11.11v0.11 Validate and reprompt for administrator passwords without aborting backend setup

Summary
Validate administrator password input in the backend installer before using it.

Changes, fixes and improvements
- Reprompt when the entered value is missing or invalid instead of aborting the entire setup flow.
- Keep the password in the existing secure prompt/connection path and out of committed configuration.

Scope
1 file changed, 15 insertions(+), 1 deletion(-)
- deploy/Install-Application-Backends.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 9ef7e8c7b720a6820ba5a752f25d208491bc40f5
Original committer date: 2026-11-11T16:42:22Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.12

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/118ea45584df2853e46b7d2fe720a0b15c65fb92)

Original: `e2838bd177ce5dcd52d89df2d352044b5a9a38e0`

2026.11.11v0.12 Manage Engage's shared OpenAI API key securely from the administrator integration screen

Summary
Add a super-admin action for replacing the shared OpenAI integration key from the application UI.

Changes, fixes and improvements
- Store the key encrypted, restore it on startup and switch runtime callers only after successful persistence.
- Reject invalid replacements and retain the working key when storage or validation fails.
- Redact submitted secrets from errors and cover unauthorized, disabled and overlapping replacement requests.
- Document the server configuration and add isolated runtime coverage for key administration.

Scope
10 files changed, 321 insertions(+), 38 deletions(-)
- .github/workflows/build.yml
- docs/IIS-DEPLOYMENT.md
- server/app.ts
- server/functions/getAIIntegrationStatus/entry.ts
- server/functions/saveOpenAIKey/entry.ts
- server/openai-key-settings.mjs
- server/runtime/openai-key.ts
- src/pages/AdminIntegrations.jsx
- tests/local/standalone.test.ts
- tests/server/openai-key-settings.test.ts

Validation
- Coverage added or updated in: tests/local/standalone.test.ts, tests/server/openai-key-settings.test.ts.
- Regression scenario: standalone SQLite workflows and offline HTTP preview.
- Regression scenario: OpenAI key is encrypted, restored at startup, and immediately rotated across callers.
- Regression scenario: tampered settings fail closed without echoing the key; a replacement repairs them.
- Regression scenario: invalid keys and failed persistence never replace the working runtime key.
- Regression scenario: overlapping key replacements retain the last completed requested value.
- Regression scenario: anonymous, ordinary, and disabled accounts cannot save a shared OpenAI key.
- Regression scenario: unexpected storage errors never reveal the submitted API key.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: e2838bd177ce5dcd52d89df2d352044b5a9a38e0
Original committer date: 2026-11-11T17:25:04Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.11v0.13

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/9a67702cd96a8447043925b32ef93b47ddef19f6)

Original: `021a32fcd9627dd1968c58a274cad8adc844fc81`

2026.11.11v0.13 Exercise OpenAI key management in the production SQL integration suite

Summary
Move OpenAI key-management verification into the production SQL integration suite.

Changes, fixes and improvements
- Exercise the encrypted storage and runtime replacement path against the real SQL-backed application adapter.
- Remove the temporary standalone SQLite test harness and its workflow step.
- Keep the production server entry point free of the temporary test-only integration path.

Scope
4 files changed, 56 insertions(+), 99 deletions(-)
- .github/workflows/build.yml
- server/app.ts
- tests/local/standalone.test.ts
- tests/sql/integration.test.ts

Validation
- Coverage added or updated in: tests/local/standalone.test.ts, tests/sql/integration.test.ts.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 021a32fcd9627dd1968c58a274cad8adc844fc81
Original committer date: 2026-11-11T17:28:52Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.12v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/ee10723fd80bdaa815a07a63ebcb0a6696dc871b)

Original: `fccc40f8c6b9f7300ec1b1dd8f04af7f3c964206`

2026.11.12v0.1 Add Anthropic integration and tenant Claude model assignments

Summary
Add a centrally managed Anthropic integration alongside OpenAI.

Changes, fixes and improvements
- Persist and restore the shared Anthropic key securely and protect replacement operations with super-admin authorization.
- Allow per-tenant answer-provider and supported Claude model selection while retaining the shared voice configuration.
- Extend provider/model validation, integration status, navigation and deployment documentation.
- Cover key rotation, invalid persistence, unauthorized access and secret-redaction scenarios.

Scope
16 files changed, 295 insertions(+), 21 deletions(-)
- .env.example
- docs/IIS-DEPLOYMENT.md
- server/anthropic-key-settings.mjs
- server/app.ts
- server/functions/configureTenantAI/entry.ts
- server/functions/getAIIntegrationStatus/entry.ts
- server/functions/saveAnthropicKey/entry.ts
- server/runtime/anthropic-key.ts
- server/schemas/Workspace.jsonc
- server/shared/ai.ts
- src/App.jsx
- src/components/ConsoleLayout.jsx
- src/components/admin/TenantAISettings.jsx
- src/pages/AdminIntegrations.jsx
- tests/ai.mjs
- tests/server/anthropic-key-settings.test.ts

Validation
- Coverage added or updated in: tests/ai.mjs, tests/server/anthropic-key-settings.test.ts.
- Regression scenario: Anthropic key is encrypted, restored at startup, and immediately rotated across callers.
- Regression scenario: tampered settings fail closed without echoing the key; a replacement repairs them.
- Regression scenario: invalid keys and failed persistence never replace the working runtime key.
- Regression scenario: overlapping key replacements retain the last completed requested value.
- Regression scenario: anonymous, ordinary, and disabled accounts cannot save a shared Anthropic key.
- Regression scenario: unexpected storage errors never reveal the submitted API key.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: fccc40f8c6b9f7300ec1b1dd8f04af7f3c964206
Original committer date: 2026-11-12T13:11:02Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.16v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/d3b16c4fe5e7c1a2b542c73b7c418704eb59c132)

Original: `51954a9964f33ae28139ecf4b290e51b51bfba73`

2026.11.16v0.1 Add versioned callback settings, tenant CRM and Google/Outlook reservations

Summary
Introduce draft and published callback configurations with typed extra questions and privacy wording.

Changes, fixes and improvements
- Add tenant-scoped contacts, callback requests and activity history, plus a CRM view for follow-up.
- Connect Google and Outlook availability and reservation operations to reviewed callback submissions.
- Use idempotency keys, capacity holds and reconciliation to avoid duplicate events after concurrent or lost responses.
- Keep scheduling, confirmation and cancellation tied to verified provider results and add recovery tooling.

Scope
37 files changed, 1124 insertions(+), 140 deletions(-)
- .github/workflows/build.yml
- database/001-initial.sql
- deploy/Update-Application-Backends.ps1
- docs/callback-development.md
- scripts/generate-schema.mjs
- scripts/recover-callbacks.ts
- scripts/test-workflows.mjs
- server/app.ts
- server/functions/chatWithAgent/entry.ts
- server/functions/manageCallbacks/entry.ts
- server/functions/resumeConversation/entry.ts
- server/runtime/oauth.ts
- server/schemas/CallbackActivity.jsonc
- server/schemas/CallbackConfig.jsonc
- server/schemas/CallbackRequest.jsonc
- server/schemas/Contact.jsonc
- server/shared/callback-calendar.ts
- server/shared/callback-config.ts
- server/shared/callback-schema.ts
- server/shared/callback-service.ts
- src/components/WorkspaceConsole.jsx
- src/components/agent/AgentPlayground.jsx
- 15 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/engage-improvements.mjs, tests/guardrails.mjs, tests/server/callback-access.test.ts, tests/server/callback-schema.test.ts, tests/server/callback-workflow.test.ts, tests/sql/integration.test.ts, tests/ui-baseline.mjs.
- Regression scenario: callback API enforces tenant, role, origin, session, expiry and revocation boundaries.
- Regression scenario: callback schema bounds fields, choices and earlier-field conditions.
- Regression scenario: answers remain typed, enforce validation, and discard hidden or unknown fields.
- Regression scenario: contacts require both normalized email and an international callback number.
- Regression scenario: callback slots respect working hours, notice, busy periods, buffers and DST.
- Regression scenario: simultaneous retries create one contact, one request and one provider reservation.
- Regression scenario: holds prevent competing requests from reserving the same host time.
- Regression scenario: lost provider response retains its hold and recovery finds the original event.
- Regression scenario: provider success followed by failed CRM finalization cannot produce false confirmation.
- Regression scenario: changed slots, expired offers, invalid input and missing consent never create reservations.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

Original recorded notes
Add typed website questions, explicit visitor review, contact-linked callback requests, live availability, durable holds and bounded reconciliation. Keep frontend staging gated until the callback SQL schema and backend are ready. Preserve existing qualification and preview workflows.

History relabel
Original commit: 51954a9964f33ae28139ecf4b290e51b51bfba73
Original committer date: 2026-11-16T12:29:50Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.16v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/257623e30ea13663a6bad634e223837310f5849c)

Original: `ef65c897e6f95827e9b073a13cbee6ff3397f1e0`

2026.11.16v0.2 Clarify callback scheduling and advanced qualification settings

Summary
Clarify that published callback configuration controls real provider, duration and availability settings.

Changes, fixes and improvements
- Separate advanced qualification wording from the live scheduling configuration in the enquiry setup UI.
- Remove or revise misleading handover guidance that implied legacy fields directly changed calendar behaviour.

Scope
2 files changed, 5 insertions(+), 8 deletions(-)
- src/components/bd/BdHandoffSettings.jsx
- src/components/bd/BdSetupPanel.jsx

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: ef65c897e6f95827e9b073a13cbee6ff3397f1e0
Original committer date: 2026-11-16T12:34:31Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.16v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/ebe47aa427e10c669785df4e97f21049cf95ba0b)

Original: `e6914c08f24af2a67b03080dcf351368f2c77951`

2026.11.16v0.3 Verify calendar reservation timestamps before confirming callbacks

Summary
Normalize reservation responses from both supported calendar providers into verifiable start/end timestamps.

Changes, fixes and improvements
- Require the returned event times to match the reviewed reservation before marking a callback scheduled.
- Reject recovery matches that refer to an event moved or altered in the provider calendar.
- Add provider-schema and workflow regressions for false calendar confirmations.

Scope
5 files changed, 21 insertions(+), 10 deletions(-)
- server/functions/manageCallbacks/entry.ts
- server/shared/callback-calendar.ts
- server/shared/callback-service.ts
- tests/server/callback-schema.test.ts
- tests/server/callback-workflow.test.ts

Validation
- Coverage added or updated in: tests/server/callback-schema.test.ts, tests/server/callback-workflow.test.ts.
- Regression scenario: both calendar providers must return verifiable reservation timestamps.
- Regression scenario: recovery cannot confirm a reservation moved or altered in the provider calendar.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: e6914c08f24af2a67b03080dcf351368f2c77951
Original committer date: 2026-11-16T12:37:50Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/0fd09ceecb60d9a4c45d6293983745244ada5546)

Original: `b17e40f92f0dc4d1777d389386d41167b8a2de46`

2026.11.17v0.1 Add separate Dev customer demo website with real Engage embed

Summary
Add a separate Dev customer demonstration site that embeds the real Engage widget.

Changes, fixes and improvements
- Provide demonstration business knowledge, preview tooling, site checks and a dedicated deployment script.
- Keep the demo under the existing Dev host rather than introducing another production tenant/site deployment.
- Add a branch-scoped workflow for preparing and publishing the demonstration assets.

Scope
6 files changed, 136 insertions(+)
- .github/workflows/demo-customer.yml
- demo-customer/Deploy-DemoCustomer.ps1
- demo-customer/README.md
- demo-customer/check.mjs
- demo-customer/content/customer-knowledge.txt
- demo-customer/preview.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: b17e40f92f0dc4d1777d389386d41167b8a2de46
Original committer date: 2026-11-17T13:06:20Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/ee28fb1bfced13734269e802926117cbb55ffe14)

Original: `abdde91f3a525ab377af2b6a920bc9924b68a48c`

2026.11.17v0.2 Include the public demo website assets in the deployment package

Summary
Check in the complete public demo site output: HTML, styles, script, illustrations, embed loader and IIS configuration.

Changes, fixes and improvements
- Include a demo-version marker so deployed assets can be identified.
- Make the demo deployment artifact self-contained rather than relying on files outside the repository.

Scope
8 files changed, 108 insertions(+)
- demo-customer/dist/demo-version.json
- demo-customer/dist/embed.js
- demo-customer/dist/garden-room.svg
- demo-customer/dist/index.html
- demo-customer/dist/mark.svg
- demo-customer/dist/site.css
- demo-customer/dist/site.js
- demo-customer/dist/web.config

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: abdde91f3a525ab377af2b6a920bc9924b68a48c
Original committer date: 2026-11-17T13:06:30Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/12d8ea3ef06584dfbbed99b91c875372597155d9)

Original: `b9962148c7269af3a9307fd22aa52eb68502696f`

2026.11.17v0.3 Use existing Dev web-root permissions without IIS administration

Summary
Publish the demo using permissions already granted on the Dev web root.

Changes, fixes and improvements
- Remove the dependency on IIS administration privileges for the static demo copy operation.
- Retain the existing Dev-only target and deployment checks.

Scope
1 file changed, 4 insertions(+), 5 deletions(-)
- demo-customer/Deploy-DemoCustomer.ps1

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: b9962148c7269af3a9307fd22aa52eb68502696f
Original committer date: 2026-11-17T13:07:31Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.4

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/fc635bedaaebb9deea564a8996b98b7c638f4796)

Original: `a3bca8123c208ecb481a4d43448e3862459ccaf5`

2026.11.17v0.4 Verify demo over local IIS TLS and refine mobile layout

Summary
Add a hostname/TLS-aware local IIS check for the demo deployment.

Changes, fixes and improvements
- Use that check from the demo workflow and deployment script so NAT loopback does not decide publication success.
- Refine responsive demo styles for smaller screens while keeping the embedded agent available.

Scope
4 files changed, 21 insertions(+), 5 deletions(-)
- .github/workflows/demo-customer.yml
- demo-customer/Deploy-DemoCustomer.ps1
- demo-customer/check-iis.mjs
- demo-customer/dist/site.css

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: a3bca8123c208ecb481a4d43448e3862459ccaf5
Original committer date: 2026-11-17T13:08:44Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.5

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/d7f5bc1249c02ef52a6d11eade5d36cb485de335)

Original: `fcbf26a17eb91ecfea050f77f96bc98427ede85a`

2026.11.17v0.5 Support Node address lookup options in local HTTPS check

Summary
Handle Node's address-lookup options in the local demo HTTPS verification helper.

Changes, fixes and improvements
- Return the expected address shape for both ordinary and all-address lookup requests.
- Keep hostname and TLS validation while connecting the check to local IIS.

Scope
1 file changed, 1 insertion(+), 1 deletion(-)
- demo-customer/check-iis.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: fcbf26a17eb91ecfea050f77f96bc98427ede85a
Original committer date: 2026-11-17T13:09:03Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.6

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/79170b00829dfceaae5a94f28861535ae4179dbc)

Original: `8d7ab19b087c35f94cea1c3d7dfa818363afff4b`

2026.11.17v0.6 Send voice recordings as multipart uploads and verify native transport

Summary
Send recorded voice as multipart file data through the standalone API transport.

Changes, fixes and improvements
- Add a dedicated upload helper instead of allowing the recording body to be serialized as ordinary JSON.
- Verify the browser/native upload contract in voice workflow checks.
- Introduce the Dev voice verification/deployment workflow for the corrected transport.

Scope
4 files changed, 82 insertions(+), 1 deletion(-)
- .github/workflows/voice-dev.yml
- src/components/widget/useVoiceConversation.js
- src/lib/voiceUpload.js
- tests/voice.mjs

Validation
- Coverage added or updated in: tests/voice.mjs.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 8d7ab19b087c35f94cea1c3d7dfa818363afff4b
Original committer date: 2026-11-17T13:36:59Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.7

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/25d0d9028413e0f9d58d4e0e77ad12735bafe54e)

Original: `fde4807d6a410aeb3f451f9a0ef984ef81aef468`

2026.11.17v0.7 Simplify console wording and move workspace navigation left

Summary
Move customer workspace sections from top menus into the left navigation.

Changes, fixes and improvements
- Simplify headings, help text and action labels across the customer portal and Command Centre.
- Keep customer and super-admin sections scoped to their permitted roles.
- Update navigation and customer-interface regression checks to match the revised layouts.

Scope
31 files changed, 264 insertions(+), 158 deletions(-)
- .github/workflows/voice-dev.yml
- scripts/test-workflows.mjs
- src/components/ConsoleLayout.jsx
- src/components/ScrollToTop.jsx
- src/components/StatCard.jsx
- src/components/WorkspaceConsole.jsx
- src/components/admin/SuperAdminsPanel.jsx
- src/components/admin/TenantAISettings.jsx
- src/components/admin/WorkspaceUsers.jsx
- src/components/agent/AgentInstructionsPanel.jsx
- src/components/agent/AgentPanel.jsx
- src/components/agent/AgentPlayground.jsx
- src/components/bd/BdSetupPanel.jsx
- src/components/bd/CallbackSettings.jsx
- src/components/calendar/CalendarPanel.jsx
- src/components/conversations/LearningPanel.jsx
- src/components/embed/EmbedPanel.jsx
- src/components/knowledge/AddKnowledgeDialog.jsx
- src/components/knowledge/KnowledgePanel.jsx
- src/components/knowledge/WebsiteManager.jsx
- src/components/leads/CallbackCrm.jsx
- src/components/leads/LeadsPanel.jsx
- 9 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/workspace-navigation.mjs.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: fde4807d6a410aeb3f451f9a0ef984ef81aef468
Original committer date: 2026-11-17T17:50:50Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.17v0.8

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/d663aa82d96874b39ed64329c4956e3504940143)

Original: `a9822b77012d130af341cce642412df5a3e1bdbc`

2026.11.17v0.8 Keep mobile console actions and expanded menu within viewport

Summary
Keep mobile action groups inside the available viewport instead of forcing horizontal overflow.

Changes, fixes and improvements
- Adjust the expanded sidebar and workspace header layout for narrower screens.
- Preserve the same actions and role boundaries while improving touch-screen presentation.

Scope
2 files changed, 5 insertions(+), 4 deletions(-)
- src/components/ConsoleLayout.jsx
- src/components/WorkspaceConsole.jsx

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: a9822b77012d130af341cce642412df5a3e1bdbc
Original committer date: 2026-11-17T17:54:09Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/8da6a902029820ec7acbbc010fd81ffa0b3122f9)

Original: `a6202f9e4d25ab02521211f1459090b607d736ea`

2026.11.18v0.1 Group super admin navigation into concise expandable menus

Summary
Group super-admin workspace links into concise expandable navigation sections.

Changes, fixes and improvements
- Keep the underlying section identifiers and customer navigation intact.
- Extend navigation checks for the new grouping and permitted section resolution.

Scope
3 files changed, 40 insertions(+), 8 deletions(-)
- src/components/ConsoleLayout.jsx
- src/lib/workspaceNavigation.js
- tests/workspace-navigation.mjs

Validation
- Coverage added or updated in: tests/workspace-navigation.mjs.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: a6202f9e4d25ab02521211f1459090b607d736ea
Original committer date: 2026-11-18T08:15:57Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/76c293cd9738b2a48b35427b7203939e701bde84)

Original: `5aa4c88d2ec0577605378f4b629cc6651103f98f`

2026.11.18v0.2 Add Dev conversational voice with trusted knowledge delegation

Summary
Add Dev natural conversation through server-managed live sessions and browser WebRTC audio.

Changes, fixes and improvements
- Keep provider credentials, model instructions, business-answer delegation and session leases on the trusted backend.
- Ground delegated business answers in the tenant's approved information and suppress stale replies after corrections.
- Add browser capture/caption controls and deterministic cleanup on end, denial or interruption.
- Gate frontend publication on the matching Dev backend capability and add a dedicated installation script.

Scope
18 files changed, 536 insertions(+), 23 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- package.json
- server/app.ts
- server/functions/getWidgetConfig/entry.ts
- server/functions/manageLiveVoice/entry.ts
- server/functions/speakAgentReply/entry.ts
- server/runtime/live-voice.ts
- server/shared/live-voice.ts
- src/components/admin/TenantAISettings.jsx
- src/components/widget/WidgetChat.jsx
- src/components/widget/useLiveVoiceConversation.js
- src/lib/liveVoice.js
- tests/server/live-voice-access.test.ts
- tests/server/live-voice-client.test.ts
- tests/server/live-voice-runtime.test.ts
- tests/server/live-voice.test.ts

Validation
- Coverage added or updated in: tests/server/live-voice-access.test.ts, tests/server/live-voice-client.test.ts, tests/server/live-voice-runtime.test.ts, tests/server/live-voice.test.ts.
- Regression scenario: live endpoint gates Dev, tenant access, conversation secrets, SDP and session leases before connecting.
- Regression scenario: live browser uses WebRTC tracks, reads captions and releases microphone on end.
- Regression scenario: ending while connection creation is pending immediately stops audio and later closes the lease.
- Regression scenario: microphone denial never contacts the provider or leaves a session active.
- Regression scenario: managed live session keeps the provider key server-side, delegates once and isolates its lease.
- Regression scenario: live voice configuration keeps model, instructions and delegation on the server.
- Regression scenario: delegation uses actual transcripts, preserves verified qualifications and runs once.
- Regression scenario: a correction while checking suppresses the stale spoken result and queues the new request.
- Regression scenario: closed sessions and failed lookups never speak a late or invented answer.
- Regression scenario: oversized approved answers are referred to chat without cutting off qualifications.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 5aa4c88d2ec0577605378f4b629cc6651103f98f
Original committer date: 2026-11-18T09:18:27Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/1b3f20be2d1b70656ca078b517795f14f76774b5)

Original: `3a2b691017dd863a11678676ed6b5b1fe23c6151`

2026.11.18v0.3 Close active voice sessions when the Dev API stops

Summary
Close active live voice sessions when the Dev API receives a shutdown signal.

Changes, fixes and improvements
- Release provider/socket resources instead of leaving conversations connected to a stopped application.
- Connect runtime session cleanup to the server shutdown lifecycle.

Scope
2 files changed, 3 insertions(+), 1 deletion(-)
- server/index.ts
- server/runtime/live-voice.ts

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 3a2b691017dd863a11678676ed6b5b1fe23c6151
Original committer date: 2026-11-18T09:20:08Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.4

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/d58cae70ad9fe2bc52e8a78d6868ec9ee28ef77d)

Original: `4c5c7fe26bee54b740cd54995f22092b341500df`

2026.11.18v0.4 Wait for voice session closure before API shutdown

Summary
Await live-session closure before completing API shutdown.

Changes, fixes and improvements
- Allow socket/session cleanup to settle rather than exiting immediately after requesting closure.
- Keep the existing shutdown handling while making its completion order explicit.

Scope
2 files changed, 8 insertions(+), 2 deletions(-)
- server/index.ts
- server/runtime/live-voice.ts

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 4c5c7fe26bee54b740cd54995f22092b341500df
Original committer date: 2026-11-18T09:20:35Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.5

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/d97974d0a8345b274c3819ce83e8273fecb700f7)

Original: `1a2fdbd75ad01a962bc7a071eeef309f02969777`

2026.11.18v0.5 Simplify customer setup and add internal appointment calendar

Summary
Simplify customer knowledge and assistant setup, including approval controls and microphone notes for supported wording fields.

Changes, fixes and improvements
- Provide a tenant-scoped internal appointment calendar with shared callback capacity and conflict checks.
- Add actual appointment confirmation email handling and administrative audio transcription.
- Unify normal, demo-customer and Detent-admin credential entry through one login flow while preserving account scope and lockouts.
- Keep callback qualification, customer forms and calendar settings connected to their real saved outcomes.

Scope
58 files changed, 786 insertions(+), 361 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- scripts/test-workflows.mjs
- server/app.ts
- server/functions/chatWithAgent/entry.ts
- server/functions/getWidgetConfig/entry.ts
- server/functions/manageCallbacks/entry.ts
- server/functions/manageInternalCalendar/entry.ts
- server/functions/manageLeadRequest/entry.ts
- server/functions/manageLiveVoice/entry.ts
- server/functions/resumeConversation/entry.ts
- server/functions/transcribeAdminNote/entry.ts
- server/functions/unifiedLogin/entry.ts
- server/runtime/live-voice.ts
- server/shared/appointment-mail.ts
- server/shared/callback-calendar.ts
- server/shared/callback-config.ts
- server/shared/callback-schema.ts
- server/shared/callback-service.ts
- server/shared/handoff.ts
- server/shared/internal-calendar.ts
- server/shared/live-voice.ts
- 36 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/customer-ui.mjs, tests/engage-improvements.mjs, tests/server/admin-voice-note.test.ts, tests/server/callback-schema.test.ts, tests/server/callback-workflow.test.ts, tests/server/helpers/load-source.ts, tests/server/internal-calendar.test.ts, tests/server/unified-login.test.ts, tests/workspace-navigation.mjs.
- Regression scenario: admin voice notes require tenant management access and validate audio before provider use.
- Regression scenario: internal bookings isolate tenants, serialize conflicts, share callback capacity and send confirmation once.
- Regression scenario: one login accepts account, customer demo and admin credentials while retaining locks and scope.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 1a2fdbd75ad01a962bc7a071eeef309f02969777
Original committer date: 2026-11-18T10:31:23Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.6

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/95e8c98e948d1ebf9b2d1839adf9f334926b76f3)

Original: `9be787a51a19eb922fd2126e2fde7773efe2e205`

2026.11.18v0.6 Show accurate appointment email delivery states

Summary
Display appointment confirmation-email states accurately rather than treating every successful booking as delivered email.

Changes, fixes and improvements
- Retain separate sent, pending, sending and failed results in the calendar UI.
- Update the customer-interface checks for these delivery-state labels.

Scope
2 files changed, 6 insertions(+), 2 deletions(-)
- src/components/calendar/CalendarPanel.jsx
- tests/customer-ui.mjs

Validation
- Coverage added or updated in: tests/customer-ui.mjs.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 9be787a51a19eb922fd2126e2fde7773efe2e205
Original committer date: 2026-11-18T10:32:16Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.7

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/09d7b6c4b7a2ea6eea1fc144c0867bc844597cdb)

Original: `f59f933be5858bb57f6a501c67963c359c743c45`

2026.11.18v0.7 Collect visitor request details through confirmed voice conversations in Dev

Summary
Introduce an application-owned request-form state machine for voice and text conversations.

Changes, fixes and improvements
- Collect and validate tenant-defined request fields, review details and require final confirmation before submission.
- Use the same callback/appointment request APIs and idempotency keys instead of letting the voice model create bookings independently.
- Preserve form progress across conversation recovery and reject stale or interrupted confirmations.
- Render request prompts and selectable answers in the widget while keeping factual questions delegated to the business-answer flow.

Scope
15 files changed, 345 insertions(+), 28 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/converseWithAgent/entry.ts
- server/functions/getWidgetConfig/entry.ts
- server/functions/resumeConversation/entry.ts
- server/runtime/live-voice.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- src/components/widget/ConversationForm.jsx
- src/components/widget/WidgetChat.jsx
- tests/bd-workflow.mjs
- tests/customer-ui.mjs
- tests/server/voice-form-workflow.test.ts
- tests/server/voice-form.test.ts

Validation
- Coverage added or updated in: tests/bd-workflow.mjs, tests/customer-ui.mjs, tests/server/voice-form-workflow.test.ts, tests/server/voice-form.test.ts.
- Regression scenario: spoken callback details are tenant/session-bound and no request is written before final review.
- Regression scenario: lost submission responses retry the same callback without creating duplicates.
- Regression scenario: an interrupted final confirmation cannot submit and an interrupted extraction cannot overwrite a newer answer.
- Regression scenario: spoken appointment details use the existing request workflow and do not claim a reserved appointment.
- Regression scenario: spoken contacts are normalised, reviewed and explicitly confirmed before a submit intent.
- Regression scenario: corrections invalidate all prior review and the unchanged draft is cancelled without submission.
- Regression scenario: initial consent cannot be inferred, required fields cannot be skipped, and invented extraction is rejected.
- Regression scenario: tenant-defined conditional fields and choice pages are spoken, typed and validated.
- Regression scenario: long and Unicode values are read back completely in bounded segments.
- Regression scenario: only offered callback slots can be selected and the actual result owns the completion message.
- Regression scenario: appointment requests use the qualified need and do not promise a calendar booking.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: f59f933be5858bb57f6a501c67963c359c743c45
Original committer date: 2026-11-18T12:37:22Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.8

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/8361b92bb818fd5caf6693d6b5a77c27128f3ef5)

Original: `787e5b3634c14861e4951e9a1adf1ae262e71cc0`

2026.11.18v0.8 Process quiet spoken form answers when Live omits delegation

Summary
Advance an active spoken request after a quiet, complete answer even when Live does not create a delegation event.

Changes, fixes and improvements
- Cancel the fallback when normal delegation arrives so an answer is not processed twice.
- Invalidate in-flight fallback work when new speech or a correction arrives and stop it when the form completes or closes.

Scope
6 files changed, 56 insertions(+), 20 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/runtime/live-voice.ts
- server/shared/live-voice.ts
- tests/server/live-voice.test.ts

Validation
- Coverage added or updated in: tests/server/live-voice.test.ts.
- Regression scenario: active request forms advance from quiet speech even when Live does not delegate.
- Regression scenario: normal delegation cancels the form fallback and completion disables it.
- Regression scenario: new speech invalidates a form fallback in flight and closing cancels queued speech.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 787e5b3634c14861e4951e9a1adf1ae262e71cc0
Original committer date: 2026-11-18T12:58:32Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.9

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/5e23da246cac3b05f2a291a37ec8301d7fb70713)

Original: `ac8c2b83278697ef9e850901ecfd73e8387d0974`

2026.11.18v0.9 Unify lead types and simplify enquiry setup and callback scheduling

Summary
Present Callback and Enquiry together as types in one tenant-scoped Leads list.

Changes, fixes and improvements
- Keep the original request workflows and collapse only explicitly linked appointment reservations.
- Simplify enquiry setup and callback qualification and preserve unsuitable timing as a preference rather than a reservation.
- Expose calendar availability from published settings and occupied capacity in the customer calendar.
- Retain tenant/session boundaries and prevent private request configuration from leaking through the unified list.

Scope
35 files changed, 209 insertions(+), 108 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/converseWithAgent/entry.ts
- server/functions/manageCallbacks/entry.ts
- server/functions/manageInternalCalendar/entry.ts
- server/functions/manageLeads/entry.ts
- server/shared/bd.ts
- server/shared/callback-calendar.ts
- server/shared/callback-service.ts
- server/shared/handoff.ts
- server/shared/internal-calendar.ts
- server/shared/unified-leads.ts
- server/shared/voice-form.ts
- src/components/agent/AgentInstructionsPanel.jsx
- src/components/agent/AgentPanel.jsx
- src/components/agent/VoiceNoteButton.jsx
- src/components/bd/BdDraftTest.jsx
- src/components/bd/BdSetupPanel.jsx
- src/components/bd/CallbackQuestionDialog.jsx
- src/components/bd/CallbackSettings.jsx
- src/components/bd/WeeklyHoursDialog.jsx
- 13 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/bd-workflow.mjs, tests/customer-ui.mjs, tests/engage-improvements.mjs, tests/server/callback-workflow.test.ts, tests/server/internal-calendar.test.ts, tests/server/unified-leads.test.ts, tests/server/voice-form-workflow.test.ts, tests/server/voice-form.test.ts.
- Regression scenario: manual callback preference is retained and cannot turn into a calendar reservation.
- Regression scenario: calendar availability uses the published windows, selected date range and occupied capacity.
- Regression scenario: callback and enquiry lead types preserve their original request routes and only explicit booking links collapse.
- Regression scenario: unified leads enforce tenant access, common filters and hide private request configuration.
- Regression scenario: qualification uses need, buying intent and timeframe before offering a callback.
- Regression scenario: unsuitable or unavailable callback times collect a preference without reserving it.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: ac8c2b83278697ef9e850901ecfd73e8387d0974
Original committer date: 2026-11-18T13:36:19Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.10

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/7c83332ddb60ca0b511d44b5cd13f599c215d4f5)

Original: `5ab2027afcb1eb10606e03d48295a280b08a22cf`

2026.11.18v0.10 Move callback configuration to Calendar and show enquiry questions directly

Summary
Move callback provider, timing and working-hours configuration onto the Calendar screen.

Changes, fixes and improvements
- Show advanced enquiry questions directly rather than hiding the whole section in a collapse control.
- Save question settings and availability by scope so editing one area cannot overwrite a newer draft in the other.
- Adjust handover wording and interface checks to point to the correct configuration screen.

Scope
10 files changed, 46 insertions(+), 30 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/manageCallbacks/entry.ts
- src/components/bd/BdHandoffSettings.jsx
- src/components/bd/BdSetupPanel.jsx
- src/components/bd/CallbackSettings.jsx
- src/components/calendar/CalendarPanel.jsx
- tests/customer-ui.mjs
- tests/server/callback-access.test.ts

Validation
- Coverage added or updated in: tests/customer-ui.mjs, tests/server/callback-access.test.ts.
- Regression scenario: calendar and enquiry edits preserve the other section even when a browser draft is stale.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 5ab2027afcb1eb10606e03d48295a280b08a22cf
Original committer date: 2026-11-18T13:57:45Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.11

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/1214c4846203e7060812303911e0da104d838e9e)

Original: `893ca0a5b7bf51d3c0bcd802919da6cbf45e093b`

2026.11.18v0.11 Add Ask Detent help, release numbering and Taylor Rose Dev demonstration

Summary
Add the shared Ask Detent help corpus, customer help interface and super-admin publication controls.

Changes, fixes and improvements
- Keep shared product help separate from tenant business sources and restrict customer writes to the help library.
- Introduce release metadata and daily version numbering in the application footer/deployment process.
- Add the labelled Taylor Rose Dev demonstration website and its isolated publishing helper.
- Cover help access, exact published evidence, draft privacy and release-counter behaviour.

Scope
29 files changed, 798 insertions(+), 14 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- deploy/Deploy-Static.ps1
- deploy/Publish-TaylorRose-Dev.ps1
- public/demo-taylor-rose/hero.jpg
- public/demo-taylor-rose/index.html
- public/demo-taylor-rose/logo.svg
- public/demo-taylor-rose/services.json
- public/demo-taylor-rose/site.css
- public/demo-taylor-rose/site.js
- scripts/package-static.mjs
- scripts/release-version.mjs
- server/app.ts
- server/content/engage-help.json
- server/content/help-library.ts
- server/functions/askDetent/entry.ts
- server/functions/manageBdSetup/entry.ts
- server/shared/ask-detent.ts
- src/App.jsx
- src/components/ConsoleLayout.jsx
- src/components/ReleaseVersion.jsx
- src/components/help/AskDetentPanel.jsx
- 7 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/bd-workflow.mjs, tests/customer-ui.mjs, tests/server/ask-detent.test.ts, tests/server/release-version.test.ts, tests/workspace-navigation.mjs.
- Regression scenario: Ask Detent allows active tenant members and super admins, rejects cross-tenant and inactive accounts.
- Regression scenario: Ask Detent publishing keeps drafts private and only super admins can change the help corpus.
- Regression scenario: Ask Detent answers only exact published evidence and safely handles invalid citations, provider failure and rate limits.
- Regression scenario: Ask Detent endpoint denies unsigned visitors and customer write actions.
- Regression scenario: published versions increment daily in UK time and release retries keep their number.
- Regression scenario: publication assigns a version to staged metadata and preserves the commit and build details.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 893ca0a5b7bf51d3c0bcd802919da6cbf45e093b
Original committer date: 2026-11-18T14:31:03Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.12

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/dc70b94d2f1d15e09b6babe086b407ab239a57b9)

Original: `779af6a6f291f3ba40f26684107c093779d3d21a`

2026.11.18v0.12 Verify Taylor Rose Dev demo through local IIS without NAT loopback

Summary
Verify the Taylor Rose Dev demo through local IIS with the intended hostname and certificate.

Changes, fixes and improvements
- Check the expected demonstration label and tenant embed rather than relying on public NAT loopback.
- Bundle and run the focused demo verification helper during publication.

Scope
3 files changed, 11 insertions(+), 3 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Publish-TaylorRose-Dev.ps1
- scripts/check-taylor-demo.mjs

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 779af6a6f291f3ba40f26684107c093779d3d21a
Original committer date: 2026-11-18T14:33:47Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.13

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/6046f5cd14ce10b56a5dae8ebfc0cf6052e7fe7e)

Original: `2a0a11553c646179d42625e40990124fad2ad881`

2026.11.18v0.13 Add calendar unavailability, British voice and request clarification

Summary
Add unavailable calendar blocks while treating published working hours as the normal bookable windows.

Changes, fixes and improvements
- Default new callback hours to all seven days and remove overlapping slots, including their buffers.
- Use British English voice instructions and full weekday/month names while preserving exact contact/link data.
- Clarify ambiguous business requests before selecting another qualification question.
- Update related help and regression coverage for working hours, blocked time and conversation wording.

Scope
27 files changed, 121 insertions(+), 45 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/content/engage-help.json
- server/functions/chatWithAgent/entry.ts
- server/functions/manageInternalCalendar/entry.ts
- server/functions/speakAgentReply/entry.ts
- server/shared/bd.ts
- server/shared/calendar.ts
- server/shared/callback-calendar.ts
- server/shared/callback-config.ts
- server/shared/callback-schema.ts
- server/shared/callback-service.ts
- server/shared/conversation.ts
- server/shared/internal-calendar.ts
- server/shared/live-voice.ts
- src/components/admin/TenantAISettings.jsx
- src/components/bd/CallbackSettings.jsx
- src/components/bd/WeeklyHoursDialog.jsx
- src/components/calendar/CalendarPanel.jsx
- src/components/widget/BdAvailability.jsx
- tests/guardrails.mjs
- 5 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/guardrails.mjs, tests/server/callback-schema.test.ts, tests/server/callback-workflow.test.ts, tests/server/conversation-style.test.ts, tests/server/internal-calendar.test.ts, tests/server/live-voice.test.ts.
- Regression scenario: new calendar defaults include working hours on all seven days.
- Regression scenario: calendar blocks invalidate an older offered callback time before any reservation or contact is written.
- Regression scenario: conversation prose uses full month and weekday names while preserving addresses and links.
- Regression scenario: unclear requests and corrections are clarified before another qualification question.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 2a0a11553c646179d42625e40990124fad2ad881
Original committer date: 2026-11-18T16:20:55Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.14

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/e75cd33b24a02f1789df822154ad10ff42c17665)

Original: `1b86cab78e4fd27d3484fd9e3b32abb52718394b`

2026.11.18v0.14 Keep sector and legacy questions paused while clarifying a request

Summary
Keep legacy and sector-script follow-up questions paused while the business request remains unclear.

Changes, fixes and improvements
- Prevent a clarification response from immediately triggering unrelated qualification.
- Extend guardrail checks so resolving the visitor's meaning stays ahead of discovery questions.

Scope
2 files changed, 4 insertions(+), 3 deletions(-)
- server/functions/chatWithAgent/entry.ts
- tests/guardrails.mjs

Validation
- Coverage added or updated in: tests/guardrails.mjs.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 1b86cab78e4fd27d3484fd9e3b32abb52718394b
Original committer date: 2026-11-18T16:21:45Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.15

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/dd13f89d657ac9b6a7ba07008b631c31d277b5db)

Original: `2b75e6d7f6179a312674f3739fc59908405c01ae`

2026.11.18v0.15 Pause spoken request collection until a business clarification is resolved

Summary
Pause spoken request-field collection when the visitor asks a business question that still needs clarification.

Changes, fixes and improvements
- Resolve that question through the ordinary business-answer flow before returning to the request form.
- Add a regression for clarification during an in-progress voice request.

Scope
2 files changed, 11 insertions(+), 3 deletions(-)
- server/functions/converseWithAgent/entry.ts
- tests/server/voice-form-workflow.test.ts

Validation
- Coverage added or updated in: tests/server/voice-form-workflow.test.ts.
- Regression scenario: a request form pauses to understand a business question before asking its next field.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 2b75e6d7f6179a312674f3739fc59908405c01ae
Original committer date: 2026-11-18T16:23:43Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.16

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/b70bdac1d99efcd0ffc621bef8a33f66008ead3b)

Original: `af38d0d25c61309de3a8b48b7eee53f0882f0221`

2026.11.18v0.16 Align Ask Detent calendar guides with working hours and unavailable periods

Summary
Correct the supplied Ask Detent calendar guides to describe normal working hours and unavailable exceptions.

Changes, fixes and improvements
- Explain that days outside configured windows are unavailable and that blocked periods remove occupied capacity.
- Keep the user-facing documentation aligned with the new calendar configuration model.

Scope
1 file changed, 2 insertions(+), 2 deletions(-)
- server/content/engage-help.json

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: af38d0d25c61309de3a8b48b7eee53f0882f0221
Original committer date: 2026-11-18T16:24:58Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.17

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/f7d73abe84f3b2a2f918fd6b4d28cc20e84d703b)

Original: `6d0250acf57f1ad4b37080b3202f1637f4ff2d06`

2026.11.18v0.17 Fix voice corrections and retain enquiry context in Dev

Summary
Improve natural corrections for names and contact details without restarting the request or accepting an interrupted confirmation.

Changes, fixes and improvements
- Retain visitor-supplied request information and explicit contact details instead of asking for them repeatedly.
- Use verified earlier timing preferences to narrow available slots without inventing a reservation.
- Keep full approved answer qualifications when streaming voice replies.
- Carry relevant enquiry context through clarification and handover decisions.

Scope
12 files changed, 124 insertions(+), 37 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/chatWithAgent/entry.ts
- server/functions/converseWithAgent/entry.ts
- server/shared/handoff.ts
- server/shared/knowledge.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- tests/server/conversation-review-regressions.test.ts
- tests/server/live-voice.test.ts
- tests/server/voice-form-workflow.test.ts

Validation
- Coverage added or updated in: tests/server/conversation-review-regressions.test.ts, tests/server/live-voice.test.ts, tests/server/voice-form-workflow.test.ts.
- Regression scenario: natural affirmative phrases accept consent and review without accepting qualified or negative consent.
- Regression scenario: a rejected name can be corrected naturally and rechecked without a generic correction loop.
- Regression scenario: saying no or naming a field starts a focused correction and accepts the next plain value.
- Regression scenario: latest clarification replaces a misheard name rather than preserving the earlier fragment.
- Regression scenario: explicit consent and volunteered contact details are retained together without asking them again.
- Regression scenario: changing a contact detail keeps the selected offered time but invalidates all previous review.
- Regression scenario: remembered extra answers use verified visitor text and never bypass consent.
- Regression scenario: an earlier callback preference only narrows verified offered slots and cannot invent a booking.
- Regression scenario: a business question during a correction cannot become the visitor name.
- Regression scenario: FAQ question headings inform evidence selection without being repeated as the answer.
- Regression scenario: an explicit callback request satisfies contact interest without inventing purchase readiness.
- Regression scenario: an unsplittable oversized answer asks a focused spoken question without cutting off qualifications.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 6d0250acf57f1ad4b37080b3202f1637f4ff2d06
Original committer date: 2026-11-18T17:05:04Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.18v0.18

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/9f8cafc393e2b82c2f998b9de2f742c367450937)

Original: `22f5041390918f7938f0b8ed43a5c549d9a3f78c`

2026.11.18v0.18 Keep tapped request choices in voice and simplify local time and email labels

Summary
Send tapped request answers through the active voice controller instead of stopping the audio session.

Changes, fixes and improvements
- Bind a tapped confirmation to the displayed form version so it cannot approve stale details.
- Format callback times in the business's local clock with compact twelve-hour labels and no GMT suffix.
- Show canonical email punctuation in request review/results and preserve exact values across voice/text interaction.

Scope
22 files changed, 95 insertions(+), 31 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/calendarBooking/entry.ts
- server/functions/manageLiveVoice/entry.ts
- server/runtime/live-voice.ts
- server/shared/calendar.ts
- server/shared/callback-calendar.ts
- server/shared/callback-service.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- src/components/widget/BdAvailability.jsx
- src/components/widget/BdBookingReview.jsx
- src/components/widget/BdBookingStatus.jsx
- src/components/widget/BdCallbackForm.jsx
- src/components/widget/WidgetChat.jsx
- src/components/widget/useLiveVoiceConversation.js
- src/lib/liveVoice.js
- tests/server/callback-workflow.test.ts
- tests/server/live-voice-client.test.ts
- tests/server/live-voice.test.ts
- tests/server/local-time-review.test.ts

Validation
- Coverage added or updated in: tests/server/callback-workflow.test.ts, tests/server/live-voice-client.test.ts, tests/server/live-voice.test.ts, tests/server/local-time-review.test.ts.
- Regression scenario: a tapped request answer uses the active voice connection without stopping audio.
- Regression scenario: tapped form choices are checked by the application and keep the voice controller active.
- Regression scenario: a tapped confirmation carries its displayed form version and invalidates an older spoken turn.
- Regression scenario: business local slot labels use compact twelve-hour times without zone suffixes across daylight saving.
- Regression scenario: callback result and review keep the business local label and canonical email punctuation.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 22f5041390918f7938f0b8ed43a5c549d9a3f78c
Original committer date: 2026-11-18T20:13:41Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.1

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/1c42ff2040dae9438ea97d668aead6a834158aa5)

Original: `415615999a3f06975ca1bb2543e8932228226cd0`

2026.11.19v0.1 Ask callback preferences first and acknowledge the initial lookup

Summary
Ask for the visitor's preferred callback day/time before searching availability.

Changes, fixes and improvements
- Check a new or corrected preference again rather than silently converting it into an unreserved manual request.
- Acknowledge the first business lookup promptly while keeping the acknowledgement separate from the verified answer.
- Extend voice session handling and bounded complete-answer streaming for a smoother conversation.
- Preserve spoken doubled/tripled email letters and the actual booking outcome.

Scope
16 files changed, 111 insertions(+), 46 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/converseWithAgent/entry.ts
- server/runtime/live-voice.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- src/components/widget/WidgetChat.jsx
- src/lib/liveVoice.js
- tests/server/callback-preference-first.test.ts
- tests/server/conversation-review-regressions.test.ts
- tests/server/live-voice-runtime.test.ts
- tests/server/live-voice.test.ts
- tests/server/local-time-review.test.ts
- tests/server/voice-form-workflow.test.ts
- tests/server/voice-form.test.ts

Validation
- Coverage added or updated in: tests/server/callback-preference-first.test.ts, tests/server/conversation-review-regressions.test.ts, tests/server/live-voice-runtime.test.ts, tests/server/live-voice.test.ts, tests/server/local-time-review.test.ts, tests/server/voice-form-workflow.test.ts, tests/server/voice-form.test.ts.
- Regression scenario: new callbacks ask for a preferred day and time before requesting availability.
- Regression scenario: an unavailable or broad preference never silently becomes a manual booking request.
- Regression scenario: a naturally supplied alternative is checked again rather than saved without a reservation.
- Regression scenario: natural affirmative phrases accept consent and review without accepting qualified or negative consent.
- Regression scenario: complete approved paragraphs are streamed without losing conditions or forcing the caller into text.
- Regression scenario: the first business lookup acknowledges immediately without storing progress as an answer or repeating it.
- Regression scenario: spoken double and triple letters remain actual letters in the checked email.
- Regression scenario: a callback asks for the visitor preference then submits the confirmed calendar slot once.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 415615999a3f06975ca1bb2543e8932228226cd0
Original committer date: 2026-11-19T10:36:48Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.2

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/4c2abd01092cdb7b27bfa08f6f701227dd4496a6)

Original: `f8216b831201e4c00d5030ca36f3842f88f3b36d`

2026.11.19v0.2 Add enquiry bank lead scoring and editable agent-led request summaries

Summary
Calculate lead qualification as a percentage with a 60% default threshold and allow direct/indirect human requests to bypass scoring.

Changes, fixes and improvements
- Add optional published supporting answers to enquiry questions as tenant-scoped secondary knowledge.
- Start the agent's first voice turn when audio is ready, or resume the current unfinished request question.
- Replace field-by-field review with one combined confirmation and an on-screen details editor.
- Validate manual edits atomically, recheck changed timing and keep the active voice connection open.
- Display proper email addresses in chat/captions while retaining spoken-address input support.

Scope
38 files changed, 247 insertions(+), 97 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/functions/chatWithAgent/entry.ts
- server/functions/converseWithAgent/entry.ts
- server/functions/manageBdSetup/entry.ts
- server/functions/manageLiveVoice/entry.ts
- server/runtime/live-voice.ts
- server/schemas/BDConfigVersion.jsonc
- server/schemas/BDQuestion.jsonc
- server/shared/bd.ts
- server/shared/handoff.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- src/components/bd/BdDraftTest.jsx
- src/components/bd/BdPromptSettings.jsx
- src/components/bd/QuestionBankEditor.jsx
- src/components/bd/QuestionEditorDialog.jsx
- src/components/bd/QuestionImport.jsx
- src/components/conversations/ConversationsPanel.jsx
- src/components/leads/LeadDetail.jsx
- src/components/widget/ConversationForm.jsx
- 16 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/bd-storyboard.mjs, tests/bd-workflow.mjs, tests/customer-ui.mjs, tests/engage-improvements.mjs, tests/server/conversation-review-regressions.test.ts, tests/server/engagement-bank.test.ts, tests/server/live-voice-client.test.ts, tests/server/live-voice.test.ts, tests/server/request-summary-edit.test.ts, tests/server/unified-leads.test.ts, tests/server/voice-form-workflow.test.ts.
- Regression scenario: Lead percentage is separate from knowledge relevance and contact collection.
- Regression scenario: an explicit callback request satisfies contact interest without inventing purchase readiness.
- Regression scenario: percentage actions qualify at 60 percent independently of contact fields and main knowledge.
- Regression scenario: clear and indirect human requests bypass qualification without turning questions or refusals into requests.
- Regression scenario: only enabled published tenant question answers become approved secondary evidence.
- Regression scenario: below threshold optional engagement questions can run without a matching knowledge article and known answers are skipped.
- Regression scenario: the browser initiates the agent opening when audio is connected and sends it only once.
- Regression scenario: manual screen editing preserves the voice connection and sends the displayed form version.
- Regression scenario: voice opens with the application greeting once without waiting for caller speech.
- Regression scenario: resuming a request speaks its current question and does not restart collection.
- Regression scenario: an opening never interrupts a caller who has already started speaking.
- Regression scenario: invalid manual edits return validation without closing voice or publishing a stale summary.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: f8216b831201e4c00d5030ca36f3842f88f3b36d
Original committer date: 2026-11-19T13:59:39Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.3

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/eac31648ef578dd401f0f3d314c6755269c41952)

Original: `57f60f8567a8519fd7457a6dde5051d82e6cf5c9`

2026.11.19v0.3 Accept local telephone numbers and keep callback conversations open

Summary
Accept local as well as international phone numbers in request input and manual corrections.

Changes, fixes and improvements
- Remove country-code instructions from telephone questions, retry prompts and customer form labels.
- Keep conversations open until a verified booking or an explicit customer stop rather than treating saved details as completion.
- Explain how to resume a paused provider connection and update the affected help wording.

Scope
15 files changed, 32 insertions(+), 23 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/content/engage-help.json
- server/shared/callback-schema.ts
- server/shared/live-voice.ts
- server/shared/voice-form.ts
- src/components/calendar/CalendarPanel.jsx
- src/components/widget/BdCallbackForm.jsx
- src/lib/liveVoice.js
- tests/server/callback-schema.test.ts
- tests/server/internal-calendar.test.ts
- tests/server/live-voice-client.test.ts
- tests/server/live-voice.test.ts
- tests/server/request-summary-edit.test.ts

Validation
- Coverage added or updated in: tests/server/callback-schema.test.ts, tests/server/internal-calendar.test.ts, tests/server/live-voice-client.test.ts, tests/server/live-voice.test.ts, tests/server/request-summary-edit.test.ts.
- Regression scenario: contacts accept local and international numbers and still validate contact details.
- Regression scenario: a provider connection ending explains how to resume instead of silently ending the conversation.
- Regression scenario: collecting details or saving a pending request keeps the conversation open until a verified booking.
- Regression scenario: local telephone numbers work for speech, summaries and manual corrections without country-code prompts.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 57f60f8567a8519fd7457a6dde5051d82e6cf5c9
Original committer date: 2026-11-19T14:26:25Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.4

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/ff033723f7402332985a88885e789ba9f56f054d)

Original: `ead6f8a58b9389566a1ac5c35664ec405424c8d6`

2026.11.19v0.4 Add team rotation, sector question collection and adopted enquiry scope

Summary
Configure multiple shops/offices, departments and active routing members in Team handover.

Changes, fixes and improvements
- Assign matching requests in a tenant- and route-scoped rotation, preserve assignments on retries and leave unmatched requests visibly unassigned.
- Import all 332 supplied question candidates with their sector, triggers, guidance and scope document.
- Use contextual candidate selection instead of treating the imported bank as a compulsory sequential form.
- Add a Dev-only Taylor Rose replacement that preserves previous published/draft banks and supplies the collection to new tenants.
- Add search, sector filters, pagination and more natural voice-transition instructions.

Scope
42 files changed, 8568 insertions(+), 67 deletions(-)
- .github/workflows/voice-dev.yml
- deploy/Apply-Dev-Voice.ps1
- server/app.ts
- server/content/enquiry-question-bank.json
- server/functions/chatWithAgent/entry.ts
- server/functions/converseWithAgent/entry.ts
- server/functions/manageBdSetup/entry.ts
- server/functions/manageCallbacks/entry.ts
- server/functions/manageLeadRequest/entry.ts
- server/runtime/import-taylor-rose-question-bank.ts
- server/schemas/BDConfigVersion.jsonc
- server/schemas/BDQuestion.jsonc
- server/schemas/CallbackRequest.jsonc
- server/schemas/LeadRequest.jsonc
- server/schemas/Workspace.jsonc
- server/shared/bd.ts
- server/shared/callback-service.ts
- server/shared/handoff.ts
- server/shared/live-voice.ts
- server/shared/question-collection.ts
- server/shared/replace-question-collection.ts
- server/shared/team-handover.ts
- 20 additional paths are included in the commit diff.

Validation
- Coverage added or updated in: tests/bd-storyboard.mjs, tests/bd-workflow.mjs, tests/engage-improvements.mjs, tests/server/callback-access.test.ts, tests/server/callback-workflow.test.ts, tests/server/question-collection-import.test.ts, tests/server/question-collection.test.ts, tests/server/team-handover.test.ts, tests/server/voice-form-workflow.test.ts.
- Regression scenario: Taylor Rose replacement preserves old published and draft versions, imports every row and is idempotent.
- Regression scenario: all 332 workbook questions and guidance survive storage, with the relevant sector enabled.
- Regression scenario: candidate bank questions need contextual selection and are never a compulsory sequential questionnaire.
- Regression scenario: location and department scope the rotation, unknown preferences remain unassigned.
- Regression scenario: concurrent assignments rotate, retries retain their owner and other tenants have independent cursors.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: ead6f8a58b9389566a1ac5c35664ec405424c8d6
Original committer date: 2026-11-19T14:43:55Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.5

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/7e25c995763cf6a3f576511a4ac2c2115886f413)

Original: `c47a0e898df8105de645331fecbb3f904ff9f20b`

2026.11.19v0.5 Explain scoring setup for imported candidate questions

Summary
Warn when the supplied question collection has no scoring weights.

Changes, fixes and improvements
- Explain that automatic percentage qualification needs points on relevant conversational questions.
- Retain the direct human-request bypass and avoid inventing weights that were absent from the workbook.

Scope
2 files changed, 2 insertions(+)
- server/shared/bd.ts
- server/shared/replace-question-collection.ts

Validation
- No dedicated automated test file was changed in this historical commit; its scope is recorded above.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: c47a0e898df8105de645331fecbb3f904ff9f20b
Original committer date: 2026-11-19T14:46:15Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.6

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/6d206dd9e3ed0b1fec18f30b91b4a0001b66aa94)

Original: `557931b206e8272fff383ab2d6bc680da5da8757`

2026.11.19v0.6 Reuse explicitly supplied office and department preferences

Summary
Recognize an office or department explicitly supplied earlier in the visitor conversation.

Changes, fixes and improvements
- Carry an exact supported choice into the request form, including case-normalized option matching.
- Skip the already answered routing question and retain evidence checks on the quoted visitor text.

Scope
2 files changed, 8 insertions(+), 6 deletions(-)
- server/shared/voice-form.ts
- tests/server/request-summary-edit.test.ts

Validation
- Coverage added or updated in: tests/server/request-summary-edit.test.ts.
- Regression scenario: an explicitly stated office is carried into the request without asking the location again.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 557931b206e8272fff383ab2d6bc680da5da8757
Original committer date: 2026-11-19T14:48:25Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


## 2026.11.19v0.7

[Rewritten commit](https://github.com/tomhaslett-detent/Engage/commit/c9cddf3085e84a34aa397cce8922b7014cf62696)

Original: `458cfabfa8189935a480f522e6447ec9f314f072`

2026.11.19v0.7 Add resumable customer onboarding and maintain Ask Detent help on releases

Summary
Replace the short New customer dialog with a resumable eight-step super-admin onboarding wizard.

Changes, fixes and improvements
- Save a paused tenant, scoped customer roles, assistant/AI settings, knowledge progress, enquiry setup, team rotation and calendar configuration.
- Use server-side revisions and transactions to reject stale windows and roll back failed step saves.
- Require readiness checks and explicit final publication/activation; invitations remain a separate staff action.
- Review all 59 supplied Ask Detent guides, add onboarding/routing/scope help and refresh old supplied overrides during Dev activation.
- Record the ongoing help-maintenance rule in project/repository instructions and retain private help drafts, previous copies and hidden states.

Scope
20 files changed, 414 insertions(+), 203 deletions(-)
- .github/workflows/voice-dev.yml
- AGENTS.md
- deploy/Apply-Dev-Voice.ps1
- docs/HELP_MAINTENANCE.md
- server/app.ts
- server/content/engage-help.json
- server/functions/manageCustomerOnboarding/entry.ts
- server/runtime/refresh-ask-detent-help.ts
- server/schemas/KnowledgeSource.jsonc
- server/schemas/Workspace.jsonc
- server/shared/customer-onboarding.ts
- server/shared/refresh-help.ts
- src/components/WorkspaceConsole.jsx
- src/components/admin/CreateCustomerDialog.jsx
- src/components/admin/CustomerOnboardingWizard.jsx
- src/components/bd/QuestionBankEditor.jsx
- src/components/bd/TeamHandoverEditor.jsx
- src/pages/AdminCustomers.jsx
- tests/server/customer-onboarding.test.ts
- tests/server/help-maintenance.test.ts

Validation
- Coverage added or updated in: tests/server/customer-onboarding.test.ts, tests/server/help-maintenance.test.ts.
- Regression scenario: only super admins can create or inspect onboarding, without granting customer platform access.
- Regression scenario: creation is paused, repeatable without duplicates and seeds the complete default bank with no invitation.
- Regression scenario: saved steps resume, stale revisions are rejected and customer roles cannot become super admins.
- Regression scenario: activation checks real saved readiness and only final completion publishes settings.
- Regression scenario: review can return to an earlier step without publishing or losing progress.
- Regression scenario: business URLs and calendar inputs are validated and a draft cannot be activated with an empty knowledge chunk.
- Regression scenario: a failed enquiry save rolls back all draft edits in the step.
- Regression scenario: changing business details requires downstream setup to be reviewed again.
- Regression scenario: supplied-help refresh updates old published overrides, preserves drafts/history/hidden state and is repeatable.
- Regression scenario: help covers the current linked workflows without obsolete limits or callback instructions.
- Regression scenario: updated help is retrievable for onboarding, scoring, editable voice details and location routing.
- Historical execution results are not inferred from the diff. The metadata rewrite verifies that this commit retains the original Git tree exactly.

History relabel
Original commit: 458cfabfa8189935a480f522e6447ec9f314f072
Original committer date: 2026-11-19T15:25:40Z
Version date uses Europe/London; the suffix counts commits on that date.
Only the message and rewritten parent references change. Original authors, dates, file contents and trees are retained.
[skip ci]


