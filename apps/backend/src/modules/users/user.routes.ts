import { Hono } from 'hono';

import { updateUserLocaleSchema } from '@todolite/shared';
import type { UserResponse } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { requireAuth } from '../../middleware/auth.js';
import { parseJsonBody } from '../../middleware/validate.js';
import { toUserDto, updateUserLocale } from './user.service.js';

/** /users — the settings of the current user. */
export function createUserRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.patch('/me', async (c) => {
    const input = await parseJsonBody(c, updateUserLocaleSchema);
    const user = updateUserLocale(c.get('ctx'), c.get('user').id, input.locale);
    return c.json<UserResponse>({ user: toUserDto(user) });
  });

  return app;
}
