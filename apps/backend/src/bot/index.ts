import { type ApiClientOptions, Bot, InlineKeyboard } from 'grammy';

import type { AppContext } from '../app/context.js';
import { MESSAGES } from '../config/messages.js';
import type { AppConfig } from '../config/env.js';
import { buildMiniAppDeepLink, parseBotStartPayload } from '../services/links.js';
import { TelegramPublicationService } from '../services/telegram-publication-service.js';

/** No API call may hang forever: it would stall the sync worker and the shutdown. */
export const API_TIMEOUT_MS = 20_000;
/**
 * Server-side wait of one long poll. It has to end before the client timeout: an idle poll must
 * finish with Telegram's empty answer, not with a cancelled request followed by a pause.
 */
export const POLLING_TIMEOUT_SEC = (API_TIMEOUT_MS - 5_000) / 1000;

/** Only the update types the bot handles are requested from Telegram. */
export const ALLOWED_UPDATES = [
  'message',
  'inline_query',
  'chosen_inline_result',
  'callback_query',
] as const;

/**
 * grammy client of the configured bot, or null when the bot is off. Handlers are attached
 * separately (see attachBotHandlers) because they need the application context, which itself
 * needs the client's API. `client` is the transport configuration; tests replace `fetch`.
 */
export function createBotClient(config: AppConfig, client: ApiClientOptions = {}): Bot | null {
  const { botToken, botMode } = config;
  if (!config.telegramEnabled || !botToken || botMode === 'off') return null;

  const bot = new Bot(botToken, { client });
  bot.api.config.use(async (previous, method, payload, signal) => {
    // grammy types the signal with a polyfill's AbortSignal: cast at the boundary.
    const combined = signal
      ? AbortSignal.any([signal as unknown as AbortSignal, AbortSignal.timeout(API_TIMEOUT_MS)])
      : AbortSignal.timeout(API_TIMEOUT_MS);
    return previous(method, payload, combined as unknown as typeof signal);
  });
  return bot;
}

/**
 * Telegram redelivers updates on failures and retries. A bounded set of recently seen
 * update_id's makes every handler idempotent across redeliveries; database-level uniqueness
 * (publication indexes, the membership unique index) is the second line of defence.
 */
function createUpdateDedupe(capacity: number): (updateId: number) => boolean {
  const seen = new Set<number>();
  const order: number[] = [];
  return (updateId) => {
    if (seen.has(updateId)) return true;
    seen.add(updateId);
    order.push(updateId);
    if (order.length > capacity) seen.delete(order.shift()!);
    return false;
  };
}

function openAppKeyboard(ctx: AppContext, startapp?: string): InlineKeyboard {
  return new InlineKeyboard().url(MESSAGES.bot.openApp, buildMiniAppDeepLink(ctx, startapp));
}

/** Registers commands, inline/callback handlers and the error boundary. */
export function attachBotHandlers(bot: Bot, ctx: AppContext): void {
  const publications = new TelegramPublicationService(ctx);
  const wasSeen = createUpdateDedupe(512);

  bot.use(async (tc, next) => {
    if (wasSeen(tc.update.update_id)) return;
    await next();
  });

  bot.command('start', async (tc) => {
    // t.me/<bot>?start=<payload> deep links are forwarded to the Mini App as startapp.
    await tc.reply(MESSAGES.bot.welcome, {
      reply_markup: openAppKeyboard(ctx, parseBotStartPayload(tc.match)),
    });
  });

  bot.command('app', async (tc) => {
    await tc.reply(MESSAGES.bot.openApp, { reply_markup: openAppKeyboard(ctx) });
  });

  bot.command('help', async (tc) => {
    await tc.reply(MESSAGES.bot.help, {
      reply_markup: new InlineKeyboard().url(MESSAGES.bot.helpButton, buildMiniAppDeepLink(ctx)),
    });
  });

  // Fallback publishing flow: the query is «share_<attemptId>» from switchInlineQuery.
  bot.on('inline_query', async (tc) => {
    await publications.handleInlineQuery({
      inlineQueryId: tc.inlineQuery.id,
      query: tc.inlineQuery.query,
      fromTelegramId: tc.from.id,
    });
  });

  // Preferred registration path. Telegram does not guarantee these updates, and
  // inline_message_id is only present when the message carries an inline keyboard.
  bot.on('chosen_inline_result', (tc) => {
    const outcome = publications.registerChosenResult({
      resultId: tc.chosenInlineResult.result_id,
      fromTelegramId: tc.from.id,
      inlineMessageId: tc.chosenInlineResult.inline_message_id,
    });
    ctx.logger.info('chosen_inline_result', {
      outcome,
      resultId: tc.chosenInlineResult.result_id,
      hasInlineMessageId: Boolean(tc.chosenInlineResult.inline_message_id),
    });
  });

  // Fallback registration path: the «Подключить обновления» button under the message.
  bot.on('callback_query', async (tc) => {
    const message = tc.callbackQuery.message;
    const outcome = publications.registerByCallback({
      data: tc.callbackQuery.data ?? '',
      inlineMessageId: tc.callbackQuery.inline_message_id,
      chatId: message && 'chat' in message ? message.chat.id : undefined,
      messageId: message && 'message_id' in message ? message.message_id : undefined,
    });
    // Always answer: the client shows a progress indicator until answerCallbackQuery.
    const connected =
      outcome === 'registered' || outcome === 'reactivated' || outcome === 'already_registered';
    await tc.answerCallbackQuery({
      text: connected ? MESSAGES.bot.updatesConnected : MESSAGES.bot.updatesConnectFailed,
    });
  });

  bot.on('message', async (tc) => {
    if (tc.chat.type === 'private') {
      await tc.reply(MESSAGES.bot.fallback, { reply_markup: openAppKeyboard(ctx) });
    }
  });

  bot.catch((error) => {
    ctx.logger.error('Bot handler failed', {
      updateId: error.ctx?.update.update_id,
      error: error.error,
    });
  });
}

/** Client with handlers attached. */
export function createBot(ctx: AppContext): Bot | null {
  const bot = createBotClient(ctx.config);
  if (bot) attachBotHandlers(bot, ctx);
  return bot;
}
