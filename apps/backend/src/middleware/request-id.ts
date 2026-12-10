import type { Context } from 'hono';
import { randomUUID } from 'node:crypto';

import type { AppEnv } from '../app/context.js';

/**
 * Assigns a request id (reusing X-Request-Id when the client provides one) and echoes it back.
 * Errors are logged with this id so a client report can be matched to a log line.
 */
export async function requestId(c: Context<AppEnv>, next: () => Promise<void>): Promise<void> {
  const incoming = c.req.header('x-request-id');
  const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  c.set('requestId', id);
  await next();
  c.header('x-request-id', id);
}
