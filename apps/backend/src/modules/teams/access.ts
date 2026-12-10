import { and, eq, isNull } from 'drizzle-orm';

import type { AppContext } from '../../app/context.js';
import {
  projects,
  teamMembers,
  teams,
  todoItems,
  todoLists,
  type ProjectRow,
  type TeamMemberRow,
  type TeamRow,
  type TodoItemRow,
  type TodoListRow,
} from '../../db/schema.js';
import { errors } from '../../utils/errors.js';

/**
 * Authorization helpers. Every check is evaluated against the application database — Telegram
 * chat membership is never consulted — and nested entities are resolved through joins, so a
 * valid id from another team is indistinguishable from a missing one (IDOR protection).
 */

export interface TeamAccess {
  team: TeamRow;
  membership: TeamMemberRow;
}

export interface ProjectAccess {
  project: ProjectRow;
  team: TeamRow;
  membership: TeamMemberRow;
}

export interface ListAccess {
  list: TodoListRow;
  project: ProjectRow;
  team: TeamRow;
  membership: TeamMemberRow;
}

export interface ItemAccess extends ListAccess {
  item: TodoItemRow;
}

export function getMembership(
  ctx: AppContext,
  teamId: string,
  userId: string,
): TeamMemberRow | null {
  return (
    ctx.db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
      .get() ?? null
  );
}

export function isTeamMember(ctx: AppContext, teamId: string, userId: string): boolean {
  return getMembership(ctx, teamId, userId) !== null;
}

export function isTeamOwner(membership: TeamMemberRow | null): boolean {
  return membership?.role === 'owner';
}

/** The team must exist and the user must be its member. */
export function requireTeamAccess(ctx: AppContext, teamId: string, userId: string): TeamAccess {
  const team = ctx.db.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!team || team.deletedAt) throw errors.notFound('Команда не найдена');

  const membership = getMembership(ctx, teamId, userId);
  if (!membership) throw errors.notTeamMember();

  return { team, membership };
}

export function requireTeamOwner(ctx: AppContext, teamId: string, userId: string): TeamAccess {
  const access = requireTeamAccess(ctx, teamId, userId);
  if (access.membership.role !== 'owner') throw errors.ownerOnly();
  return access;
}

export function requireProjectAccess(
  ctx: AppContext,
  projectId: string,
  userId: string,
): ProjectAccess {
  const row = ctx.db
    .select({ project: projects, team: teams, membership: teamMembers })
    .from(projects)
    .innerJoin(teams, eq(teams.id, projects.teamId))
    .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
    .where(and(eq(projects.id, projectId), isNull(projects.deletedAt), isNull(teams.deletedAt)))
    .get();
  if (!row) throw errors.notFound('Проект не найден');
  return row;
}

/**
 * Resolves a list through project → team → membership. A deleted list (or a list inside a
 * deleted project/team) is reported as 410 LIST_DELETED so the client can leave the page.
 */
export function requireListAccess(ctx: AppContext, listId: string, userId: string): ListAccess {
  const row = ctx.db
    .select({ list: todoLists, project: projects, team: teams, membership: teamMembers })
    .from(todoLists)
    .innerJoin(projects, eq(projects.id, todoLists.projectId))
    .innerJoin(teams, eq(teams.id, projects.teamId))
    .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
    .where(eq(todoLists.id, listId))
    .get();

  if (!row || row.team.deletedAt) throw errors.notFound('Список не найден');
  if (row.list.deletedAt || row.project.deletedAt) throw errors.listDeleted();
  return row;
}

export function requireItemAccess(ctx: AppContext, itemId: string, userId: string): ItemAccess {
  const row = ctx.db
    .select({
      item: todoItems,
      list: todoLists,
      project: projects,
      team: teams,
      membership: teamMembers,
    })
    .from(todoItems)
    .innerJoin(todoLists, eq(todoLists.id, todoItems.todoListId))
    .innerJoin(projects, eq(projects.id, todoLists.projectId))
    .innerJoin(teams, eq(teams.id, projects.teamId))
    .innerJoin(teamMembers, and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId)))
    .where(eq(todoItems.id, itemId))
    .get();

  if (!row || row.team.deletedAt) throw errors.notFound('Задача не найдена');
  if (row.list.deletedAt || row.project.deletedAt) throw errors.listDeleted();
  return row;
}
