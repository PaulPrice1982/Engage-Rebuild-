# Local copy of Detent Engage

A complete Detent Engage on your Mac, in one container, with no database server, web server or Node.js to install.
It is for trying changes before they go to production. Production is unchanged: Windows, IIS and SQL Server.

| Production | Local copy |
| --- | --- |
| IIS serves the site and passes `/api` to the API | Caddy does the same job inside the container (`local/Caddyfile` mirrors `public/web.config`) |
| SQL Server | SQLite, one file inside the container's data volume |
| Node.js API | The same API, the same code |
| `https://engage...` | `http://localhost:8080` (the browser treats localhost as secure, so the microphone works) |

## What you need

Docker Desktop for Mac (the one app the container needs) and this folder, unzipped from the release zip.

## Start it

In Terminal, in this folder:

1. Copy `local/engage.env.example` to `local/engage.env` and fill in:
   - `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` (16 characters or more): your first login.
   - `OPENAI_API_KEY`: needed for ChatGPT Live replies and voice. You can also enter it later in the console.
2. Start it:

```bash
docker compose up -d --build
```

3. Open http://localhost:8080 and sign in.

The first start takes a few minutes while the container is built. Later starts take seconds.

## Everyday commands

| To | Run |
| --- | --- |
| Stop | `docker compose down` |
| Start again | `docker compose up -d` |
| Rebuild after code changes | `docker compose up -d --build` |
| See what it is doing | `docker compose logs -f engage` |
| Run every check (lint, typecheck, tests, workflow tests) | `docker compose build && docker compose run --rm check` |
| Export a production zip | `docker compose run --rm export` |
| Start again with an empty database | `docker compose down -v` (deletes every local customer, conversation and upload) |

Your local data lives in a Docker volume called `detent-engage_engage-data`. It survives stops, restarts and rebuilds,
and is only removed by `docker compose down -v`.

## Exporting to production

`docker compose run --rm export` writes `exports/detent-engage-<date>-<time>.zip`, in the same layout as every release
zip Tom deploys. It holds source only:

- never the local database, uploads, `local/engage.env`, `.env` files, `node_modules` or build output;
- it stops, naming the file, if any file looks like it contains an OpenAI or Anthropic key.

Before an export goes to production:

1. Run the checks (table above) and only export after `ALL CHECKS PASSED`.
2. Send the zip to Tom. He deploys it as any release, including the SQL Server tests, which the local copy cannot run.
3. Send the same zip back to the Claude session that maintains the repository, so the change is committed and versioned.
   An export that skips this step will be overwritten by the next release.

Nothing moves between the local copy's data and production's data in either direction.

## Differences from production worth knowing

- **Database:** SQLite keeps the same locking per business as SQL Server, but a request that fails half way keeps what
  it had already written instead of rolling back. Text matching is case-sensitive except in searches.
- **One serving process:** the SQLite local copy runs one Engage process (the container starts one). Its locks (one
  business's changes at a time, one sign-in check per account at a time, shared limits) hold inside that process only.
  On SQL Server the same locks hold across every process. `scripts/serve-cluster.mjs` refuses to start more than one
  process on SQLite; use SQL Server to run several.
- **One machine, one user:** the local copy is for you to test. It is not a load test, and its speed says nothing about
  production capacity.
- **Features:** the same feature switches as Dev (`ENGAGE_CAPABILITIES`), editable in `local/engage.env`.
- **Email, calendars and other integrations** work only once their settings are added to `local/engage.env`.
