// Creates a consistent copy of the SQLite database while the app keeps running.
//   bun apps/backend/src/db/backup-cli.ts [target.sqlite]
//
// In WAL mode a plain file copy can miss recent changes or be corrupt: `VACUUM INTO` reads the
// database through the WAL and writes a compact, self-contained snapshot. The copy is verified
// as an independent file before the script reports success.
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { Database } from 'bun:sqlite';

const sourcePath = resolve(Bun.env.DATABASE_PATH ?? './data/app.sqlite');
const defaultTarget = `${sourcePath.replace(/\.sqlite$/, '')}-${new Date().toISOString().slice(0, 10)}.backup.sqlite`;
const targetPath = resolve(process.argv[2] ?? defaultTarget);

if (!existsSync(sourcePath)) {
  console.error(`База не найдена: ${sourcePath} (задайте DATABASE_PATH)`);
  process.exit(1);
}
// A backup must never replace the database it is made from or an older backup.
if (targetPath === sourcePath || existsSync(targetPath)) {
  console.error(`Файл уже существует, перезапись невозможна: ${targetPath}`);
  process.exit(1);
}
mkdirSync(dirname(targetPath), { recursive: true });

const source = new Database(sourcePath, { readonly: true });
source.exec(`VACUUM INTO '${targetPath.replaceAll("'", "''")}'`);
source.close();

const copy = new Database(targetPath, { readonly: true });
const integrity = copy.query('PRAGMA integrity_check').get() as { integrity_check: string } | null;
const brokenForeignKeys = copy.query('PRAGMA foreign_key_check').all();
const migrations = copy.query('SELECT count(*) AS count FROM __drizzle_migrations').get() as {
  count: number;
} | null;
copy.close();

if (integrity?.integrity_check !== 'ok' || brokenForeignKeys.length > 0) {
  // A copy that failed verification must not be mistaken for a usable backup later.
  rmSync(targetPath, { force: true });
  console.error(`Копия не согласована (integrity_check: ${integrity?.integrity_check}) и удалена`);
  process.exit(1);
}
console.info(
  `Резервная копия создана: ${targetPath} (${Math.round(statSync(targetPath).size / 1024)} КБ, миграций: ${migrations?.count})`,
);
