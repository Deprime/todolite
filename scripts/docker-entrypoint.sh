#!/bin/sh
# Container entrypoint: apply pending migrations, then become the server.
# `exec` replaces the shell, so the server keeps PID 1's signals (SIGTERM → graceful shutdown).
set -eu

bun apps/backend/src/db/migrate-cli.ts
exec bun apps/backend/src/index.ts
