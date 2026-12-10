import { eq, inArray } from 'drizzle-orm';
import type { Locale, UserDto } from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { MESSAGES } from '../../config/messages.js';
import { withTransaction } from '../../db/client.js';
import { teamMembers, teams, users, type UserRow } from '../../db/schema.js';
import { errors } from '../../utils/errors.js';
import { newId } from '../../utils/crypto.js';
import type { TelegramUserProfile } from '../../utils/telegram-init-data.js';

export function toUserDto(row: UserRow): UserDto {
  return {
    id: row.id,
    telegramId: row.telegramId,
    username: row.username,
    firstName: row.firstName,
    lastName: row.lastName,
    photoUrl: row.photoUrl,
    languageCode: row.languageCode,
    locale: row.locale,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Creates the personal team «Личное» with the user as its owner. Must run inside a transaction. */
export function createPersonalTeam(ctx: AppContext, userId: string): string {
  const now = ctx.now();
  const teamId = newId();
  ctx.db
    .insert(teams)
    .values({
      id: teamId,
      name: MESSAGES.personalTeamName,
      ownerId: userId,
      isPersonal: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  ctx.db
    .insert(teamMembers)
    .values({ id: newId(), teamId, userId, role: 'owner', joinedAt: now })
    .run();
  return teamId;
}

/**
 * Creates the user on first login — together with the personal team so they can start right
 * away — or refreshes the Telegram profile on subsequent logins. Single transaction.
 */
export function upsertTelegramUser(ctx: AppContext, profile: TelegramUserProfile): UserRow {
  return withTransaction(ctx.client, () => {
    const now = ctx.now();
    const existing = ctx.db
      .select()
      .from(users)
      .where(eq(users.telegramId, profile.telegramId))
      .get();

    const profileFields = {
      username: profile.username,
      firstName: profile.firstName,
      lastName: profile.lastName,
      photoUrl: profile.photoUrl,
      languageCode: profile.languageCode,
    };

    if (existing) {
      ctx.db
        .update(users)
        .set({ ...profileFields, updatedAt: now, lastActiveAt: now })
        .where(eq(users.id, existing.id))
        .run();
      return { ...existing, ...profileFields, updatedAt: now, lastActiveAt: now };
    }

    const row: UserRow = {
      id: newId(),
      telegramId: profile.telegramId,
      ...profileFields,
      // A new user has not chosen the interface language yet.
      locale: null,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    ctx.db.insert(users).values(row).run();
    createPersonalTeam(ctx, row.id);
    return row;
  });
}

const lastActiveUpdates = new Map<string, number>();
const LAST_ACTIVE_THROTTLE_MS = 5 * 60 * 1000;

/** Updates users.last_active_at at most once per 5 minutes per user. */
export function touchLastActive(ctx: AppContext, userId: string): void {
  const now = ctx.now().getTime();
  const last = lastActiveUpdates.get(userId);
  if (last !== undefined && now - last < LAST_ACTIVE_THROTTLE_MS) return;
  lastActiveUpdates.set(userId, now);
  ctx.db
    .update(users)
    .set({ lastActiveAt: new Date(now) })
    .where(eq(users.id, userId))
    .run();
}

export function findUserById(ctx: AppContext, userId: string): UserRow | null {
  return ctx.db.select().from(users).where(eq(users.id, userId)).get() ?? null;
}

/** Saves the interface language chosen in the settings; a Telegram login never touches it. */
export function updateUserLocale(ctx: AppContext, userId: string, locale: Locale): UserRow {
  ctx.db.update(users).set({ locale, updatedAt: ctx.now() }).where(eq(users.id, userId)).run();
  const user = findUserById(ctx, userId);
  // The session was valid a moment ago, but the user is gone: the same answer as elsewhere.
  if (!user) throw errors.unauthorized();
  return user;
}

export function findUsersByIds(ctx: AppContext, userIds: string[]): UserRow[] {
  if (userIds.length === 0) return [];
  return ctx.db.select().from(users).where(inArray(users.id, userIds)).all();
}
