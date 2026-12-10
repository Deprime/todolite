import { eq } from 'drizzle-orm';
import {
  MAX_ITEMS_PER_LIST,
  type CreateTodoItemInput,
  type ReorderTodoItemsInput,
  type TodoItemDto,
  type UpdateTodoItemInput,
} from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { withTransaction } from '../../db/client.js';
import { todoItems, todoLists, type TodoItemRow } from '../../db/schema.js';
import { enqueueSyncJob } from '../../services/sync-queue.js';
import { newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { type ListAccess, requireItemAccess, requireListAccess } from '../teams/access.js';
import {
  assertListVersion,
  loadListItems,
  toTodoItemDto,
} from '../todo-lists/todo-list.service.js';

/** Increments the list version and schedules the Telegram sync. Inside the mutation transaction. */
function commitListChange(ctx: AppContext, access: ListAccess): number {
  const version = access.list.version + 1;
  ctx.db
    .update(todoLists)
    .set({ version, updatedAt: ctx.now() })
    .where(eq(todoLists.id, access.list.id))
    .run();
  enqueueSyncJob(ctx, access.list.id, version);
  return version;
}

export function addItem(
  ctx: AppContext,
  userId: string,
  listId: string,
  input: CreateTodoItemInput,
): { item: TodoItemDto; version: number } {
  const result = withTransaction(ctx.client, () => {
    const access = requireListAccess(ctx, listId, userId);
    assertListVersion(ctx, access, input.version);

    const existing = ctx.db
      .select({ position: todoItems.position })
      .from(todoItems)
      .where(eq(todoItems.todoListId, listId))
      .all();
    if (existing.length >= MAX_ITEMS_PER_LIST) {
      throw errors.limitReached(`В списке не может быть более ${MAX_ITEMS_PER_LIST} задач`);
    }

    const now = ctx.now();
    const row: TodoItemRow = {
      id: newId(),
      todoListId: listId,
      title: input.title,
      status: 'default',
      position: Math.max(-1, ...existing.map((item) => item.position)) + 1,
      createdBy: userId,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    ctx.db.insert(todoItems).values(row).run();

    return { item: toTodoItemDto(row), version: commitListChange(ctx, access) };
  });

  return result;
}

/** Changes the title and/or the status of a task. A no-op request does not bump the version. */
export function updateItem(
  ctx: AppContext,
  userId: string,
  itemId: string,
  input: UpdateTodoItemInput,
): { item: TodoItemDto; version: number } {
  const result = withTransaction(ctx.client, () => {
    const access = requireItemAccess(ctx, itemId, userId);
    assertListVersion(ctx, access, input.version);

    const item = access.item;
    const title = input.title ?? item.title;
    const status = input.status ?? item.status;
    if (title === item.title && status === item.status) {
      return { item: toTodoItemDto(item), version: access.list.version };
    }

    const now = ctx.now();
    // completedAt is set when the task becomes `done` and reset as soon as it leaves `done`.
    const completedAt = status !== 'done' ? null : item.status === 'done' ? item.completedAt : now;

    const updated: TodoItemRow = {
      ...item,
      title,
      status,
      updatedBy: userId,
      updatedAt: now,
      completedAt,
    };
    ctx.db
      .update(todoItems)
      .set({ title, status, updatedBy: userId, updatedAt: now, completedAt })
      .where(eq(todoItems.id, itemId))
      .run();

    return { item: toTodoItemDto(updated), version: commitListChange(ctx, access) };
  });

  return result;
}

export function deleteItem(
  ctx: AppContext,
  userId: string,
  itemId: string,
  version: number,
): { version: number } {
  const result = withTransaction(ctx.client, () => {
    const access = requireItemAccess(ctx, itemId, userId);
    assertListVersion(ctx, access, version);

    ctx.db.delete(todoItems).where(eq(todoItems.id, itemId)).run();
    return { version: commitListChange(ctx, access) };
  });

  return result;
}

/**
 * Persists a manual order. `itemIds` must be exactly the current set of the list's items,
 * without duplicates; positions are renumbered 0..n-1 in one transaction.
 */
export function reorderItems(
  ctx: AppContext,
  userId: string,
  listId: string,
  input: ReorderTodoItemsInput,
): { version: number } {
  const result = withTransaction(ctx.client, () => {
    const access = requireListAccess(ctx, listId, userId);
    assertListVersion(ctx, access, input.version);

    const current = loadListItems(ctx, listId);
    const currentPositions = new Map(current.map((item, index) => [item.id, index] as const));

    const requested = new Set(input.itemIds);
    const isSameSet =
      requested.size === input.itemIds.length &&
      requested.size === current.length &&
      input.itemIds.every((id) => currentPositions.has(id));
    if (!isSameSet) throw errors.invalidOrder();

    // The version already matches and the set is identical, so the server order is current:
    // a different order is a real change, an identical one is a no-op.
    const changedIndexes = input.itemIds
      .map((id, index) => (currentPositions.get(id) !== index ? index : -1))
      .filter((index) => index >= 0);

    if (changedIndexes.length === 0) return { version: access.list.version };

    const now = ctx.now();
    for (const index of changedIndexes) {
      ctx.db
        .update(todoItems)
        .set({ position: index, updatedBy: userId, updatedAt: now })
        .where(eq(todoItems.id, input.itemIds[index]!))
        .run();
    }
    return { version: commitListChange(ctx, access) };
  });

  return result;
}
