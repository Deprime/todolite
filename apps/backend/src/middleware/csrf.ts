import type { Context } from 'hono';

import type { AppEnv } from '../app/context.js';
import { errors } from '../utils/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfOptions {
  /** Paths served to machines (the Telegram webhook, guarded by its secret token instead). */
  exclude?: string[];
}

/**
 * CSRF protection for cookie-based sessions. The session cookie is SameSite=Lax, and any
 * state-changing request must additionally prove it comes from an origin we serve:
 *  - Sec-Fetch-Site: same-origin / none, or
 *  - an Origin (or Referer) from ALLOWED_ORIGINS.
 * Clients that send neither header are rejected — our frontend always sends Origin on POST.
 */
export function csrfProtection(options: CsrfOptions = {}) {
  const excluded = new Set(options.exclude ?? []);

  return async (c: Context<AppEnv>, next: () => Promise<void>): Promise<void> => {
    if (SAFE_METHODS.has(c.req.method) || excluded.has(c.req.path)) {
      await next();
      return;
    }

    const { allowedOrigins } = c.get('ctx').config;
    const isAllowed = (value: string | undefined): boolean =>
      value !== undefined && allowedOrigins.has(value.replace(/\/+$/, ''));

    const site = c.req.header('sec-fetch-site');
    if (site === 'same-origin' || site === 'none') {
      await next();
      return;
    }
    if (isAllowed(c.req.header('origin'))) {
      await next();
      return;
    }
    const referer = c.req.header('referer');
    if (referer) {
      try {
        if (isAllowed(new URL(referer).origin)) {
          await next();
          return;
        }
      } catch {
        // Malformed Referer: fall through to rejection.
      }
    }

    throw errors.csrfRejected();
  };
}
