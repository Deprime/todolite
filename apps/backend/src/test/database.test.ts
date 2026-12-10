import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseOpenError, openDatabase } from '../db/client.js';

const dirs: string[] = [];

afterEach(async () => {
  // bun:sqlite keeps a file locked until its prepared statements are collected.
  await Bun.sleep(0);
  Bun.gc(true);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempPath(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'todolite-db-'));
  dirs.push(dir);
  return join(dir, name);
}

function openExpectingError(path: string): unknown {
  try {
    openDatabase(path);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('openDatabase', () => {
  test('opens a database that can be written to', () => {
    const { client } = openDatabase(tempPath('ok.sqlite'));
    client.query('CREATE TABLE probe (id INTEGER)').run();
    client.close();
  });

  test('reports a file that is not a database by its path, not as a SQLite stack trace', () => {
    const path = tempPath('garbage.sqlite');
    writeFileSync(path, 'this is not a sqlite file');

    const error = openExpectingError(path);

    expect(error).toBeInstanceOf(DatabaseOpenError);
    expect((error as Error).message).toContain(path);
  });

  // chmod(444) does not make a file read-only for SQLite on Windows; the case is exercised
  // there by the Docker image instead (a root-owned volume under a non-root user).
  test.skipIf(process.platform === 'win32')(
    'rejects a database it cannot write to instead of failing later in the worker',
    () => {
      const path = tempPath('readonly.sqlite');
      openDatabase(path).client.close();
      chmodSync(path, 0o444);

      const error = openExpectingError(path);

      expect(error).toBeInstanceOf(DatabaseOpenError);
      expect((error as Error).message).toContain('Не удалось открыть базу данных');
    },
  );
});
