import { Hono } from 'hono';

import {
  createTodoItemSchema,
  reorderTodoItemsSchema,
  todoListIdParamSchema,
  todoListVersionQuerySchema,
  updateTodoListSchema,
} from '@todolite/shared';
import type {
  ItemMutationResponse,
  PrepareShareResponse,
  SharesResponse,
  TodoListDetailResponse,
} from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { parseJsonBody, parseParams, parseQuery } from '../../middleware/validate.js';
import { listShares, prepareShare } from '../sharing/sharing.service.js';
import { addItem, reorderItems } from '../todo-items/todo-item.service.js';
import { deleteList, getListDetail, renameList } from './todo-list.service.js';

/**
 * /lists — one todo list with its items, ordering and publication.
 * Every route requires a team membership that the services verify themselves.
 */
export function createListRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.get('/:id', (c) => {
    const { id } = parseParams(c, todoListIdParamSchema);
    return c.json<TodoListDetailResponse>(getListDetail(c.get('ctx'), c.get('user').id, id));
  });

  app.patch('/:id', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoListIdParamSchema);
    const input = await parseJsonBody(c, updateTodoListSchema);
    return c.json<TodoListDetailResponse>(renameList(ctx, c.get('user').id, id, input));
  });

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, todoListIdParamSchema);
    const { version } = parseQuery(c, todoListVersionQuerySchema);
    deleteList(c.get('ctx'), c.get('user').id, id, version);
    return c.body(null, 204);
  });

  app.post('/:id/items', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoListIdParamSchema);
    const input = await parseJsonBody(c, createTodoItemSchema);
    return c.json<ItemMutationResponse>(addItem(ctx, c.get('user').id, id, input), 201);
  });

  app.put('/:id/items/reorder', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoListIdParamSchema);
    const input = await parseJsonBody(c, reorderTodoItemsSchema);
    return c.json(reorderItems(ctx, c.get('user').id, id, input));
  });

  app.post('/:id/share', rateLimit({ name: 'share', windowMs: 60_000, max: 30 }), async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, todoListIdParamSchema);
    return c.json<PrepareShareResponse>(await prepareShare(ctx, c.get('user'), id));
  });

  app.get('/:id/shares', (c) => {
    const { id } = parseParams(c, todoListIdParamSchema);
    return c.json<SharesResponse>({ shares: listShares(c.get('ctx'), c.get('user').id, id) });
  });

  return app;
}
