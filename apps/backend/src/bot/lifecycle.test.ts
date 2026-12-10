import { describe, expect, test } from 'bun:test';

import { buildMiniAppUrl } from '@todolite/shared/constants';
import { type ApiClientOptions, GrammyError } from 'grammy';

import { TELEGRAM_WEBHOOK_PATH } from '../config/paths.js';
import { ConfigError } from '../config/env.js';
import { classifyTelegramError, TelegramApiError } from '../services/telegram-api.js';
import type { Logger } from '../utils/logger.js';
import {
  createTestContext,
  TEST_APP_SHORT_NAME,
  TEST_APP_URL,
  TEST_BOT_USERNAME,
} from '../test/helpers.js';
import {
  ALLOWED_UPDATES,
  API_TIMEOUT_MS,
  POLLING_TIMEOUT_SEC,
  attachBotHandlers,
  createBotClient,
} from './index.js';
import { BOT_START_RETRY_DELAYS_MS, retryWhileUnreachable, startBot } from './lifecycle.js';

/** What Bun's fetch throws when the host does not answer. */
const networkError = new TypeError('Unable to connect. Is the computer able to access the url?');

function rejectedByTelegram(errorCode: number): object {
  return { error_code: errorCode, description: 'Unauthorized' };
}

describe('classifyTelegramError', () => {
  test('a missing response is temporary: worth retrying later', () => {
    const failure = classifyTelegramError(networkError, 'getMe');
    expect(failure.kind).toBe('temporary');
    expect(failure.method).toBe('getMe');
    expect(failure.message).toContain('Unable to connect');
  });

  test('keeps an already classified error', () => {
    const original = new TelegramApiError('not_modified', 'editMessageText');
    expect(classifyTelegramError(original, 'editMessageText')).toBe(original);
  });

  test('"message is not modified" is detected by description', () => {
    const failure = classifyTelegramError(
      { error_code: 400, description: 'Bad Request: message is not modified' },
      'editMessageText',
    );
    expect(failure.kind).toBe('not_modified');
  });

  test('flood control and server errors are temporary', () => {
    expect(classifyTelegramError({ error_code: 429 }, 'getMe').kind).toBe('temporary');
    expect(classifyTelegramError({ error_code: 500 }, 'getMe').kind).toBe('temporary');
  });

  test('retry_after is kept for the backoff', () => {
    const failure = classifyTelegramError(
      { error_code: 429, parameters: { retry_after: 7 } },
      'editMessageText',
    );
    expect(failure.kind).toBe('temporary');
    expect(failure.retryAfterSec).toBe(7);
  });

  test('other 4xx answers are permanent', () => {
    for (const code of [400, 403, 404, 409]) {
      expect(classifyTelegramError(rejectedByTelegram(code), 'getMe').kind).toBe('permanent');
    }
  });
});

describe('retryWhileUnreachable', () => {
  function controller() {
    const abort = new AbortController();
    return { signal: abort.signal, abort: () => abort.abort(new Error('shutting down')) };
  }

  test('returns the result of the first successful attempt', async () => {
    let attempts = 0;
    const result = await retryWhileUnreachable(
      async () => {
        attempts += 1;
        return 'started';
      },
      { signal: controller().signal },
    );
    expect(result).toBe('started');
    expect(attempts).toBe(1);
  });

  test('retries while the network is down and uses the given delays', async () => {
    let attempts = 0;
    const delays: number[] = [];
    const result = await retryWhileUnreachable(
      async () => {
        attempts += 1;
        if (attempts < 3) throw networkError;
        return 'started';
      },
      {
        signal: controller().signal,
        delaysMs: [1, 2],
        onRetry: (_failure, delayMs) => delays.push(delayMs),
      },
    );
    expect(result).toBe('started');
    expect(attempts).toBe(3);
    expect(delays).toEqual([1, 2]);
  });

  test('the last delay repeats until Telegram answers', async () => {
    let attempts = 0;
    const delays: number[] = [];
    await retryWhileUnreachable(
      async () => {
        attempts += 1;
        if (attempts < 5) throw networkError;
      },
      {
        signal: controller().signal,
        delaysMs: [1, 1, 5],
        onRetry: (_failure, delayMs) => delays.push(delayMs),
      },
    );
    expect(delays).toEqual([1, 1, 5, 5]);
    expect(BOT_START_RETRY_DELAYS_MS.at(-1)).toBe(60_000);
  });

  test('a rejected request is final: no retry', async () => {
    let attempts = 0;
    const promise = retryWhileUnreachable(
      async () => {
        attempts += 1;
        throw rejectedByTelegram(401);
      },
      { signal: controller().signal, delaysMs: [1] },
    );
    await expect(promise).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  test('a configuration error is final even though it carries no API response', async () => {
    let attempts = 0;
    const promise = retryWhileUnreachable(
      async () => {
        attempts += 1;
        throw new ConfigError('TELEGRAM_BOT_USERNAME does not match');
      },
      { signal: controller().signal, delaysMs: [1] },
    );
    await expect(promise).rejects.toBeInstanceOf(ConfigError);
    expect(attempts).toBe(1);
  });

  test('shutdown stops the waiting between attempts', async () => {
    const run = controller();
    let attempts = 0;
    const promise = retryWhileUnreachable(
      async () => {
        attempts += 1;
        throw networkError;
      },
      { signal: run.signal, delaysMs: [60_000] },
    );
    run.abort();
    await expect(promise).rejects.toThrow('shutting down');
    expect(attempts).toBe(1);
  });
});

/** One request of the real grammy client, answered by a script instead of the network. */
interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
  signal: AbortSignal | undefined;
}

/** What Telegram sends back when it refuses a call. */
interface Refusal {
  ok: false;
  error_code: number;
  description: string;
}

function isRefusal(error: unknown): error is Refusal {
  return typeof error === 'object' && error !== null && (error as { ok?: unknown }).ok === false;
}

/**
 * api.telegram.org replaced under the real grammy client: everything between `startBot` and the
 * socket is production code, so the tests follow the actual contract of the library — for
 * example, that `start` resolves only once the bot stops. A script returns the `result` field
 * or throws a `Refusal`.
 */
function createTransport(script: (call: ApiCall) => unknown | Promise<unknown>) {
  const calls: ApiCall[] = [];
  // Bun's fetch also has preconnect; the fake has no connections to warm up.
  const fetch: typeof globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const call: ApiCall = {
        method: new URL(String(input)).pathname.split('/').pop()!,
        payload: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        signal: init?.signal ?? undefined,
      };
      calls.push(call);
      try {
        return Response.json({ ok: true, result: await script(call) });
      } catch (error) {
        if (!isRefusal(error)) throw error;
        return Response.json(error, { status: error.error_code });
      }
    },
    { preconnect: () => {} },
  );
  const options: ApiClientOptions = { fetch };
  return {
    calls,
    options,
    /** The first call of a method. */
    called: (method: string) => calls.find((call) => call.method === method),
  };
}

const TEST_BOT_USER = {
  id: 123_456_789,
  is_bot: true,
  first_name: 'TodoLite Test',
  username: TEST_BOT_USERNAME,
};

/** The user's /start with a deep-link payload. */
const START_UPDATE = {
  update_id: 1,
  message: {
    message_id: 1,
    date: 1_780_000_000,
    text: '/start team_1',
    // Telegram marks a command with an entity, and grammY recognizes commands only by it.
    entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    chat: { id: 10, type: 'private' },
    from: { id: 10, is_bot: false, first_name: 'Alice' },
  },
};

/** A cancelled request is what the client reports as a failed network call. */
function holdUntilCancelled(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_resolve, reject) => {
    const cancel = () => reject(new DOMException('This operation was aborted', 'AbortError'));
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
  });
}

/** A bot that answers like Telegram and keeps polling until cancelled. */
function politeTelegram(): (call: ApiCall) => unknown | Promise<unknown> {
  return (call) => {
    switch (call.method) {
      case 'getMe':
        return TEST_BOT_USER;
      // limit 1 is grammY's confirmation call made by stop().
      case 'getUpdates':
        return call.payload.limit === 1 ? [] : holdUntilCancelled(call.signal);
      default:
        return true;
    }
  };
}

/** Fresh context and the real client of the configured bot on top of the given Telegram. */
function rig(
  script: (call: ApiCall) => unknown | Promise<unknown> = politeTelegram(),
  env: Record<string, string | undefined> = {},
) {
  const test = createTestContext({ env });
  const transport = createTransport(script);
  const bot = createBotClient(test.ctx.config, transport.options)!;
  attachBotHandlers(bot, test.ctx);
  return { ...test, transport, bot };
}

/** The application logger that keeps its error records. */
function recordingLogger() {
  const records: Array<{ message: string; meta: Record<string, unknown> | undefined }> = [];
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: (message, meta) => {
      records.push({ message, meta });
    },
    child: () => logger,
  };
  return { logger, records };
}

/** Lets the event loop run until `condition` holds; fails the test after two seconds. */
async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('The condition was not met in time');
    await Bun.sleep(1);
  }
}

describe('startBot', () => {
  test('long polling: the handle comes while the bot runs, the profile is set, updates arrive', async () => {
    let polls = 0;
    let held: AbortSignal | undefined;
    const test = rig((call) => {
      if (call.method !== 'getUpdates' || call.payload.limit === 1) return politeTelegram()(call);
      polls += 1;
      if (polls === 1) return [START_UPDATE];
      held = call.signal;
      return holdUntilCancelled(call.signal);
    });
    const run = new AbortController();

    const handle = await startBot(test.bot, test.ctx, { signal: run.signal, delaysMs: [1] });

    // grammY's `start` resolves only once the bot stops: none of this may wait for it.
    expect(test.bot.isRunning()).toBe(true);
    expect(test.transport.calls[0]!.method).toBe('getMe');
    expect(test.transport.called('deleteWebhook')?.payload).toEqual({
      drop_pending_updates: false,
    });

    // An idle poll ends with Telegram's answer, before the client cancels the request.
    const poll = test.transport.called('getUpdates')!;
    expect(poll.payload.timeout).toBe(POLLING_TIMEOUT_SEC);
    expect(POLLING_TIMEOUT_SEC * 1000).toBeLessThan(API_TIMEOUT_MS);
    expect(poll.payload.allowed_updates).toEqual([...ALLOWED_UPDATES]);

    expect(test.telegram!.menuButtons).toEqual([
      { text: 'Открыть приложение', url: buildMiniAppUrl(TEST_BOT_USERNAME, TEST_APP_SHORT_NAME) },
    ]);
    expect(test.telegram!.appliedSettings).toHaveLength(1);
    expect(test.transport.called('setMyCommands')?.payload.commands).toEqual([
      { command: 'app', description: expect.any(String) },
      { command: 'help', description: expect.any(String) },
    ]);

    // The update of the first poll is handled, then the bot waits in the next one.
    await until(() => held !== undefined && test.transport.called('sendMessage') !== undefined);
    expect(test.transport.called('sendMessage')?.payload).toMatchObject({
      chat_id: 10,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: 'Открыть приложение',
              url: buildMiniAppUrl(TEST_BOT_USERNAME, TEST_APP_SHORT_NAME, 'team_1'),
            },
          ],
        ],
      },
    });

    await handle.stop();
    expect(test.bot.isRunning()).toBe(false);
    expect(held?.aborted).toBe(true);
    test.close();
  });

  test('retries while Telegram cannot be reached and starts once it answers', async () => {
    let failures = 2;
    const test = rig((call) => {
      if (failures > 0) {
        failures -= 1;
        throw new TypeError('Unable to connect. Is the computer able to access the url?');
      }
      return politeTelegram()(call);
    });
    const run = new AbortController();

    const handle = await startBot(test.bot, test.ctx, { signal: run.signal, delaysMs: [1] });

    expect(test.bot.isRunning()).toBe(true);
    expect(test.transport.calls.slice(0, 3).map((call) => call.method)).toEqual([
      'getMe',
      'getMe',
      'getMe',
    ]);
    expect(test.telegram!.menuButtons).toHaveLength(1);
    await handle.stop();
    test.close();
  });

  test('a rejected token fails the start for good and polling never begins', async () => {
    const test = rig((call) => {
      if (call.method === 'getMe') {
        throw { ok: false, error_code: 401, description: 'Unauthorized' } satisfies Refusal;
      }
      return true;
    });
    const run = new AbortController();

    await expect(
      startBot(test.bot, test.ctx, { signal: run.signal, delaysMs: [1] }),
    ).rejects.toThrow(/Unauthorized/);

    expect(test.transport.calls.map((call) => call.method)).toEqual(['getMe']);
    expect(test.bot.isRunning()).toBe(false);
    test.close();
  });

  test('another bot behind the token is a configuration error, not a retry', async () => {
    const test = rig((call) =>
      call.method === 'getMe' ? { ...TEST_BOT_USER, username: 'someone_elses_bot' } : true,
    );
    const run = new AbortController();

    await expect(
      startBot(test.bot, test.ctx, { signal: run.signal, delaysMs: [1] }),
    ).rejects.toBeInstanceOf(ConfigError);

    expect(test.transport.calls.map((call) => call.method)).toEqual(['getMe']);
    test.close();
  });

  test('a final answer after the start (409: someone else polls) is reported, the app lives on', async () => {
    let polls = 0;
    const test = rig((call) => {
      if (call.method !== 'getUpdates' || call.payload.limit === 1) return politeTelegram()(call);
      polls += 1;
      if (polls === 1) return [];
      throw {
        ok: false,
        error_code: 409,
        description: 'Conflict: terminated by other getUpdates request',
      } satisfies Refusal;
    });
    const { logger, records } = recordingLogger();
    const run = new AbortController();

    const handle = await startBot(test.bot, { ...test.ctx, logger }, { signal: run.signal });
    await until(() => records.length > 0);

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record?.message).toBe('Long polling stopped: the bot no longer receives updates');
    const failure = record?.meta?.error;
    expect(failure).toBeInstanceOf(GrammyError);
    expect((failure as GrammyError).error_code).toBe(409);
    expect((failure as GrammyError).description).toMatch(/terminated by other/);
    expect(test.bot.isRunning()).toBe(false);
    await handle.stop();
    test.close();
  });

  test('webhook: registers the address and never polls', async () => {
    const test = rig(politeTelegram(), { BOT_MODE: 'webhook' });
    const run = new AbortController();

    const handle = await startBot(test.bot, test.ctx, { signal: run.signal, delaysMs: [1] });

    expect(test.transport.called('setWebhook')?.payload).toEqual({
      url: `${TEST_APP_URL}${TELEGRAM_WEBHOOK_PATH}`,
      secret_token: 'test-webhook-secret-0123456789',
      allowed_updates: [...ALLOWED_UPDATES],
    });
    expect(test.transport.calls.map((call) => call.method)).not.toContain('getUpdates');
    expect(test.transport.calls.map((call) => call.method)).not.toContain('deleteWebhook');
    expect(test.bot.isRunning()).toBe(false);
    await handle.stop();
    test.close();
  });
});
