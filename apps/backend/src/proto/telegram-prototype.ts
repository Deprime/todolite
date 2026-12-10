/**
 * Этап 0 — технический прототип Telegram-интеграции.
 *
 * Отдельный маленький сервер без базы данных и без бизнес-логики приложения. Он проверяет на
 * НАСТОЯЩЕМ боте то, что нельзя проверить моками (спецификация, §13.1, §27):
 *
 *   1. публикация сообщения через Mini App (shareMessage с prepared message и switchInlineQuery);
 *   2. приходит ли chosen_inline_result и есть ли в нём inline_message_id;
 *   3. сохранение идентификатора между перезапусками;
 *   4. редактирование опубликованного сообщения через editMessageText;
 *   5. отправка в личный и в групповой чат (бот не добавляется в группу);
 *   6. открытие Mini App по deep link;
 *   7. резервная регистрация сообщения через callback_query.
 *
 * Запуск (нужны токен бота и публичный HTTPS-адрес этого сервера):
 *
 *   TELEGRAM_BOT_TOKEN=123:abc PROTO_PUBLIC_URL=https://example.com PROTO_APP_SHORT_NAME=myapp \
 *     bun run proto
 *
 * Пошаговый чеклист — в docs/TELEGRAM.md, раздел «Ручная проверка прототипа».
 *
 * Прототип однопользовательский: первым Telegram-пользователем, открывшим страницу, становится
 * владелец, и после этого страница отвечает только ему. initData проверяется так же, как в
 * приложении, и никогда не выводится в лог.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Bot, InlineKeyboard } from 'grammy';
import type { InlineQueryResultArticle } from 'grammy/types';
import { z } from 'zod';

import { verifyInitData } from '../utils/telegram-init-data.js';
import { renderPrototypePage } from './prototype-page.js';

// ── Настройка ──────────────────────────────────────────────────────────────────────────

const QUERY_PREFIX = 'proto_';
const CALLBACK_PREFIX = 'proto:';
const START_PARAM_PREFIX = 'proto_';
const INIT_DATA_MAX_AGE_SEC = 24 * 60 * 60;
const MAX_EVENTS = 300;
const STATE_PATH = resolve(import.meta.dir, '../../../data/prototype-state.json');

const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]+$/, 'ожидает вида 123456789:ABC-DEF…'),
  /** Публичный HTTPS-адрес, по которому Telegram открывает страницу прототипа. */
  PROTO_PUBLIC_URL: z.url(),
  /** Короткое имя Mini App, созданного в BotFather (его URL на время проверки = PROTO_PUBLIC_URL). */
  PROTO_APP_SHORT_NAME: z.string().regex(/^[a-z0-9_]{1,64}$/i),
  HOST: z.string().optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Сертификат и ключ: HTTPS напрямую от Bun, когда нет reverse proxy. */
  PROTO_TLS_CERT: z.string().optional(),
  PROTO_TLS_KEY: z.string().optional(),
});

const parsedEnv = envSchema.safeParse(process.env);
if (!parsedEnv.success) {
  console.error(
    [
      'Прототип не запущен. Исправьте переменные окружения:',
      ...parsedEnv.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`),
      'Пример запуска — в начале файла telegram-prototype.ts и в docs/TELEGRAM.md.',
    ].join('\n'),
  );
  process.exit(1);
}
const config = parsedEnv.data;

const MESSAGE_TEXT = [
  '🧪 Прототип TodoLite',
  'Проект: Проверка публикации',
  '',
  '⬜ Отправить это сообщение в чат',
  '🕒 Дождаться обновления от бота',
  '✅ Убедиться, что текст изменился',
  '',
  'Выполнено: 1 из 3 (33%)',
].join('\n');

const EDITED_TEXT = [
  '🧪 Прототип TodoLite — обновлено ботом',
  '',
  'Если вы видите этот текст, editMessageText работает для данного типа сообщения.',
  '',
  '✅ Отправить это сообщение в чат',
  '✅ Дождаться обновления от бота',
  '✅ Убедиться, что текст изменился',
  '',
  'Выполнено: 3 из 3 (100%)',
].join('\n');

// ── Состояние: журнал событий и найденные идентификаторы сообщений ─────────────────────

type Check =
  | 'prepared_saved'
  | 'share_message_callback'
  | 'chosen_inline_result'
  | 'inline_message_id'
  | 'message_edited'
  | 'callback_registered'
  | 'deep_link_opened';

interface Target {
  inlineMessageId?: string;
  chatId?: number;
  messageId?: number;
  /** Как было получено: chosen_inline_result или callback_query. */
  source: string;
  at: string;
}

interface State {
  ownerTelegramId: number | null;
  /** Момент (ISO), когда подтверждение получено впервые; отсутствует — пока не подтверждено. */
  checks: Partial<Record<Check, string>>;
  targets: Record<string, Target>;
  events: Array<{ at: string; type: string; detail: unknown }>;
}

function loadState(): State {
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf8')) as State;
  } catch {
    return { ownerTelegramId: null, checks: {}, targets: {}, events: [] };
  }
}

const state = loadState();

function save(): void {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

function record(type: string, detail: unknown): void {
  const at = new Date().toISOString();
  state.events.push({ at, type, detail });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  save();
  console.log(`[${at}] ${type} ${JSON.stringify(detail)}`);
}

function check(name: Check): void {
  if (!state.checks[name]) {
    state.checks[name] = new Date().toISOString();
    save();
    console.log(`✔ подтверждено: ${name}`);
  }
}

function targetKey(target: Omit<Target, 'source' | 'at'>): string {
  return target.inlineMessageId ?? `${target.chatId}:${target.messageId}`;
}

function rememberTarget(target: Target): void {
  state.targets[targetKey(target)] = target;
  save();
}

// ── Бот ────────────────────────────────────────────────────────────────────────────────

const bot = new Bot(config.TELEGRAM_BOT_TOKEN);
// Ни один вызов API не должен висеть вечно.
bot.api.config.use(async (previous, method, payload, signal) => {
  const timeout = AbortSignal.timeout(20_000);
  const combined = signal ? AbortSignal.any([signal as unknown as AbortSignal, timeout]) : timeout;
  return previous(method, payload, combined as unknown as typeof signal);
});

let me: Awaited<ReturnType<typeof bot.api.getMe>>;
try {
  me = await bot.api.getMe();
} catch (error) {
  // grammy's message names the method and Telegram's answer, never the token.
  console.error(
    `Не удалось связаться с Telegram (getMe): ${(error as Error).message}\n` +
      'Проверьте TELEGRAM_BOT_TOKEN и доступ к api.telegram.org.',
  );
  process.exit(1);
}
if (!me.username) {
  console.error('У бота нет username: deep links вида https://t.me/<bot>/<app> невозможны.');
  process.exit(1);
}
const deepLinkBase = `https://t.me/${me.username}/${config.PROTO_APP_SHORT_NAME}`;

bot.use(async (tc, next) => {
  console.log(
    `[${new Date().toISOString()}] update ${tc.update.update_id}: ${Object.keys(tc.update)
      .filter((key) => key !== 'update_id')
      .join(', ')}`,
  );
  await next();
});

bot.command('start', async (tc) => {
  await tc.reply('🧪 Прототип публикации TodoLite', {
    reply_markup: new InlineKeyboard().url(
      'Открыть прототип по deep link',
      `${deepLinkBase}?startapp=${START_PARAM_PREFIX}from_bot`,
    ),
  });
});

bot.on('inline_query', async (tc) => {
  const query = tc.inlineQuery.query.trim();
  record('inline_query', { query });
  const nonce = query.startsWith(QUERY_PREFIX) ? query.slice(QUERY_PREFIX.length) : '';
  if (!/^[\w-]{8,64}$/.test(nonce)) {
    await tc.answerInlineQuery([]);
    return;
  }

  const keyboard = new InlineKeyboard()
    .url('Открыть по deep link', `${deepLinkBase}?startapp=${START_PARAM_PREFIX}${nonce}`)
    .text('Подключить обновления', `${CALLBACK_PREFIX}${nonce}`);
  const article: InlineQueryResultArticle = {
    type: 'article',
    id: nonce,
    title: '🧪 Прототип TodoLite',
    input_message_content: { message_text: MESSAGE_TEXT },
    reply_markup: keyboard,
  };
  // Без кеширования и персонально: каждый выбранный результат — отдельная попытка.
  await tc.answerInlineQuery([article], { is_personal: true, cache_time: 0 });
});

bot.on('chosen_inline_result', async (tc) => {
  const { result_id, inline_message_id, query } = tc.chosenInlineResult;
  record('chosen_inline_result', {
    resultId: result_id,
    query,
    // Ключевой вопрос прототипа: Telegram присылает inline_message_id не всегда.
    hasInlineMessageId: Boolean(inline_message_id),
  });
  check('chosen_inline_result');
  if (!inline_message_id) return;

  rememberTarget({
    inlineMessageId: inline_message_id,
    source: `chosen_inline_result (result ${result_id})`,
    at: new Date().toISOString(),
  });
  check('inline_message_id');
  await editTargets([{ inlineMessageId: inline_message_id }]);
});

bot.on('callback_query', async (tc) => {
  const callback = tc.callbackQuery;
  const message = callback.message;
  const chatId = message && 'chat' in message ? message.chat.id : undefined;
  const messageId = message && 'message_id' in message ? message.message_id : undefined;
  record('callback_query', {
    data: callback.data,
    hasInlineMessageId: Boolean(callback.inline_message_id),
    hasChatAndMessageId: chatId !== undefined && messageId !== undefined,
  });

  const target = callback.inline_message_id
    ? { inlineMessageId: callback.inline_message_id }
    : chatId !== undefined && messageId !== undefined
      ? { chatId, messageId }
      : null;
  await tc.answerCallbackQuery({
    text: target ? 'Обновления подключены' : 'Сообщение не определено',
  });
  if (!callback.data?.startsWith(CALLBACK_PREFIX) || !target) return;

  rememberTarget({ ...target, source: 'callback_query', at: new Date().toISOString() });
  check('callback_registered');
  await editTargets([target]);
});

bot.on('message', async (tc) => {
  if (tc.chat.type === 'private') await tc.reply('Отправьте /start');
});

bot.catch((error) => {
  record('handler_error', {
    updateId: error.ctx?.update.update_id,
    description: (error.error as { description?: string }).description ?? error.message,
  });
});

/** Редактирует каждое сообщение; «message is not modified» тоже значит, что редактирование доступно. */
async function editTargets(
  targets: Array<{ inlineMessageId?: string; chatId?: number; messageId?: number }>,
): Promise<Array<{ target: string; ok: boolean; answer: string }>> {
  const results = [];
  for (const target of targets) {
    const label = targetKey(target);
    try {
      if (target.inlineMessageId) {
        await bot.api.editMessageTextInline(target.inlineMessageId, EDITED_TEXT);
      } else if (target.chatId !== undefined && target.messageId !== undefined) {
        await bot.api.editMessageText(target.chatId, target.messageId, EDITED_TEXT);
      } else {
        results.push({ target: label, ok: false, answer: 'нет идентификатора' });
        continue;
      }
      check('message_edited');
      record('editMessageText', { target: label, ok: true });
      results.push({ target: label, ok: true, answer: 'отредактировано' });
    } catch (error) {
      record('editMessageText', {
        target: label,
        ok: false,
        errorCode: (error as { error_code?: number }).error_code,
        description: (error as { description?: string }).description ?? String(error),
      });
      results.push({
        target: label,
        ok: false,
        answer: (error as { description?: string }).description ?? String(error),
      });
    }
  }
  return results;
}

// Inline mode и обратную связь включаем через API, когда он это позволяет; иначе — @BotFather.
try {
  await bot.api.setMySettings({
    supports_inline_queries: true,
    inline_query_placeholder: 'Поделиться списком…',
    // 1 = присылать каждый выбранный inline-результат (доставку Telegram всё равно не гарантирует).
    inline_feedback_share_denominator: 1,
  });
  console.log('Настройки бота применены: inline mode + 100% inline feedback');
} catch (error) {
  console.warn(
    `Не удалось применить настройки через API (${(error as Error).message}). ` +
      'Включите вручную: @BotFather → /setinline, /setinlinefeedback → 100%.',
  );
}

// ── HTTP: страница Mini App и несколько эндпоинтов для неё ─────────────────────────────

function authenticate(request: Request): Response | number {
  const initData = request.headers.get('x-telegram-init-data');
  if (!initData) return Response.json({ error: 'Страница открыта не в Telegram' }, { status: 401 });
  try {
    const { user } = verifyInitData(initData, config.TELEGRAM_BOT_TOKEN, INIT_DATA_MAX_AGE_SEC);
    if (state.ownerTelegramId === null) {
      state.ownerTelegramId = user.telegramId;
      save();
      console.log(`Владелец прототипа: @${user.username ?? user.telegramId}`);
    }
    return user.telegramId === state.ownerTelegramId
      ? user.telegramId
      : Response.json({ error: 'Прототип уже открыт другим пользователем' }, { status: 403 });
  } catch {
    return Response.json(
      { error: 'initData недействительно. Откройте страницу заново.' },
      { status: 401 },
    );
  }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

const server = Bun.serve({
  hostname: config.HOST ?? '0.0.0.0',
  port: config.PORT,
  tls:
    config.PROTO_TLS_CERT && config.PROTO_TLS_KEY
      ? { cert: readFileSync(config.PROTO_TLS_CERT), key: readFileSync(config.PROTO_TLS_KEY) }
      : undefined,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/') {
      return new Response(renderPrototypePage(deepLinkBase, START_PARAM_PREFIX), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        },
      });
    }
    if (!pathname.startsWith('/proto/')) return new Response('Not Found', { status: 404 });

    const user = authenticate(request);
    if (typeof user !== 'number') return user;

    let body: Record<string, unknown> = {};
    if (request.method === 'POST') {
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return json({ error: 'Некорректный JSON' }, 400);
      }
    }

    switch (pathname) {
      case '/proto/state':
        return json({
          checks: state.checks,
          targets: state.targets,
          events: state.events.slice(-60).reverse(),
        });

      case '/proto/nonce': {
        const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64url');
        return json({ nonce });
      }

      case '/proto/report':
        record(`page:${String(body.step)}`, body.outcome);
        if (body.step === 'share_message') check('share_message_callback');
        if (body.step === 'opened_by_deep_link') check('deep_link_opened');
        return json({ ok: true });

      case '/proto/prepare': {
        const nonce = String(body.nonce ?? '');
        if (!/^[\w-]{8,64}$/.test(nonce)) return json({ error: 'Нужен nonce' }, 400);
        const article: InlineQueryResultArticle = {
          type: 'article',
          id: `p-${nonce}`,
          title: '🧪 Прототип TodoLite (shareMessage)',
          input_message_content: { message_text: MESSAGE_TEXT },
          reply_markup: new InlineKeyboard()
            .url('Открыть по deep link', `${deepLinkBase}?startapp=${START_PARAM_PREFIX}${nonce}`)
            .text('Подключить обновления', `${CALLBACK_PREFIX}${nonce}`),
        };
        const prepared = await bot.api.savePreparedInlineMessage(user, article, {
          allow_user_chats: true,
          allow_group_chats: true,
          allow_channel_chats: true,
        });
        record('savePreparedInlineMessage', {
          id: prepared.id,
          expiresAt: prepared.expiration_date,
        });
        check('prepared_saved');
        return json({ id: prepared.id, resultId: article.id, nonce });
      }

      case '/proto/edit':
        return json({
          results: await editTargets(
            Object.values(state.targets).map(({ inlineMessageId, chatId, messageId }) => ({
              inlineMessageId,
              chatId,
              messageId,
            })),
          ),
        });

      default:
        return new Response('Not Found', { status: 404 });
    }
  },
});

// ── Запуск ─────────────────────────────────────────────────────────────────────────────

await bot.api.deleteWebhook({ drop_pending_updates: false });
await bot.start({
  allowed_updates: ['message', 'inline_query', 'chosen_inline_result', 'callback_query'],
  onStart: () => console.log('Long polling запущен'),
});

console.log(`
🧪 Прототип публикации TodoLite
Бот:            @${me.username}
Страница:       ${config.PROTO_PUBLIC_URL}
Deep link:      ${deepLinkBase}?startapp=${START_PARAM_PREFIX}from_bot
Журнал:         ${STATE_PATH}
Откройте страницу как Mini App в Telegram и следуйте шагам на ней.
`);

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function shutdown(): Promise<void> {
  console.log('\nОстановка…');
  await bot.stop();
  server.stop(true);
  process.exit(0);
}
