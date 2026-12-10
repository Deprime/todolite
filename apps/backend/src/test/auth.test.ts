import { describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';

import {
  SESSION_COOKIE_NAME,
  type ApiErrorBody,
  type AuthResponse,
  type HealthResponse,
  type TeamsResponse,
  type UserDto,
} from '@todolite/shared';

import { createApp } from '../app.js';
import { ConfigError, loadConfig } from '../config/env.js';
import { sessions, users } from '../db/schema.js';
import { DEV_USERS } from '../modules/auth/auth.service.js';
import {
  ORIGIN,
  TEST_BOT_TOKEN,
  TELEGRAM_USER,
  api,
  createTestContext,
  errorOf,
  login,
  makeInitData,
  type TestContext,
  type TestUser,
} from './helpers.js';

/** initData signed at the test clock's "now". */
function initDataAt(
  context: TestContext,
  fields: Record<string, string> = {},
  user: Record<string, unknown> = TELEGRAM_USER,
): string {
  const authDate = Math.floor(context.clock.now().getTime() / 1000);
  const params = { query_id: 'AAHdFc4FAAAAAA0cAhLbrg4K', user: JSON.stringify(user), ...fields };
  return makeInitData(TEST_BOT_TOKEN, params, authDate);
}

async function telegramLogin(test: TestContext, initData: string) {
  return api<AuthResponse>(test.app, 'POST', '/api/v1/auth/telegram', { body: { initData } });
}

describe('Telegram initData validation', () => {
  it('accepts correctly signed data and returns the verified user', async () => {
    const test = createTestContext();
    const response = await telegramLogin(test, initDataAt(test));

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({
      telegramId: TELEGRAM_USER.id,
      firstName: 'Иван',
      lastName: 'Иванов',
      username: 'ivan_test',
      languageCode: 'ru',
    });
  });

  it('rejects tampered data: the hash does not match the fields', async () => {
    const test = createTestContext();
    const signed = new URLSearchParams(initDataAt(test));
    // The attacker replaces the user but keeps the original hash.
    signed.set('user', JSON.stringify({ ...TELEGRAM_USER, id: 1 }));

    const response = await telegramLogin(test, signed.toString());
    expect(response.status).toBe(401);
    expect(errorOf(response.body).code).toBe('INVALID_INIT_DATA');
  });

  it('rejects a missing, malformed or non-hex hash', async () => {
    const test = createTestContext();
    const valid = initDataAt(test);
    const candidates = [
      valid.replace(/&hash=[0-9a-f]+/, ''),
      'x'.repeat(200),
      valid.replace(/[0-9a-f]{64}$/, 'z'.repeat(64)),
    ];
    for (const initData of candidates) {
      const response = await telegramLogin(test, initData);
      expect(response.status).toBe(401);
      expect(errorOf(response.body).code).toBe('INVALID_INIT_DATA');
    }
  });

  it('rejects data signed for another bot token', async () => {
    const test = createTestContext();
    const nowSec = Math.floor(test.clock.now().getTime() / 1000);
    const foreign = makeInitData(
      '9999999999:ANOTHER-bot-token-value',
      { user: JSON.stringify(TELEGRAM_USER) },
      nowSec,
    );

    const response = await telegramLogin(test, foreign);
    expect(response.status).toBe(401);
    expect(errorOf(response.body).code).toBe('INVALID_INIT_DATA');
  });

  it('rejects an expired auth_date and accepts one exactly at the limit', async () => {
    const test = createTestContext();
    const maxAgeSec = test.ctx.config.initDataMaxAgeSec;
    const nowSec = Math.floor(test.clock.now().getTime() / 1000);
    const fields = { user: JSON.stringify(TELEGRAM_USER) };

    const atLimit = await telegramLogin(
      test,
      makeInitData(TEST_BOT_TOKEN, fields, nowSec - maxAgeSec),
    );
    expect(atLimit.status).toBe(200);

    const overdue = await telegramLogin(
      test,
      makeInitData(TEST_BOT_TOKEN, fields, nowSec - maxAgeSec - 1),
    );
    expect(overdue.status).toBe(401);
    expect(errorOf(overdue.body).code).toBe('EXPIRED_INIT_DATA');
  });

  it('rejects an auth_date from the future or missing', async () => {
    const test = createTestContext();
    const nowSec = Math.floor(test.clock.now().getTime() / 1000);
    const fields = { user: JSON.stringify(TELEGRAM_USER) };

    // 60 seconds of clock skew are tolerated, an hour is not.
    const skewed = await telegramLogin(test, makeInitData(TEST_BOT_TOKEN, fields, nowSec + 30));
    expect(skewed.status).toBe(200);

    const future = await telegramLogin(test, makeInitData(TEST_BOT_TOKEN, fields, nowSec + 3600));
    expect(future.status).toBe(401);
    expect(errorOf(future.body).code).toBe('INVALID_INIT_DATA');

    const noAuthDate = new URLSearchParams(initDataAt(test));
    noAuthDate.delete('auth_date');
    const missing = await telegramLogin(test, noAuthDate.toString());
    expect(missing.status).toBe(401);
    expect(errorOf(missing.body).code).toBe('INVALID_INIT_DATA');
  });

  it('verifies decoded values: special characters, extra fields and non-ASCII survive', async () => {
    const test = createTestContext();
    const user = {
      id: 7,
      first_name: 'Анна-Мария + и "кавычки" & <теги>',
      last_name: 'О’Нил 🚀',
      username: 'anna_plus',
      language_code: 'en',
    };
    const initData = initDataAt(
      test,
      {
        chat_type: 'sender',
        chat_instance: '8428209589180549439',
        start_param: 'list_abc-_123',
        signature: 'a+b/c==',
      },
      user,
    );

    const response = await telegramLogin(test, initData);
    expect(response.status).toBe(200);
    expect(response.body.user.firstName).toBe(user.first_name);
    expect(response.body.user.lastName).toBe(user.last_name);
  });

  it('never trusts a user id sent outside the signed payload', async () => {
    const test = createTestContext();
    const response = await api<AuthResponse>(test.app, 'POST', '/api/v1/auth/telegram', {
      body: { initData: initDataAt(test), user: { id: 1 }, telegramId: 1 },
    });
    expect(response.status).toBe(200);
    expect(response.body.user.telegramId).toBe(TELEGRAM_USER.id);
  });

  it('rejects an empty or malformed body with 422', async () => {
    const test = createTestContext();

    const empty = await api<ApiErrorBody>(test.app, 'POST', '/api/v1/auth/telegram', { body: {} });
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    expect(empty.body.error.details).toEqual([
      { path: 'initData', message: 'initData не передан' },
    ]);

    const malformed = await test.app.request('/api/v1/auth/telegram', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: '{not json',
    });
    expect(malformed.status).toBe(422);
    expect(errorOf(await malformed.json()).message).toBe('Некорректный JSON в теле запроса');
  });

  it('rejects a body that is not valid UTF-8 instead of storing replacement characters', async () => {
    const test = createTestContext();

    // '{"initData":"<CP1251 bytes of «привет»>"}' sent by a misconfigured client.
    const body = Buffer.concat([
      Buffer.from('{"initData":"'),
      Buffer.from([0xef, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]),
      Buffer.from('"}'),
    ]);
    const response = await test.app.request('/api/v1/auth/telegram', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body,
    });

    expect(response.status).toBe(422);
    expect(errorOf(await response.json()).message).toBe(
      'Тело запроса должно быть в кодировке UTF-8',
    );
  });
});

describe('users and sessions', () => {
  it('creates the user with a personal team on first login and refreshes the profile later', async () => {
    const test = createTestContext();

    const first = await telegramLogin(test, initDataAt(test));
    expect(first.status).toBe(200);
    const userId = first.body.user.id;

    const userRows = test.ctx.db.select().from(users).all();
    expect(userRows).toHaveLength(1);
    expect(userRows[0]).toMatchObject({ id: userId, telegramId: TELEGRAM_USER.id });

    const teams = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: first.cookie!,
    });
    expect(teams.body.teams).toHaveLength(1);
    expect(teams.body.teams[0]).toMatchObject({
      name: 'Личное',
      role: 'owner',
      isPersonal: true,
      memberCount: 1,
    });

    // Second login: same user, updated profile, no second personal team.
    test.clock.advance(60_000);
    const changedUser = { ...TELEGRAM_USER, username: 'renamed_user', last_name: 'Новый' };
    const second = await telegramLogin(test, initDataAt(test, {}, changedUser));
    expect(second.status).toBe(200);
    expect(second.body.user.id).toBe(userId);
    expect(second.body.user.username).toBe('renamed_user');
    expect(second.body.user.lastName).toBe('Новый');

    const teamsAgain = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: second.cookie!,
    });
    expect(teamsAgain.body.teams).toHaveLength(1);
    expect(test.ctx.db.select().from(users).all()).toHaveLength(1);
  });

  it('issues an HttpOnly SameSite=Lax cookie scoped to the whole site', async () => {
    const test = createTestContext();
    const response = await telegramLogin(test, initDataAt(test));
    const setCookie = response.headers.get('set-cookie')!;

    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i);
    expect(setCookie).toMatch(/;\s*Path=\//i);
    // APP_URL is https in the test configuration.
    expect(setCookie).toMatch(/;\s*Secure/i);
    expect(setCookie).toMatch(/;\s*Max-Age=\d+/i);
  });

  it('stores only a hash of the session token', async () => {
    const test = createTestContext();
    const response = await telegramLogin(test, initDataAt(test));
    const token = response.cookie!.split('=')[1]!;

    const rows = test.ctx.db.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toHaveLength(64);
    expect(rows[0].tokenHash).not.toContain(token);
  });

  it('returns 401 without a session, with an unknown or a forged session', async () => {
    const test = createTestContext();

    expect((await api(test.app, 'GET', '/api/v1/auth/me')).status).toBe(401);
    expect((await api(test.app, 'GET', '/api/v1/teams')).status).toBe(401);

    const forged = `${SESSION_COOKIE_NAME}=${'A'.repeat(43)}`;
    const response = await api<ApiErrorBody>(test.app, 'GET', '/api/v1/auth/me', {
      cookie: forged,
    });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('logs out: the session is deleted and the cookie is cleared', async () => {
    const test = createTestContext();
    const user = await login(test.app);
    expect((await api(test.app, 'GET', '/api/v1/auth/me', { cookie: user.cookie })).status).toBe(
      200,
    );

    const logout = await api(test.app, 'POST', '/api/v1/auth/logout', { cookie: user.cookie });
    expect(logout.status).toBe(204);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');

    expect((await api(test.app, 'GET', '/api/v1/auth/me', { cookie: user.cookie })).status).toBe(
      401,
    );
    expect(test.ctx.db.select().from(sessions).all()).toHaveLength(0);
  });

  it('expires an abandoned session and extends a session that is in use', async () => {
    const test = createTestContext();
    const active = await login(test.app, 100_000_001);
    const idle: TestUser = await login(test.app, 100_000_002);
    const ttlMs = test.ctx.config.sessionTtlSec * 1000;

    // Past half of the lifetime an active session is extended.
    test.clock.advance(ttlMs * 0.75);
    const refreshed = await api(test.app, 'GET', '/api/v1/auth/me', { cookie: active.cookie });
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers.get('set-cookie')).toContain(SESSION_COOKIE_NAME);

    // The refreshed session outlives the original lifetime…
    test.clock.advance(ttlMs * 0.75);
    expect((await api(test.app, 'GET', '/api/v1/auth/me', { cookie: active.cookie })).status).toBe(
      200,
    );

    // …while the abandoned one is rejected past its lifetime and removed.
    test.clock.advance(ttlMs * 0.75);
    expect((await api(test.app, 'GET', '/api/v1/auth/me', { cookie: idle.cookie })).status).toBe(
      401,
    );
    expect(
      test.ctx.db.select().from(sessions).where(eq(sessions.userId, idle.id)).all(),
    ).toHaveLength(0);
  });

  it('rejects bodies larger than the limit with 413', async () => {
    const test = createTestContext();
    const response = await api<ApiErrorBody>(test.app, 'POST', '/api/v1/auth/telegram', {
      body: { initData: 'x'.repeat(300 * 1024) },
    });
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('development authentication', () => {
  it('logs in a predefined test user outside production', async () => {
    const test = createTestContext();
    const info = await api<{ enabled: boolean; users: unknown[] }>(
      test.app,
      'GET',
      '/api/v1/auth/dev',
    );
    expect(info.status).toBe(200);
    expect(info.body.users).toHaveLength(DEV_USERS.length);

    const devUser = DEV_USERS[2];
    const user = await login(test.app, devUser.telegramId);
    const me = await api<{ user: UserDto }>(test.app, 'GET', '/api/v1/auth/me', {
      cookie: user.cookie,
    });
    expect(me.body.user).toMatchObject({
      telegramId: devUser.telegramId,
      firstName: devUser.firstName,
      // The language of the imitated Telegram client, not a hard-coded one.
      languageCode: devUser.languageCode,
    });

    const unknown = await api(test.app, 'POST', '/api/v1/auth/dev', { body: { telegramId: 42 } });
    expect(unknown.status).toBe(422);
  });

  it('is unavailable when the flag is off: every dev route answers 404', async () => {
    const test = createTestContext({ env: { DEV_AUTH_ENABLED: 'false' } });

    expect((await api(test.app, 'GET', '/api/v1/auth/dev')).status).toBe(404);

    const response = await api(test.app, 'POST', '/api/v1/auth/dev', {
      body: { telegramId: 100_000_001 },
    });
    expect(response.status).toBe(404);
    expect(response.cookie).toBeNull();
    expect(test.ctx.db.select().from(users).all()).toHaveLength(0);
  });

  it('refuses to start production with DEV_AUTH_ENABLED or with missing secrets', () => {
    const production = {
      NODE_ENV: 'production',
      DEV_AUTH_ENABLED: 'false',
      TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: 'todolite_test_bot',
      TELEGRAM_APP_SHORT_NAME: 'todolite',
      TELEGRAM_WEBHOOK_SECRET: 'prod-webhook-secret-0123456789',
      APP_URL: 'https://todo.example.com',
      SESSION_SECRET: 'production-session-secret-0123456789abcdef',
    };

    expect(() => loadConfig({ ...production, DEV_AUTH_ENABLED: 'true' })).toThrow(
      /DEV_AUTH_ENABLED/,
    );
    expect(() => loadConfig({ ...production, DEV_AUTH_ENABLED: '1' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...production, TELEGRAM_WEBHOOK_SECRET: undefined })).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ ...production, SESSION_SECRET: 'short' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...production, APP_URL: 'http://todo.example.com' })).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ ...production, BOT_MODE: 'polling' })).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...production, BOT_MODE: 'webhook', TELEGRAM_WEBHOOK_SECRET: undefined }),
    ).toThrow(ConfigError);

    const valid = loadConfig(production);
    expect(valid.isProduction).toBe(true);
    expect(valid.devAuthEnabled).toBe(false);
    expect(valid.botMode).toBe('webhook');
    expect(valid.cookieSecure).toBe(true);
    expect(valid.allowedOrigins.has('https://todo.example.com')).toBe(true);
    expect(valid.allowedOrigins.has('http://localhost:5173')).toBe(false);
  });

  it('keeps long polling for development and requires nothing but the token', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: 'todolite_test_bot',
      TELEGRAM_APP_SHORT_NAME: 'todolite',
    });
    expect(config.botMode).toBe('polling');
    expect(config.telegramEnabled).toBe(true);
    expect(config.cookieSecure).toBe(false);
  });
});

describe('request hardening', () => {
  it('rejects state-changing requests without a trusted origin (CSRF)', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    // A browser would not send neither Origin nor Sec-Fetch-Site for our frontend.
    const anonymous = await test.app.request('/api/v1/teams', {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'X' }),
    });
    expect(anonymous.status).toBe(403);
    expect(errorOf(await anonymous.json()).code).toBe('CSRF_REJECTED');

    const foreign = await api<ApiErrorBody>(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'X' },
      headers: { origin: 'https://evil.example' },
    });
    expect(foreign.status).toBe(403);

    const crossSite = await api<ApiErrorBody>(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'X' },
      headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    });
    expect(crossSite.status).toBe(403);

    // Nothing was created by the rejected requests.
    const teams = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: user.cookie,
    });
    expect(teams.body.teams).toHaveLength(1);
  });

  it('accepts same-origin requests, including via the Referer fallback', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const sameOrigin = await api(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'Same origin' },
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(sameOrigin.status).toBe(201);

    const byReferer = await api(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'Referer' },
      headers: { origin: '', referer: `${ORIGIN}/teams` },
    });
    expect(byReferer.status).toBe(201);

    // GET is a safe method and never needs an origin.
    expect((await api(test.app, 'GET', '/api/v1/teams', { cookie: user.cookie })).status).toBe(200);
  });

  it('rate limits the authentication endpoint', async () => {
    // The limiter uses the wall-clock: pin it for the duration of the test.
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      const test = createTestContext({ env: { RATE_LIMIT_ENABLED: 'true' } });
      const attempt = () =>
        api<ApiErrorBody>(test.app, 'POST', '/api/v1/auth/telegram', {
          body: { initData: 'x'.repeat(10) },
        });

      for (let index = 0; index < 20; index += 1) {
        expect((await attempt()).status).toBe(401);
      }

      const limited = await attempt();
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);

      // The window slides: the limit is lifted after a minute.
      now += 61_000;
      expect((await attempt()).status).toBe(401);
    } finally {
      Date.now = realNow;
    }
  });

  it('reports the API status and sets the security headers', async () => {
    const test = createTestContext();
    const health = await api<HealthResponse>(test.app, 'GET', '/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', database: 'ok', telegram: true, syncWorker: true });
    expect(health.headers.get('cache-control')).toBe('no-store');

    const unknown = await api<ApiErrorBody>(test.app, 'GET', '/api/v1/does-not-exist');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('NOT_FOUND');
    expect(unknown.headers.get('x-request-id')).toBeTruthy();
    expect(unknown.headers.get('x-content-type-options')).toBe('nosniff');
    const csp = unknown.headers.get('content-security-policy');
    expect(csp).toContain("default-src 'self'");
    // Google Fonts: the stylesheet comes from fonts.googleapis.com, the font files from gstatic.
    expect(csp).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(csp).toContain("font-src 'self' https://fonts.gstatic.com");
    // Telegram Web embeds the Mini App in an iframe: framing must not be forbidden.
    expect(unknown.headers.get('x-frame-options')).toBeNull();
  });

  it('health reports what is running, not only what the configuration asks for', async () => {
    // BOT_MODE=off: the bot is configured, but there is no Bot API client and no worker.
    const configured = createTestContext({ telegram: null });
    const withoutBot = createApp(configured.ctx, { isSyncWorkerRunning: () => false });
    const health = await api<HealthResponse>(withoutBot, 'GET', '/api/v1/health');

    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ telegram: false, syncWorker: false });
  });

  it('returns the unified error format for internal errors without internals', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    // A database failure must surface as a generic 500: no SQL and no stack trace inside.
    test.ctx.client.exec('DROP TABLE teams');
    const response = await api<ApiErrorBody>(test.app, 'GET', '/api/v1/teams', {
      cookie: user.cookie,
    });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toMatch(/sqlite|select |at \w+/i);
  });

  it('works as a pure backend when the bot is not configured', async () => {
    const test = createTestContext({
      telegram: null,
      env: {
        TELEGRAM_BOT_TOKEN: undefined,
        TELEGRAM_BOT_USERNAME: undefined,
        TELEGRAM_APP_SHORT_NAME: undefined,
        APP_URL: undefined,
      },
    });
    expect(test.ctx.config.telegramEnabled).toBe(false);
    expect(test.ctx.config.botMode).toBe('off');

    const health = await api<HealthResponse>(test.app, 'GET', '/api/v1/health');
    expect(health.body.telegram).toBe(false);

    // Invitations need the bot for the link: a clear error instead of a broken link.
    const user = await login(test.app);
    const team = await api<{ team: { id: string } }>(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'Друзья' },
    });
    const invitation = await api<ApiErrorBody>(
      test.app,
      'POST',
      `/api/v1/teams/${team.body.team.id}/invitations`,
      {
        cookie: user.cookie,
      },
    );
    expect(invitation.status).toBe(503);
    expect(invitation.body.error.code).toBe('TELEGRAM_NOT_CONFIGURED');
  });
});
