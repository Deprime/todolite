import { Hono } from 'hono';

import { createTodoListSchema, projectIdParamSchema, updateProjectSchema } from '@todolite/shared';
import type { ListsResponse, ProjectResponse, TodoListDto } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { requireAuth } from '../../middleware/auth.js';
import { parseJsonBody, parseParams } from '../../middleware/validate.js';
import { deleteProject, getProject, updateProject } from './project.service.js';
import { createList, listLists } from '../todo-lists/todo-list.service.js';

/** /projects — a single project and the todo lists it contains. */
export function createProjectRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.get('/:id', (c) => {
    const { id } = parseParams(c, projectIdParamSchema);
    return c.json<ProjectResponse>({ project: getProject(c.get('ctx'), c.get('user').id, id) });
  });

  app.patch('/:id', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, projectIdParamSchema);
    const input = await parseJsonBody(c, updateProjectSchema);
    return c.json<ProjectResponse>({ project: updateProject(ctx, c.get('user').id, id, input) });
  });

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, projectIdParamSchema);
    deleteProject(c.get('ctx'), c.get('user').id, id);
    return c.body(null, 204);
  });

  app.get('/:id/lists', (c) => {
    const { id } = parseParams(c, projectIdParamSchema);
    return c.json<ListsResponse>({ lists: listLists(c.get('ctx'), c.get('user').id, id) });
  });

  app.post('/:id/lists', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, projectIdParamSchema);
    const input = await parseJsonBody(c, createTodoListSchema);
    return c.json<{ list: TodoListDto }>(
      { list: createList(ctx, c.get('user').id, id, input) },
      201,
    );
  });

  return app;
}
