import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { TeamDto, TeamMemberDto } from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { withTransaction } from '../../db/client.js';
import {
  projects,
  teamInvitations,
  teamMembers,
  teams,
  todoLists,
  users,
  type TeamMemberRow,
  type TeamRow,
} from '../../db/schema.js';
import { bumpListVersion } from '../../services/sync-queue.js';
import { newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { toUserDto } from '../users/user.service.js';
import { requireTeamAccess, requireTeamOwner } from './access.js';

function toTeamDto(team: TeamRow, membership: TeamMemberRow, memberCount: number): TeamDto {
  return {
    id: team.id,
    name: team.name,
    ownerId: team.ownerId,
    role: membership.role,
    isPersonal: team.isPersonal,
    memberCount,
    createdAt: team.createdAt.toISOString(),
  };
}

function countMembers(ctx: AppContext, teamId: string): number {
  const row = ctx.db
    .select({ count: count() })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId))
    .get();
  return Number(row?.count ?? 0);
}

/** Teams of the user; the personal team comes first, then alphabetically. */
export function listTeamsForUser(ctx: AppContext, userId: string): TeamDto[] {
  const { db } = ctx;
  const counts = db
    .select({ teamId: teamMembers.teamId, count: count().as('count') })
    .from(teamMembers)
    .groupBy(teamMembers.teamId)
    .as('member_counts');

  return db
    .select({ team: teams, membership: teamMembers, memberCount: sql<number>`${counts.count}` })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .leftJoin(counts, eq(counts.teamId, teams.id))
    .where(and(eq(teamMembers.userId, userId), isNull(teams.deletedAt)))
    .orderBy(desc(teams.isPersonal), asc(teams.name))
    .all()
    .map((row) => toTeamDto(row.team, row.membership, Number(row.memberCount)));
}

export function getTeamForUser(ctx: AppContext, userId: string, teamId: string): TeamDto {
  const { team, membership } = requireTeamAccess(ctx, teamId, userId);
  return toTeamDto(team, membership, countMembers(ctx, teamId));
}

export function createTeam(ctx: AppContext, userId: string, input: { name: string }): TeamDto {
  return withTransaction(ctx.client, () => {
    const now = ctx.now();
    const teamId = newId();
    ctx.db
      .insert(teams)
      .values({
        id: teamId,
        name: input.name,
        ownerId: userId,
        isPersonal: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.db
      .insert(teamMembers)
      .values({ id: newId(), teamId, userId, role: 'owner', joinedAt: now })
      .run();

    return {
      id: teamId,
      name: input.name,
      ownerId: userId,
      role: 'owner',
      isPersonal: false,
      memberCount: 1,
      createdAt: now.toISOString(),
    };
  });
}

export function renameTeam(
  ctx: AppContext,
  userId: string,
  teamId: string,
  input: { name: string },
): TeamDto {
  const access = requireTeamOwner(ctx, teamId, userId);
  const now = ctx.now();
  ctx.db.update(teams).set({ name: input.name, updatedAt: now }).where(eq(teams.id, teamId)).run();
  return toTeamDto(
    { ...access.team, name: input.name },
    access.membership,
    countMembers(ctx, teamId),
  );
}

/**
 * Soft-deletes the team. Its lists are marked deleted and scheduled for sync first, so every
 * published message is replaced with a "deleted" notice; memberships are removed immediately.
 */
export function deleteTeam(ctx: AppContext, userId: string, teamId: string): void {
  requireTeamOwner(ctx, teamId, userId);

  withTransaction(ctx.client, () => {
    const now = ctx.now();

    const listRows = ctx.db
      .select({ id: todoLists.id, version: todoLists.version })
      .from(todoLists)
      .innerJoin(projects, eq(projects.id, todoLists.projectId))
      .where(
        and(eq(projects.teamId, teamId), isNull(todoLists.deletedAt), isNull(projects.deletedAt)),
      )
      .all();
    for (const list of listRows) {
      ctx.db.update(todoLists).set({ deletedAt: now }).where(eq(todoLists.id, list.id)).run();
      bumpListVersion(ctx, list.id, list.version);
    }

    ctx.db
      .update(projects)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(projects.teamId, teamId), isNull(projects.deletedAt)))
      .run();
    ctx.db.update(teams).set({ deletedAt: now, updatedAt: now }).where(eq(teams.id, teamId)).run();
    ctx.db.delete(teamMembers).where(eq(teamMembers.teamId, teamId)).run();
    ctx.db
      .update(teamInvitations)
      .set({ revokedAt: now })
      .where(and(eq(teamInvitations.teamId, teamId), isNull(teamInvitations.revokedAt)))
      .run();
  });
}

export function listMembers(ctx: AppContext, userId: string, teamId: string): TeamMemberDto[] {
  requireTeamAccess(ctx, teamId, userId);

  return ctx.db
    .select({ membership: teamMembers, user: users })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(sql`CASE WHEN ${teamMembers.role} = 'owner' THEN 0 ELSE 1 END`, asc(users.firstName))
    .all()
    .map((row) => ({
      userId: row.user.id,
      role: row.membership.role,
      joinedAt: row.membership.joinedAt.toISOString(),
      user: toUserDto(row.user),
    }));
}

export function removeMember(
  ctx: AppContext,
  userId: string,
  teamId: string,
  targetUserId: string,
): void {
  const access = requireTeamOwner(ctx, teamId, userId);
  if (targetUserId === access.team.ownerId) {
    throw errors.forbidden('Владельца нельзя удалить из команды');
  }
  ctx.db
    .delete(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, targetUserId)))
    .run();
}

export function leaveTeam(ctx: AppContext, userId: string, teamId: string): void {
  const access = requireTeamAccess(ctx, teamId, userId);
  if (access.membership.role === 'owner') {
    throw errors.ownerOnly(
      'Владелец не может покинуть команду. Удалите команду, чтобы продолжить.',
    );
  }
  ctx.db
    .delete(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .run();
}
