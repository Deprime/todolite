import { Hono } from 'hono';

import { invitationIdParamSchema, invitationTokenParamSchema } from '@todolite/shared';
import type { AcceptInvitationResponse, InvitationPreviewResponse } from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { parseParams } from '../../middleware/validate.js';
import { acceptInvitation, previewInvitation, revokeInvitation } from './invitation.service.js';

/** /invitations/:id and /invitations/:token/* — team-scoped invitation routes live with teams. */
export function createInvitationRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, invitationIdParamSchema);
    revokeInvitation(c.get('ctx'), c.get('user').id, id);
    return c.body(null, 204);
  });

  app.get(
    '/:token/preview',
    rateLimit({ name: 'invite-preview', windowMs: 60_000, max: 120 }),
    (c) => {
      const { token } = parseParams(c, invitationTokenParamSchema);
      return c.json<InvitationPreviewResponse>(
        previewInvitation(c.get('ctx'), c.get('user').id, token),
      );
    },
  );

  app.post(
    '/:token/accept',
    rateLimit({ name: 'invite-accept', windowMs: 60_000, max: 30 }),
    (c) => {
      const { token } = parseParams(c, invitationTokenParamSchema);
      return c.json<AcceptInvitationResponse>(
        acceptInvitation(c.get('ctx'), c.get('user').id, token),
      );
    },
  );

  return app;
}
