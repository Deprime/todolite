import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  progressFromCounts,
  type CreateTodoListInput,
  type ProjectColor,
  type ProjectIcon,
  type TodoItemDto,
  type TodoListDetailDto,
  type TodoListDto,
  type TodoListWithStatsDto,
  type UpdateTodoListInput,
} from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { withTransaction } from '../../db/client.js';
import {
  todoItems,
  todoListShares,
  todoLists,
  type TodoItemRow,
  type TodoListRow,
} from '../../db/schema.js';
import { bumpListVersion } from '../../services/sync-queue.js';
import { newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { type ListAccess, requireListAccess, requireProjectAccess } from '../teams/access.js';

export function toTodoListDto(row: TodoListRow): TodoListDto {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    position: row.position,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTodoItemDto(row: TodoItemRow): TodoItemDto {
  return {
    id: row.id,
    todoListId: row.todoListId,
    title: row.title,
    status: row.status,
    position: row.position,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/** Items of the list in display order. */
export function loadListItems(ctx: AppContext, listId: string): TodoItemRow[] {
  return ctx.db
    .select()
    .from(todoItems)
    .where(eq(todoItems.todoListId, listId))
    .orderBy(asc(todoItems.position), asc(todoItems.createdAt))
    .all();
}

/** Full state of a list as returned by GET /lists/:id and with 409 conflicts. */
export function buildListDetail(ctx: AppContext, access: ListAccess): TodoListDetailDto {
  const share = ctx.db
    .select({ id: todoListShares.id })
    .from(todoListShares)
    .where(and(eq(todoListShares.todoListId, access.list.id), isNull(todoListShares.revokedAt)))
    .get();

  return {
    list: toTodoListDto(access.list),
    items: loadListItems(ctx, access.list.id).map(toTodoItemDto),
    project: {
      id: access.project.id,
      title: access.project.name,
      color: access.project.color as ProjectColor,
      icon: access.project.icon as ProjectIcon | null,
    },
    team: { id: access.team.id, name: access.team.name },
    role: access.membership.role,
    isShared: share !== undefined,
  };
}

/** Optimistic-concurrency check: the client's version must match the server's. */
export function assertListVersion(ctx: AppContext, access: ListAccess, version: number): void {
  if (access.list.version !== version) throw errors.versionConflict(buildListDetail(ctx, access));
}

/** Lists of a project with progress, in display order. */
export function listLists(
  ctx: AppContext,
  userId: string,
  projectId: string,
): TodoListWithStatsDto[] {
  const access = requireProjectAccess(ctx, projectId, userId);

  return ctx.db
    .select({
      list: todoLists,
      itemsTotal: sql<number>`count(${todoItems.id})`,
      itemsDone: sql<number>`coalesce(sum(case when ${todoItems.status} = 'done' then 1 else 0 end), 0)`,
    })
    .from(todoLists)
    .leftJoin(todoItems, eq(todoItems.todoListId, todoLists.id))
    .where(and(eq(todoLists.projectId, access.project.id), isNull(todoLists.deletedAt)))
    .groupBy(todoLists.id)
    .orderBy(asc(todoLists.position), asc(todoLists.createdAt))
    .all()
    .map((row) => ({
      ...toTodoListDto(row.list),
      progress: progressFromCounts(Number(row.itemsTotal), Number(row.itemsDone)),
    }));
}

export function createList(
  ctx: AppContext,
  userId: string,
  projectId: string,
  input: CreateTodoListInput,
): TodoListDto {
  const access = requireProjectAccess(ctx, projectId, userId);
  const now = ctx.now();

  const last = ctx.db
    .select({ position: sql<number>`coalesce(max(${todoLists.position}), -1)` })
    .from(todoLists)
    .where(and(eq(todoLists.projectId, access.project.id), isNull(todoLists.deletedAt)))
    .get();

  const row: TodoListRow = {
    id: newId(),
    projectId: access.project.id,
    title: input.title,
    position: Number(last?.position ?? -1) + 1,
    version: 1,
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  ctx.db.insert(todoLists).values(row).run();
  return toTodoListDto(row);
}

export function getListDetail(ctx: AppContext, userId: string, listId: string): TodoListDetailDto {
  return buildListDetail(ctx, requireListAccess(ctx, listId, userId));
}

export function renameList(
  ctx: AppContext,
  userId: string,
  listId: string,
  input: UpdateTodoListInput,
): TodoListDetailDto {
  const detail = withTransaction(ctx.client, () => {
    const access = requireListAccess(ctx, listId, userId);
    assertListVersion(ctx, access, input.version);

    ctx.db.update(todoLists).set({ title: input.title }).where(eq(todoLists.id, listId)).run();
    bumpListVersion(ctx, listId, access.list.version);

    return buildListDetail(ctx, requireListAccess(ctx, listId, userId));
  });

  return detail;
}

/** Soft delete: the row is kept until the "deleted" notice reaches every published chat. */
export function deleteList(ctx: AppContext, userId: string, listId: string, version: number): void {
  withTransaction(ctx.client, () => {
    const access = requireListAccess(ctx, listId, userId);
    assertListVersion(ctx, access, version);
    const now = ctx.now();

    ctx.db.update(todoLists).set({ deletedAt: now }).where(eq(todoLists.id, listId)).run();
    bumpListVersion(ctx, listId, access.list.version);
    // The public link stops working at once.
    ctx.db
      .update(todoListShares)
      .set({ revokedAt: now })
      .where(and(eq(todoListShares.todoListId, listId), isNull(todoListShares.revokedAt)))
      .run();
  });
}
