import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';

import { SESSION_COOKIE_NAME } from '@todolite/shared';

import type { AppEnv, RequestUser } from '../app/context.js';
import {
  authenticateSession,
  clearSessionCookie,
  destroySession,
  refreshSession,
  setSessionCookie,
} from '../modules/auth/auth.service.js';
import { touchLastActive } from '../modules/users/user.service.js';
import { hashToken } from '../utils/crypto.js';
import { errors } from '../utils/errors.js';

function resolveUser(c: Context<AppEnv>): RequestUser | null {
  const ctx = c.get('ctx');
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (!token) return null;

  const session = authenticateSession(ctx, hashToken(token));
  if (!session) return null;

  // Sliding expiration: a session in active use never runs out.
  const maxAgeSec = refreshSession(ctx, session);
  if (maxAgeSec !== null) setSessionCookie(c, token, maxAgeSec);

  touchLastActive(ctx, session.user.id);
  return {
    id: session.user.id,
    telegramId: session.user.telegramId,
    sessionId: session.id,
  };
}

/** Requires a valid session cookie; otherwise responds 401. */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const user = resolveUser(c);
  if (!user) throw errors.unauthorized();
  c.set('user', user);
  await next();
});

/** Populates the user when a valid session cookie is present; never rejects. */
export const optionalAuth = createMiddleware<AppEnv>(async (c, next) => {
  const user = resolveUser(c);
  if (user) c.set('user', user);
  await next();
});

/** Deletes the current session (if any) and clears the cookie. */
export function logout(c: Context<AppEnv>): void {
  const ctx = c.get('ctx');
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (token) destroySession(ctx, token);
  clearSessionCookie(c);
}
