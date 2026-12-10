import { Hono } from 'hono';

import { shareIdParamSchema, shareTokenParamSchema } from '@todolite/shared';
import type { SharedListResponse } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { optionalAuth, requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { parseParams } from '../../middleware/validate.js';
import { getSharedList, revokeShare } from './sharing.service.js';

/** /shares — revoking the public link of a list (owner of the team only). */
export function createShareRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, shareIdParamSchema);
    revokeShare(c.get('ctx'), c.get('user').id, id);
    return c.body(null, 204);
  });

  return app;
}

/**
 * /shared — public read-only access by link token. Works without a session: the token is the
 * credential. A logged-in team member gets `memberListId` to be redirected to the full list.
 */
export function createPublicShareRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get(
    '/lists/:token',
    rateLimit({ name: 'public-read', windowMs: 60_000, max: 240 }),
    optionalAuth,
    (c) => {
      const { token } = parseParams(c, shareTokenParamSchema);
      const viewer = c.get('user');
      return c.json<SharedListResponse>(getSharedList(c.get('ctx'), token, viewer?.id ?? null));
    },
  );

  return app;
}
