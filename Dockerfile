# Local copy of Detent Engage: one container with the API, a SQLite database and Caddy standing in for IIS.
# Production is unchanged (Windows, IIS, SQL Server); see docs/LOCAL-COPY.md.
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Caddy stands in for IIS. It is one self-contained program, copied in rather than installed.
FROM caddy:2.10 AS web

FROM node:24-bookworm-slim
COPY --from=web /usr/bin/caddy /usr/local/bin/caddy
WORKDIR /app
COPY --from=build /app /app
RUN corepack enable
# The same features as Dev (engage-dev); local/engage.env can override any of these.
ENV NODE_ENV=development \
    DB_ENGINE=sqlite \
    SQLITE_PATH=/data/engage.sqlite \
    STORAGE_PATH=/data/uploads \
    PORT=3001 \
    HOST=0.0.0.0 \
    PUBLIC_ORIGIN=http://localhost:8080 \
    ENGAGE_CAPABILITIES=guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails
EXPOSE 8080
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:8080/api/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["bash","/app/local/start.sh"]
