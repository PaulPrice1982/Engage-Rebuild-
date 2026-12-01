# Detent Engage — IIS and SQL Server

Standalone migration of the Detent Engage Base44 app (source app ID 6ad7ba7bfdd8c9cfa343a1e3, exported 10 November 2026). The existing React interface and TypeScript business workflows are retained. Running this application does not require a Base44 account, SDK, API, or subscription.

IIS serves the built React frontend over HTTPS and reverse proxies /api to a Node.js 24 service bound to 127.0.0.1:3001. Microsoft SQL Server 2019 or later stores the application records. SQL Server 2022 is used by the integration test workflow.

## Local development

Install Node.js 24 LTS and pnpm 11.25.0. Provide a SQL Server database with compatibility level 150 or higher and TCP connectivity.

1. Run `pnpm install --frozen-lockfile`.
2. Copy .env.example to .env and set the SQL connection, PUBLIC_ORIGIN and external integrations you need.
3. Create the empty Engage database in SQL Server. Run `pnpm db:migrate` with an account allowed to create the engage schema, tables and indexes. The script is repeatable and does not recreate existing tables.
4. Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD temporarily, then run `pnpm db:bootstrap`. This creates one verified administrator. Remove these two environment values afterwards.
5. Run `pnpm server:dev` and `pnpm dev` in separate terminals. Open http://localhost:5173 and sign in at /login.

The API loads .env itself. Database credentials and provider keys stay on the server. Public registration is disabled by default. Administrators can create customers, assign workspace membership and send email invitations. Issued super-admin and pilot passwords use the migrated expiry and revocation workflows.

## Checks and build

`pnpm test` runs the new API/runtime tests. `pnpm test:workflows` runs the migrated workflow regression suites. `pnpm lint`, `pnpm typecheck` and `pnpm build` check the frontend. `pnpm test:sql` runs real SQL tests only when SQL_TEST=true and SQL_DATABASE starts with EngageTest; use a disposable database.

`pnpm package` prepares release/engage after a successful frontend build. GitHub Actions builds the app, runs the tests against SQL Server and uploads a deployment artifact.

## Deployment and migration

See [the IIS deployment guide](docs/IIS-DEPLOYMENT.md), [architecture and API notes](docs/ARCHITECTURE.md), and [the migration scope](docs/MIGRATION.md).

The repository contains application code and deployment tooling. It contains no production customer records, passwords or provider credentials. Import existing business records separately with the supplied data migration command. User passwords and external OAuth grants must be reissued or reconnected on the new host.
