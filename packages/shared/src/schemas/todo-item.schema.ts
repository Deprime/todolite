import { z } from 'zod';

import { MAX_ITEMS_PER_LIST, MAX_TITLE_LENGTH } from '../constants/limits.js';
import { TODO_STATUSES } from '../enums/todo-status.js';

import { singleLineSchema, uuidSchema, versionQuerySchema, versionSchema } from './common.js';

const title = singleLineSchema('Задача', MAX_TITLE_LENGTH);
const status = z.enum(TODO_STATUSES, { error: 'Некорректный статус задачи' });

export const createTodoItemSchema = z.object({
  title,
  version: versionSchema,
});

export const updateTodoItemSchema = z
  .object({
    title: title.optional(),
    status: status.optional(),
    version: versionSchema,
  })
  .refine((value) => value.title !== undefined || value.status !== undefined, {
    message: 'Нет изменений',
  });

export const setTodoItemStatusSchema = z.object({
  status,
  version: versionSchema,
});

/** Ordered item ids: the complete, duplicate-free set of the list's items. */
export const reorderTodoItemsSchema = z.object({
  itemIds: z
    .array(uuidSchema, { error: 'Передайте порядок задач' })
    .max(MAX_ITEMS_PER_LIST, `В списке не может быть более ${MAX_ITEMS_PER_LIST} задач`),
  version: versionSchema,
});

/** `?version=N` — the version of the list the client is looking at. */
export const todoItemVersionQuerySchema = z.object({
  version: versionQuerySchema,
});

export const todoItemIdParamSchema = z.object({
  id: uuidSchema,
});

export type CreateTodoItemInput = z.infer<typeof createTodoItemSchema>;
export type UpdateTodoItemInput = z.infer<typeof updateTodoItemSchema>;
export type SetTodoItemStatusInput = z.infer<typeof setTodoItemStatusSchema>;
export type ReorderTodoItemsInput = z.infer<typeof reorderTodoItemsSchema>;
