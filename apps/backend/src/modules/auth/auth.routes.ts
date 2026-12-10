import { Hono } from 'hono';

import { devAuthSchema, telegramAuthSchema } from '@todolite/shared';
import type { AuthResponse, DevAuthInfoResponse } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { logout, optionalAuth, requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { parseJsonBody } from '../../middleware/validate.js';
import { errors } from '../../utils/errors.js';
import {
  authenticateAsDevUser,
  authenticateWithTelegram,
  DEV_USERS,
  isDevAuthAvailable,
  setSessionCookie,
} from './auth.service.js';
import { findUserById, toUserDto } from '../users/user.service.js';

export function createAuthRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /** Exchanges Telegram.WebApp.initData for a session cookie, creating the user on first login. */
  app.post('/telegram', rateLimit({ name: 'auth', windowMs: 60_000, max: 20 }), async (c) => {
    const ctx = c.get('ctx');
    const { initData } = await parseJsonBody(c, telegramAuthSchema);
    const { user, token, maxAgeSec } = authenticateWithTelegram(ctx, initData);
    setSessionCookie(c, token, maxAgeSec);
    return c.json<AuthResponse>({ user: toUserDto(user) });
  });

  // Development-only: both routes answer 404 unless DEV_AUTH_ENABLED=true outside production.
  app.get('/dev', (c) => {
    if (!isDevAuthAvailable(c.get('ctx'))) return c.notFound();
    return c.json<DevAuthInfoResponse>({ enabled: true, users: DEV_USERS });
  });

  app.post('/dev', rateLimit({ name: 'auth', windowMs: 60_000, max: 60 }), async (c) => {
    const ctx = c.get('ctx');
    if (!isDevAuthAvailable(ctx)) return c.notFound();

    const { telegramId } = await parseJsonBody(c, devAuthSchema);
    const { user, token, maxAgeSec } = authenticateAsDevUser(ctx, telegramId);
    setSessionCookie(c, token, maxAgeSec);
    return c.json<AuthResponse>({ user: toUserDto(user) });
  });

  app.post('/logout', optionalAuth, (c) => {
    logout(c);
    return c.body(null, 204);
  });

  app.get('/me', requireAuth, (c) => {
    const ctx = c.get('ctx');
    const user = findUserById(ctx, c.get('user').id);
    if (!user) throw errors.unauthorized();
    return c.json<AuthResponse>({ user: toUserDto(user) });
  });

  return app;
}
