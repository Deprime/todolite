// Applies pending migrations and exits. Used at deploy time (Docker entrypoint) and by
// `bun run db:migrate`. The server also runs migrations on startup.
import { resolve } from 'node:path';

import { type SqliteClient, openDatabase, runMigrations } from './client.js';

const path = resolve(Bun.env.DATABASE_PATH ?? './data/app.sqlite');

let client: SqliteClient | undefined;
try {
  const storage = openDatabase(path);
  client = storage.client;
  runMigrations(storage.db);
  console.info(`Migrations applied to ${path}`);
} catch (error) {
  // A database that cannot be opened or migrated is a deployment problem: one line, no stack trace.
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  client?.close();
}
