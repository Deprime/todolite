import { Hono } from 'hono';

import {
  setTodoItemStatusSchema,
  todoItemIdParamSchema,
  todoItemVersionQuerySchema,
  updateTodoItemSchema,
} from '@todolite/shared';
import type { ItemMutationResponse } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { requireAuth } from '../../middleware/auth.js';
import { parseJsonBody, parseParams, parseQuery } from '../../middleware/validate.js';
import { deleteItem, updateItem } from './todo-item.service.js';

/** /items — a single task of a todo list. */
export function createItemRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.patch('/:id', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoItemIdParamSchema);
    const input = await parseJsonBody(c, updateTodoItemSchema);
    return c.json<ItemMutationResponse>(updateItem(ctx, c.get('user').id, id, input));
  });

  app.patch('/:id/status', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoItemIdParamSchema);
    const input = await parseJsonBody(c, setTodoItemStatusSchema);
    return c.json<ItemMutationResponse>(updateItem(ctx, c.get('user').id, id, input));
  });

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, todoItemIdParamSchema);
    const { version } = parseQuery(c, todoItemVersionQuerySchema);
    return c.json(deleteItem(c.get('ctx'), c.get('user').id, id, version));
  });

  return app;
}
