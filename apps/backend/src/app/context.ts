import type { Logger } from '../utils/logger.js';
import type { AppConfig } from '../config/env.js';
import type { Db, SqliteClient } from '../db/client.js';
import type { TelegramApi } from '../services/telegram-api.js';

/** Shared dependencies passed to routes and services. */
export interface AppContext {
  config: AppConfig;
  db: Db;
  /** Raw bun:sqlite client: used for transactions and the health check. */
  client: SqliteClient;
  /** null when Telegram is not configured (local UI development). */
  telegram: TelegramApi | null;
  logger: Logger;
  /** Injectable clock: tests use it to simulate expiry, retries and backoff. */
  now(): Date;
  /** Wakes the sync worker after a change (no-op when the worker is disabled). */
  wakeSyncWorker(): void;
}

export interface RequestUser {
  id: string;
  telegramId: number;
  sessionId: string;
}

/** Hono context bindings. */
export type AppEnv = {
  Variables: {
    ctx: AppContext;
    user: RequestUser;
    requestId: string;
  };
};
