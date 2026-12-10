# syntax=docker/dockerfile:1

# ── Dependencies of all workspaces (cached by manifests and lockfile) ──────────
FROM oven/bun:1.4.2 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile

# ── Frontend bundle ────────────────────────────────────────────────────────────
FROM deps AS frontend
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/frontend apps/frontend
RUN bun run --cwd apps/frontend build

# ── Runtime: Bun, production dependencies, backend sources and the bundle ─────
# The backend runs TypeScript directly, so there is no compile step for it.
FROM oven/bun:1.4.2-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/app/data/app.sqlite \
    FRONTEND_DIST_PATH=/app/apps/frontend/dist

COPY package.json bun.lock ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile --production

COPY packages/shared packages/shared
COPY apps/backend/src apps/backend/src
COPY apps/backend/drizzle apps/backend/drizzle
COPY --from=frontend /app/apps/frontend/dist apps/frontend/dist
COPY --chmod=0555 scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# The image starts as root on purpose. Managed platforms (Railway, for one) mount volumes as
# root, which a non-root user cannot write to; the entrypoint hands the data directory to `bun`
# and switches to that user before anything else runs. `su-exec` does the switch with `exec`, so
# the server keeps PID 1 and receives SIGTERM itself.
# No VOLUME instruction on purpose: Railway rejects the whole build because of it. The data
# directory is /app/data everywhere — docker-compose.yml names a volume there, and on Railway the
# volume is attached in the service settings.
RUN apk add --no-cache su-exec \
    && mkdir -p /app/data \
    && chown bun:bun /app/data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then((response) => process.exit(response.ok ? 0 : 1), () => process.exit(1))"]

# Migrations run here, on every start, before the server accepts traffic.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
