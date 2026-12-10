import { describe, expect, it } from 'bun:test';

import { ConfigError, loadConfig } from '../config/env.js';
import { TEST_APP_SHORT_NAME, TEST_BOT_TOKEN, TEST_BOT_USERNAME } from './helpers.js';

/** KEY=VALUE lines of an env file; comments and blank lines are skipped. */
function readEnvFile(text: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) env[match[1]!] = match[2]!;
  }
  return env;
}

const example = readEnvFile(
  await Bun.file(new URL('../../../../.env.example', import.meta.url)).text(),
);
const withBot = {
  ...example,
  TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
  TELEGRAM_BOT_USERNAME: TEST_BOT_USERNAME,
  TELEGRAM_APP_SHORT_NAME: TEST_APP_SHORT_NAME,
};

describe('environment', () => {
  it('treats an empty value as an unset variable', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: TEST_BOT_USERNAME,
      TELEGRAM_APP_SHORT_NAME: TEST_APP_SHORT_NAME,
      TELEGRAM_WEBHOOK_SECRET: '',
      APP_URL: '   ',
      SESSION_SECRET: '',
      BOT_MODE: '',
      ALLOWED_ORIGINS: ' , ',
    });
    expect(config.botMode).toBe('polling');
    expect(config.appUrl).toBeNull();
    expect(config.webhookSecret).toBeNull();
    expect(config.sessionSecret.length).toBeGreaterThan(0);
    expect(config.allowedOrigins.size).toBe(4);
  });

  it('still refuses an empty required variable in production', () => {
    expect(() =>
      loadConfig({
        ...withBot,
        NODE_ENV: 'production',
        TELEGRAM_WEBHOOK_SECRET: 'prod-webhook-secret-0123456789',
        APP_URL: '',
        SESSION_SECRET: '',
      }),
    ).toThrow(/в production обязательны: APP_URL, SESSION_SECRET/);
  });

  it('starts a fresh copy of .env.example as it is, without the bot', () => {
    const config = loadConfig(example);
    expect(config.telegramEnabled).toBe(false);
    expect(config.botMode).toBe('off');
    expect(config.devAuthEnabled).toBe(false);
  });

  it('starts the same copy with the three bot variables filled in', () => {
    const config = loadConfig(withBot);
    expect(config.telegramEnabled).toBe(true);
    expect(config.botMode).toBe('polling');
    expect(config.devAuthEnabled).toBe(false);
    expect(() => loadConfig({ ...withBot, NODE_ENV: 'production' })).toThrow(ConfigError);
  });
});
