import { and, eq, lt } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { SESSION_COOKIE_NAME, type DevUserDto } from '@todolite/shared';

import type { AppEnv, AppContext } from '../../app/context.js';
import { sessions, users, type UserRow } from '../../db/schema.js';
import { withTransaction } from '../../db/client.js';
import { generateToken, hashToken, newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { verifyInitData } from '../../utils/telegram-init-data.js';
import { upsertTelegramUser } from '../users/user.service.js';

export interface SessionInfo {
  id: string;
  createdAt: Date;
  user: UserRow;
}

export interface IssuedSession {
  token: string;
  /** Cookie Max-Age in seconds. */
  maxAgeSec: number;
}

/**
 * Predefined test users for developing the UI outside Telegram. Available only when
 * DEV_AUTH_ENABLED=true; the config loader refuses to start production with it on.
 * `languageCode` is the Telegram client language each of them imitates, so the interface
 * language picked on first launch can be checked without a real client: "de" is a language
 * the app does not speak.
 */
export const DEV_USERS: DevUserDto[] = [
  {
    telegramId: 100_000_001,
    firstName: 'Алиса',
    lastName: 'Тест',
    username: 'alice_dev',
    languageCode: 'ru',
  },
  {
    telegramId: 100_000_002,
    firstName: 'Борис',
    lastName: 'Тест',
    username: 'boris_dev',
    languageCode: 'en',
  },
  {
    telegramId: 100_000_003,
    firstName: 'Вера',
    lastName: null,
    username: 'vera_dev',
    languageCode: 'de',
  },
  {
    telegramId: 100_000_004,
    firstName: 'Глеб',
    lastName: 'Тест',
    username: null,
    languageCode: 'ru',
  },
];

/** Double guard: dev auth requires both the flag and a non-production environment. */
export function isDevAuthAvailable(ctx: AppContext): boolean {
  return ctx.config.devAuthEnabled && !ctx.config.isProduction;
}

export function authenticateWithTelegram(
  ctx: AppContext,
  initData: string,
): { user: UserRow } & IssuedSession {
  if (!ctx.config.botToken) throw errors.telegramNotConfigured();

  // Everything below trusts only the verified payload, never client-supplied ids.
  const verified = verifyInitData(
    initData,
    ctx.config.botToken,
    ctx.config.initDataMaxAgeSec,
    ctx.now().getTime(),
  );
  const user = upsertTelegramUser(ctx, verified.user);
  const session = createSession(ctx, user.id);
  return { user, ...session };
}

export function authenticateAsDevUser(
  ctx: AppContext,
  telegramId: number,
): { user: UserRow } & IssuedSession {
  if (!isDevAuthAvailable(ctx)) throw errors.notFound();
  const devUser = DEV_USERS.find((candidate) => candidate.telegramId === telegramId);
  if (!devUser) throw errors.validationError('Неизвестный тестовый пользователь');

  const user = upsertTelegramUser(ctx, {
    telegramId: devUser.telegramId,
    firstName: devUser.firstName,
    lastName: devUser.lastName,
    username: devUser.username,
    languageCode: devUser.languageCode,
    photoUrl: null,
  });
  const session = createSession(ctx, user.id);
  return { user, ...session };
}

/** Creates a server-side session and returns the opaque token for the cookie. */
export function createSession(ctx: AppContext, userId: string): IssuedSession {
  const now = ctx.now();
  const ttlMs = ctx.config.sessionTtlSec * 1000;
  const token = generateToken();

  withTransaction(ctx.client, () => {
    // Expired sessions of this user are useless: clean them up while we are here.
    ctx.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)))
      .run();
    ctx.db
      .insert(sessions)
      .values({
        id: newId(),
        userId,
        tokenHash: hashToken(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + ttlMs),
        lastSeenAt: now,
      })
      .run();
  });

  return { token, maxAgeSec: Math.floor(ttlMs / 1000) };
}

/** Looks up a session by token hash; expired sessions are deleted on sight. */
export function authenticateSession(ctx: AppContext, tokenHash: string): SessionInfo | null {
  const row = ctx.db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .get();
  if (!row) return null;

  if (row.session.expiresAt.getTime() <= ctx.now().getTime()) {
    ctx.db.delete(sessions).where(eq(sessions.id, row.session.id)).run();
    return null;
  }
  return { id: row.session.id, createdAt: row.session.createdAt, user: row.user };
}

/**
 * Sliding expiration: a session that is at least half-way through its lifetime is extended.
 * Returns the new cookie Max-Age, or null when no refresh was needed.
 */
export function refreshSession(
  ctx: AppContext,
  session: Pick<SessionInfo, 'id' | 'createdAt'>,
): number | null {
  const ttlMs = ctx.config.sessionTtlSec * 1000;
  const now = ctx.now();
  if (now.getTime() - session.createdAt.getTime() < ttlMs / 2) return null;

  ctx.db
    .update(sessions)
    .set({ expiresAt: new Date(now.getTime() + ttlMs), lastSeenAt: now })
    .where(eq(sessions.id, session.id))
    .run();
  return Math.floor(ttlMs / 1000);
}

export function destroySession(ctx: AppContext, token: string): void {
  ctx.db
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .run();
}

export function setSessionCookie(c: Context<AppEnv>, token: string, maxAgeSec: number): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: c.get('ctx').config.cookieSecure,
    maxAge: maxAgeSec,
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
}
