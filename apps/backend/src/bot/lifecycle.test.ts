import { describe, expect, test } from 'bun:test';

import { BOT_START_RETRY_DELAYS_MS, retryWhileUnreachable } from './lifecycle.js';
import { ConfigError } from '../config/env.js';
import { classifyTelegramError, TelegramApiError } from '../services/telegram-api.js';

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
