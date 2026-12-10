import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { Database } from 'bun:sqlite';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';

import * as schema from './schema.js';

export type Db = BunSQLiteDatabase<typeof schema>;
export type SqliteClient = Database;

export const MIGRATIONS_FOLDER = resolve(import.meta.dir, '../../drizzle');

/**
 * The database file exists but cannot be used: it belongs to another user, the volume is mounted
 * read-only, or the file is not a database. A deployment problem, reported as one line.
 */
export class DatabaseOpenError extends Error {
  constructor(path: string, options: { cause: unknown }) {
    const reason = options.cause instanceof Error ? options.cause.message : String(options.cause);
    const hint = /readonly|unable to open|permission|CANTOPEN/i.test(reason)
      ? ' Проверьте владельца и права доступа к файлу и его каталогу.'
      : '';
    super(`Не удалось открыть базу данных ${path}: ${reason}.${hint}`, options);
    this.name = 'DatabaseOpenError';
  }
}

/**
 * Opens the SQLite database with the pragmas the app relies on:
 *  - WAL: readers don't block the writer and the writer doesn't block them;
 *  - foreign_keys: SQLite enforces referential integrity (off by default);
 *  - busy_timeout: writers wait instead of failing immediately with SQLITE_BUSY.
 *
 * The result is guaranteed to be writable: a read-only database would otherwise surface much
 * later, as a stack trace from the sync worker.
 */
export function openDatabase(path: string): { client: SqliteClient; db: Db } {
  if (path !== ':memory:') {
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  let client: SqliteClient;
  try {
    client = new Database(path, { create: true, strict: true });
  } catch (error) {
    throw new DatabaseOpenError(path, { cause: error });
  }
  try {
    client.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
    `);
    // BEGIN IMMEDIATE takes a write lock; ROLLBACK leaves the database exactly as it was.
    client.exec('BEGIN IMMEDIATE; ROLLBACK;');
  } catch (error) {
    client.close();
    throw new DatabaseOpenError(path, { cause: error });
  }
  const db = drizzle(client, { schema });
  return { client, db };
}

/** Applies all pending migrations from apps/backend/drizzle. */
export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

/**
 * Runs `fn` as one ACID transaction. `fn` MUST be synchronous and must not await anything:
 * bun:sqlite is synchronous, so nothing else can interleave with the transaction. Use the
 * sync query methods (`.all()`, `.get()`, `.run()`) of the Drizzle instance inside.
 */
export function withTransaction<T>(client: SqliteClient, fn: () => T): T {
  return client.transaction(fn)();
}
