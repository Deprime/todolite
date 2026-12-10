import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';

import type { AppEnv } from '../app/context.js';
import { errors } from '../utils/errors.js';

export interface RateLimitOptions {
  /** Bucket name, e.g. `auth`. The key is `${bucket}:${client ip}`. */
  name: string;
  windowMs: number;
  max: number;
}

const buckets = new Map<string, number[]>();
const MAX_TRACKED_KEYS = 10_000;

export function clientIp(c: Context<AppEnv>): string {
  const ctx = c.get('ctx');
  if (ctx.config.trustProxy) {
    const first = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (first) return first;
  }
  // With Bun.serve the Hono env is the server instance; absent in tests and app.request().
  const server = c.env as unknown as Bun.Server<unknown> | undefined;
  if (typeof server?.requestIP === 'function') {
    return server.requestIP(c.req.raw)?.address ?? 'unknown';
  }
  return 'unknown';
}

/** Sliding-window limiter in memory: the app runs as a single instance. */
export function rateLimit(options: RateLimitOptions) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!c.get('ctx').config.rateLimitEnabled) {
      await next();
      return;
    }

    const now = Date.now();
    const key = `${options.name}:${clientIp(c)}`;
    const cutoff = now - options.windowMs;
    const hits = (buckets.get(key) ?? []).filter((time) => time > cutoff);

    if (hits.length >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((hits[0]! + options.windowMs - now) / 1000));
      c.header('retry-after', String(retryAfterSec));
      throw errors.rateLimited(retryAfterSec);
    }

    hits.push(now);
    buckets.set(key, hits);

    // Amortized cleanup so memory does not grow with the number of distinct clients.
    if (buckets.size > MAX_TRACKED_KEYS) {
      for (const [bucketKey, times] of buckets) {
        if (times.every((time) => time <= cutoff)) buckets.delete(bucketKey);
      }
    }

    await next();
  });
}

/** Forgets all counters (used by tests). */
export function resetRateLimits(): void {
  buckets.clear();
}
