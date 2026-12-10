import { resolve } from 'node:path';

import { webhookCallback } from 'grammy';

import { createApp } from './app.js';
import type { AppContext } from './app/context.js';
import { attachBotHandlers, createBotClient } from './bot/index.js';
import { type BotHandle, startBot } from './bot/lifecycle.js';
import { type AppConfig, ConfigError, loadConfig } from './config/env.js';
import { type Db, type SqliteClient, openDatabase, runMigrations } from './db/client.js';
import { createGrammyTelegramApi } from './services/grammy-telegram-api.js';
import { createRootLogger, type Logger } from './utils/logger.js';
import { SyncWorker } from './workers/sync-worker.js';

async function main(): Promise<void> {
  const logger = createRootLogger({ isProduction: Bun.env.NODE_ENV === 'production' });

  // The app refuses to start on an invalid environment (e.g. DEV_AUTH_ENABLED in production).
  let config;
  try {
    config = loadConfig(Bun.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  if (config.telegramEnabled && !Bun.env.SESSION_SECRET) {
    logger.warn(
      'SESSION_SECRET is not set: the development fallback is used, so encrypted invitation ' +
        'and share links are tied to it. Set SESSION_SECRET before going to production.',
    );
  }

  // Migrations run on startup: a fresh deployment is ready as soon as the process is up.
  const { client, db } = openStorage(config, logger);

  // The bot client comes first: the application context exposes its API to the services.
  const bot = createBotClient(config);
  const ctx: AppContext = {
    config,
    db,
    client,
    telegram: bot ? createGrammyTelegramApi(bot.api) : null,
    logger,
    now: () => new Date(),
    wakeSyncWorker: () => worker?.kick(),
  };
  if (bot) attachBotHandlers(bot, ctx);

  const webhookHandler =
    bot && config.botMode === 'webhook' && config.webhookSecret
      ? webhookCallback(bot, 'hono', { secretToken: config.webhookSecret })
      : undefined;

  const app = createApp(ctx, {
    webhookHandler,
    isSyncWorkerRunning: () => worker !== null,
  });
  const worker = ctx.telegram && config.syncWorkerEnabled ? new SyncWorker(ctx) : null;

  let server;
  try {
    server = Bun.serve({
      hostname: config.host,
      port: config.port,
      fetch: app.fetch,
      idleTimeout: 60,
      error: (error) => {
        logger.error('Unhandled server error', { error });
        return Response.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' } },
          { status: 500 },
        );
      },
    });
  } catch (error) {
    // A busy port is a deployment problem, not a bug: one line instead of a stack trace.
    if (isPortBusyError(error)) {
      logger.error(`Port ${config.port} is already in use. Stop the other process or set PORT.`);
      client.close();
      process.exit(1);
    }
    throw error;
  }

  // The bot starts in the background: Telegram may be unreachable right now, and the Mini App
  // must serve regardless. Only a final failure (rejected token, wrong username) stops the app.
  const botAbort = new AbortController();
  let botHandle: BotHandle | null = null;
  if (bot) {
    startBot(bot, ctx, { signal: botAbort.signal }).then(
      (handle) => {
        botHandle = handle;
      },
      (error: unknown) => {
        if (botAbort.signal.aborted) return;
        logger.error('Bot could not start', { error });
        client.close();
        process.exit(1);
      },
    );
  }
  worker?.start();

  logger.info('Server started', {
    url: `http://${config.host}:${server.port}${config.botMode !== 'off' ? ' (bot: ' + config.botMode + ')' : ''}`,
    syncWorker: worker !== null,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down', { signal });
    try {
      // Order matters: stop intake, let the worker finish its current job, close storage.
      botAbort.abort();
      await botHandle?.stop();
      await server.stop();
      await worker?.stop();
      client.close();
      logger.info('Shutdown complete');
      process.exit(0);
    } catch (error) {
      logger.error('Shutdown failed', { error });
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

/** Opens the database and applies migrations. A database that cannot be used stops the app. */
function openStorage(config: AppConfig, logger: Logger): { client: SqliteClient; db: Db } {
  try {
    const storage = openDatabase(resolve(config.databasePath));
    runMigrations(storage.db);
    return storage;
  } catch (error) {
    // A deployment problem, not a bug: one line naming the file instead of a stack trace.
    logger.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

/** Bun reports a taken port as EADDRINUSE (or "address already in use" on some systems). */
function isPortBusyError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EADDRINUSE') return true;
  return (
    error instanceof Error &&
    /address already in use|port .* is (?:already )?in use/i.test(error.message)
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
