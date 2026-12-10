import { describe, expect, test } from 'bun:test';

import { createScriptLoader, type ScriptHost } from './telegram-script';

/** Документ с «сетью»: скрипт загружается или падает только когда говорит тест. */
function fakeHost() {
  const scripts: FakeScript[] = [];
  const host: ScriptHost = {
    createElement: () => {
      const script = new FakeScript();
      scripts.push(script);
      return script;
    },
    head: { append: () => {} },
  };
  return { host, scripts, created: () => scripts.length };
}

class FakeScript {
  src = '';
  async = false;
  private listeners = new Map<string, () => void>();

  addEventListener(type: 'load' | 'error', listener: () => void): void {
    this.listeners.set(type, listener);
  }

  finish(type: 'load' | 'error'): void {
    this.listeners.get(type)?.();
  }
}

describe('createScriptLoader', () => {
  test('resolves when the script is loaded', async () => {
    const { host, scripts } = fakeHost();
    const load = createScriptLoader(host, 'https://example.test/sdk.js');
    const pending = load(1000);
    expect(scripts[0]!.src).toBe('https://example.test/sdk.js');
    expect(scripts[0]!.async).toBe(true);
    scripts[0]!.finish('load');
    expect(await pending).toBe('loaded');
  });

  test('a timeout does not cancel the download and the next call joins it', async () => {
    const { host, scripts, created } = fakeHost();
    const load = createScriptLoader(host, 'https://example.test/sdk.js');

    expect(await load(5)).toBe('timeout');
    const second = load(1000);
    expect(created()).toBe(1);
    scripts[0]!.finish('load');
    expect(await second).toBe('loaded');
  });

  test('parallel callers share one download', async () => {
    const { host, scripts, created } = fakeHost();
    const load = createScriptLoader(host, 'https://example.test/sdk.js');
    const first = load(1000);
    const second = load(1000);
    expect(created()).toBe(1);
    scripts[0]!.finish('load');
    expect(await Promise.all([first, second])).toEqual(['loaded', 'loaded']);
  });

  test('a network error starts a new download on the next attempt', async () => {
    const { host, scripts, created } = fakeHost();
    const load = createScriptLoader(host, 'https://example.test/sdk.js');

    const first = load(1000);
    scripts[0]!.finish('error');
    expect(await first).toBe('failed');

    const retry = load(1000);
    expect(created()).toBe(2);
    scripts[1]!.finish('load');
    expect(await retry).toBe('loaded');
  });
});
