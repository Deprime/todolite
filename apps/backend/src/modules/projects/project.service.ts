import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_PROJECT_COLOR,
  progressFromCounts,
  type CreateProjectInput,
  type ProjectColor,
  type ProjectDto,
  type ProjectIcon,
  type ProjectWithStatsDto,
  type UpdateProjectInput,
} from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { withTransaction } from '../../db/client.js';
import { projects, todoItems, todoLists, type ProjectRow } from '../../db/schema.js';
import { bumpListVersion } from '../../services/sync-queue.js';
import { newId } from '../../utils/crypto.js';
import { requireProjectAccess, requireTeamAccess } from '../teams/access.js';

function toProjectDto(row: ProjectRow): ProjectDto {
  return {
    id: row.id,
    teamId: row.teamId,
    name: row.name,
    description: row.description,
    color: row.color as ProjectColor,
    icon: row.icon as ProjectIcon | null,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function getProjectRow(ctx: AppContext, projectId: string): ProjectRow {
  return ctx.db.select().from(projects).where(eq(projects.id, projectId)).get()!;
}

/** Projects of the team with per-project task statistics (one aggregated query). */
export function listProjects(
  ctx: AppContext,
  userId: string,
  teamId: string,
): ProjectWithStatsDto[] {
  requireTeamAccess(ctx, teamId, userId);
  const { db } = ctx;

  const openLists = db
    .select({ id: todoLists.id, projectId: todoLists.projectId })
    .from(todoLists)
    .where(isNull(todoLists.deletedAt))
    .as('open_lists');

  return db
    .select({
      project: projects,
      listsCount: sql<number>`count(distinct ${openLists.id})`,
      itemsTotal: sql<number>`count(${todoItems.id})`,
      itemsDone: sql<number>`coalesce(sum(case when ${todoItems.status} = 'done' then 1 else 0 end), 0)`,
    })
    .from(projects)
    .leftJoin(openLists, eq(openLists.projectId, projects.id))
    .leftJoin(todoItems, eq(todoItems.todoListId, openLists.id))
    .where(and(eq(projects.teamId, teamId), isNull(projects.deletedAt)))
    .groupBy(projects.id)
    .orderBy(asc(projects.position), asc(projects.createdAt))
    .all()
    .map((row) => ({
      ...toProjectDto(row.project),
      stats: {
        listsCount: Number(row.listsCount),
        progress: progressFromCounts(Number(row.itemsTotal), Number(row.itemsDone)),
      },
    }));
}

export function getProject(ctx: AppContext, userId: string, projectId: string): ProjectDto {
  const { project } = requireProjectAccess(ctx, projectId, userId);
  return toProjectDto(project);
}

export function createProject(
  ctx: AppContext,
  userId: string,
  teamId: string,
  input: CreateProjectInput,
): ProjectDto {
  requireTeamAccess(ctx, teamId, userId);

  const now = ctx.now();
  const last = ctx.db
    .select({ position: sql<number>`coalesce(max(${projects.position}), -1)` })
    .from(projects)
    .where(and(eq(projects.teamId, teamId), isNull(projects.deletedAt)))
    .get();

  const row: ProjectRow = {
    id: newId(),
    teamId,
    name: input.name,
    description: input.description ?? null,
    color: input.color ?? DEFAULT_PROJECT_COLOR,
    icon: input.icon ?? null,
    position: Number(last?.position ?? -1) + 1,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  ctx.db.insert(projects).values(row).run();
  return toProjectDto(row);
}

export function updateProject(
  ctx: AppContext,
  userId: string,
  projectId: string,
  input: UpdateProjectInput,
): ProjectDto {
  const result = withTransaction(ctx.client, () => {
    const access = requireProjectAccess(ctx, projectId, userId);
    const now = ctx.now();

    ctx.db
      .update(projects)
      .set({
        name: input.name,
        // undefined keeps the current value, null clears the field
        description: input.description,
        color: input.color,
        icon: input.icon,
        updatedAt: now,
      })
      .where(eq(projects.id, projectId))
      .run();

    // The project name is part of every published message of its lists.
    if (input.name !== undefined && input.name !== access.project.name) {
      const lists = ctx.db
        .select({ id: todoLists.id, version: todoLists.version })
        .from(todoLists)
        .where(and(eq(todoLists.projectId, projectId), isNull(todoLists.deletedAt)))
        .all();
      for (const list of lists) bumpListVersion(ctx, list.id, list.version);
    }

    return toProjectDto(getProjectRow(ctx, projectId));
  });

  return result;
}

/** Any team member. Published messages of the lists are replaced with a "deleted" notice. */
export function deleteProject(ctx: AppContext, userId: string, projectId: string): void {
  requireProjectAccess(ctx, projectId, userId);

  withTransaction(ctx.client, () => {
    const now = ctx.now();
    const lists = ctx.db
      .select({ id: todoLists.id, version: todoLists.version })
      .from(todoLists)
      .where(and(eq(todoLists.projectId, projectId), isNull(todoLists.deletedAt)))
      .all();
    for (const list of lists) {
      ctx.db.update(todoLists).set({ deletedAt: now }).where(eq(todoLists.id, list.id)).run();
      bumpListVersion(ctx, list.id, list.version);
    }

    ctx.db
      .update(projects)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(projects.id, projectId))
      .run();
  });
}
