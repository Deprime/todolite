import type { Bot } from 'grammy';

import type { AppContext } from '../app/context.js';
import { ConfigError } from '../config/env.js';
import { MESSAGES } from '../config/messages.js';
import { TELEGRAM_WEBHOOK_PATH } from '../config/paths.js';
import { buildMiniAppDeepLink } from '../services/links.js';
import { classifyTelegramError, type TelegramApiError } from '../services/telegram-api.js';
import { ALLOWED_UPDATES, POLLING_TIMEOUT_SEC } from './index.js';

export interface BotHandle {
  stop(): Promise<void>;
}

/** Waits before the first retries to reach Telegram; the last one repeats until it answers. */
export const BOT_START_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 60_000] as const;

export interface RetryOptions {
  /** Aborting ends the waiting; `attempt` itself is not interrupted. */
  signal: AbortSignal;
  /** Delays before the 1st, 2nd, … retry. Defaults to `BOT_START_RETRY_DELAYS_MS`. */
  delaysMs?: readonly number[];
  onRetry?(failure: TelegramApiError, delayMs: number): void;
}

/**
 * Repeats `attempt` while Telegram is unreachable — a dropped connection, a timeout, a 5xx or
 * flood control. Everything else is final: a rejected request (4xx) never succeeds on retry.
 */
export async function retryWhileUnreachable<T>(
  attempt: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const delays = options.delaysMs ?? BOT_START_RETRY_DELAYS_MS;
  for (let retry = 0; ; retry++) {
    try {
      return await attempt();
    } catch (error) {
      // The bot answered and the application dislikes the answer: not a connectivity problem.
      if (error instanceof ConfigError) throw error;
      const failure = classifyTelegramError(error, 'getMe');
      if (failure.kind !== 'temporary') throw error;
      const delayMs = delays[Math.min(retry, delays.length - 1)]!;
      options.onRetry?.(failure, delayMs);
      await sleep(delayMs, options.signal);
    }
  }
}

/** Resolves after `ms`; rejects with the abort reason if `signal` is already aborted or fires. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error('Aborted'));
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
  });
}

const BOT_COMMANDS = [
  { command: 'app', description: 'Открыть приложение' },
  { command: 'help', description: 'Как пользоваться' },
] as const;

/** Menu button, command list and inline settings. Every step is best-effort and logged. */
async function configureBotProfile(bot: Bot, ctx: AppContext): Promise<void> {
  const logger = ctx.logger.child('bot');
  const telegram = ctx.telegram;
  if (!telegram) return;

  // The persistent menu button that opens the Mini App.
  try {
    await telegram.setMiniAppMenuButton(MESSAGES.bot.openApp, buildMiniAppDeepLink(ctx));
  } catch (error) {
    logger.warn('Could not set the menu button', { error });
  }

  try {
    await bot.api.setMyCommands([...BOT_COMMANDS]);
  } catch (error) {
    logger.warn('Could not set the command list', { error });
  }

  if (ctx.config.applyBotSettings) {
    try {
      await telegram.applyBotSettings({
        inlineQueryPlaceholder: MESSAGES.share.inlineQueryPlaceholder,
      });
    } catch (error) {
      // Bot API 10.5+ only. The manual equivalent is always available.
      logger.warn(
        'Could not apply bot settings automatically. Enable inline mode (/setinline) and ' +
          'inline feedback (/setinlinefeedback) via @BotFather.',
        { error },
      );
    }
  }
}

/**
 * Starts long polling and resolves once it is running.
 *
 * grammY's `start` resolves only when the bot stops, so it is never awaited: `onStart` is what
 * makes the bot "running". A rejection is final (401, 409 — network errors are retried by grammY
 * itself): before `onStart` it fails the start, after it `onStopped` reports a dead bot.
 */
function startLongPolling(
  bot: Bot,
  callbacks: { onStart(): void; onStopped(error: unknown): void },
): Promise<void> {
  return new Promise((resolve, reject) => {
    let running = false;
    bot
      .start({
        timeout: POLLING_TIMEOUT_SEC,
        allowed_updates: [...ALLOWED_UPDATES],
        onStart: () => {
          running = true;
          callbacks.onStart();
          resolve();
        },
      })
      .catch((error: unknown) => {
        if (running) callbacks.onStopped(error);
        else reject(error);
      });
  });
}

/**
 * Starts the bot in exactly one mode — long polling in development, webhook in production —
 * and returns a handle for the graceful shutdown.
 *
 * While Telegram is unreachable the start is retried in the background: the Mini App keeps
 * serving, only publishing waits for the connection.
 */
export async function startBot(
  bot: Bot,
  ctx: AppContext,
  options: { signal: AbortSignal; delaysMs?: readonly number[] },
): Promise<BotHandle> {
  const logger = ctx.logger.child('bot');
  return retryWhileUnreachable(
    async () => {
      // Validates the token and lets us check the username before accepting any traffic.
      const me = await bot.api.getMe();
      const actualUsername = me.username?.toLowerCase();

      const expectedUsername = ctx.config.botUsername?.toLowerCase();
      if (expectedUsername && actualUsername !== expectedUsername) {
        throw new ConfigError(
          `TELEGRAM_BOT_USERNAME=${ctx.config.botUsername} не совпадает с username бота (@${me.username ?? 'без username'})`,
        );
      }

      if (ctx.config.botMode === 'webhook') {
        if (!ctx.config.appUrl || !ctx.config.webhookSecret) {
          throw new ConfigError('BOT_MODE=webhook требует APP_URL и TELEGRAM_WEBHOOK_SECRET');
        }
        const url = `${ctx.config.appUrl}${TELEGRAM_WEBHOOK_PATH}`;
        await bot.api.setWebhook(url, {
          secret_token: ctx.config.webhookSecret,
          allowed_updates: [...ALLOWED_UPDATES],
        });
        logger.info('Webhook registered', { url });
      } else {
        // Long polling and a webhook must never run at the same time.
        await bot.api.deleteWebhook({ drop_pending_updates: false });
        await startLongPolling(bot, {
          onStart: () => logger.info('Long polling started'),
          onStopped: (error) =>
            logger.error('Long polling stopped: the bot no longer receives updates', { error }),
        });
      }

      await configureBotProfile(bot, ctx);

      return {
        stop: async () => {
          if (bot.isRunning()) await bot.stop();
        },
      };
    },
    {
      signal: options.signal,
      delaysMs: options.delaysMs,
      onRetry: (failure, delayMs) =>
        logger.warn(`Telegram is unreachable, next attempt in ${Math.round(delayMs / 1000)} s`, {
          error: failure,
        }),
    },
  );
}
