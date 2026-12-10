import { describe, expect, it } from 'bun:test';

import type { AuthResponse, UserResponse } from '@todolite/shared';

import { api, createTestContext, errorOf, login } from './helpers.js';

describe('user settings', () => {
  it('a new user has no chosen language: the device language is used', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const me = await api<AuthResponse>(test.app, 'GET', '/api/v1/auth/me', { cookie: user.cookie });

    expect(me.body.user.locale).toBeNull();
    test.close();
  });

  it('saves the interface language and keeps it across the next logins', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const saved = await api<UserResponse>(test.app, 'PATCH', '/api/v1/users/me', {
      cookie: user.cookie,
      body: { locale: 'en' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.user.locale).toBe('en');

    await login(test.app);
    const me = await api<AuthResponse>(test.app, 'GET', '/api/v1/auth/me', { cookie: user.cookie });
    expect(me.body.user.locale).toBe('en');

    const back = await api<UserResponse>(test.app, 'PATCH', '/api/v1/users/me', {
      cookie: user.cookie,
      body: { locale: 'ru' },
    });
    expect(back.body.user.locale).toBe('ru');
    test.close();
  });

  it('rejects a language the app does not speak', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const response = await api(test.app, 'PATCH', '/api/v1/users/me', {
      cookie: user.cookie,
      body: { locale: 'de' },
    });

    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('VALIDATION_ERROR');
    test.close();
  });

  it('requires a session', async () => {
    const test = createTestContext();

    const response = await api(test.app, 'PATCH', '/api/v1/users/me', { body: { locale: 'en' } });

    expect(response.status).toBe(401);
    test.close();
  });
});
