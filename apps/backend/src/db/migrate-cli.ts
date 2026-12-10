// Applies pending migrations and exits. Used at deploy time (Docker entrypoint) and by
// `bun run db:migrate`. The server also runs migrations on startup.
import { resolve } from 'node:path';

import { openDatabase, runMigrations } from './client.js';

const databasePath = Bun.env.DATABASE_PATH ?? './data/app.sqlite';

const { client, db } = openDatabase(resolve(databasePath));
try {
  runMigrations(db);
  console.info(`Migrations applied to ${resolve(databasePath)}`);
} finally {
  client.close();
}
