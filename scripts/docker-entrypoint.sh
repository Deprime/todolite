#!/bin/sh
# Container entrypoint: make the data directory writable, apply pending migrations, become the
# server. `exec` replaces the shell, so the server keeps PID 1's signals (SIGTERM → graceful stop).
set -eu

# The image starts as root because managed platforms mount volumes as root. Hand the data
# directory over, then re-run this script as the runtime user: nothing else ever runs as root.
if [ "$(id -u)" = "0" ]; then
  chown -R bun:bun /app/data
  exec su-exec bun:bun "$0" "$@"
fi

bun apps/backend/src/db/migrate-cli.ts
exec bun apps/backend/src/index.ts
