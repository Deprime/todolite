import { z } from 'zod';

import { MAX_TITLE_LENGTH } from '../constants/limits.js';

import { singleLineSchema, uuidSchema, versionQuerySchema, versionSchema } from './common.js';

const title = singleLineSchema('Название списка', MAX_TITLE_LENGTH);

export const createTodoListSchema = z.object({
  title,
});

export const updateTodoListSchema = z.object({
  title,
  version: versionSchema,
});

/** `?version=N` — the version of the list the client is looking at. */
export const todoListVersionQuerySchema = z.object({
  version: versionQuerySchema,
});

export const todoListIdParamSchema = z.object({
  id: uuidSchema,
});

export type CreateTodoListInput = z.infer<typeof createTodoListSchema>;
export type UpdateTodoListInput = z.infer<typeof updateTodoListSchema>;
