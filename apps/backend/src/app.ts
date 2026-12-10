import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from 'hono/bun';
import { secureHeaders } from 'hono/secure-headers';
import { API_PREFIX, type HealthResponse } from '@todolite/shared';

import type { AppContext, AppEnv } from './app/context.js';
import { TELEGRAM_WEBHOOK_PATH } from './config/paths.js';
import { createAuthRoutes } from './modules/auth/auth.routes.js';
import { createInvitationRoutes } from './modules/invitations/invitation.routes.js';
import { createProjectRoutes } from './modules/projects/project.routes.js';
import { createPublicShareRoutes, createShareRoutes } from './modules/sharing/sharing.routes.js';
import { createTeamRoutes } from './modules/teams/team.routes.js';
import { createItemRoutes } from './modules/todo-items/todo-item.routes.js';
import { createListRoutes } from './modules/todo-lists/todo-list.routes.js';
import { createUserRoutes } from './modules/users/user.routes.js';
import { csrfProtection } from './middleware/csrf.js';
import { apiNotFound, errorHandler } from './middleware/errors.js';
import { requestId } from './middleware/request-id.js';

/** Largest accepted JSON body; initData and todo payloads are far below this. */
const MAX_BODY_BYTES = 256 * 1024;

export interface AppOptions {
  /** grammy webhook adapter; only for BOT_MODE=webhook. */
  webhookHandler?: MiddlewareHandler<AppEnv>;
  /** True once the sync worker is started; the health endpoint reports it. */
  isSyncWorkerRunning?(): boolean;
}

export function createApp(ctx: AppContext, options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('ctx', ctx);
    await next();
  });

  if (ctx.config.cspEnabled) {
    app.use(
      '*',
      secureHeaders({
        // Telegram Web embeds the Mini App in an iframe: framing must stay allowed.
        xFrameOptions: false,
        crossOriginEmbedderPolicy: false,
        crossOriginOpenerPolicy: false,
        contentSecurityPolicy: {
          defaultSrc: ["'self'"],
          // telegram.org hosts the official Mini Apps script, Google Fonts the Inter and
          // Noto Color Emoji stylesheets and font files; both are added after the first paint.
          scriptSrc: ["'self'", 'https://telegram.org'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      }),
    );
  }

  app.use(`${API_PREFIX}/*`, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: payloadTooLarge }));
  app.use(`${API_PREFIX}/*`, csrfProtection({ exclude: [TELEGRAM_WEBHOOK_PATH] }));
  app.use(`${API_PREFIX}/*`, async (c, next) => {
    await next();
    c.header('cache-control', 'no-store');
  });

  app.onError(errorHandler);

  // ── REST API ──────────────────────────────────────────────────────────────────
  // Each router is mounted on its own prefix: a router's `requireAuth` middleware must not
  // leak onto public routes (health, shared lists, the Telegram webhook).
  app.route(`${API_PREFIX}/auth`, createAuthRoutes());
  app.route(`${API_PREFIX}/teams`, createTeamRoutes());
  app.route(`${API_PREFIX}/invitations`, createInvitationRoutes());
  app.route(`${API_PREFIX}/projects`, createProjectRoutes());
  app.route(`${API_PREFIX}/lists`, createListRoutes());
  app.route(`${API_PREFIX}/items`, createItemRoutes());
  app.route(`${API_PREFIX}/shares`, createShareRoutes());
  app.route(`${API_PREFIX}/shared`, createPublicShareRoutes());
  app.route(`${API_PREFIX}/users`, createUserRoutes());

  app.get(`${API_PREFIX}/health`, (c) => {
    let database: 'ok' | 'error' = 'ok';
    try {
      ctx.client.query('SELECT 1').get();
    } catch {
      database = 'error';
    }
    const body: HealthResponse = {
      status: database,
      database,
      // What is actually running, not what the configuration asks for: with BOT_MODE=off the bot
      // is configured, but there is no Bot API client and no worker.
      telegram: ctx.telegram !== null,
      syncWorker: (options.isSyncWorkerRunning?.() ?? true) && ctx.config.syncWorkerEnabled,
    };
    return c.json(body, database === 'ok' ? 200 : 503);
  });

  if (options.webhookHandler) {
    app.post(TELEGRAM_WEBHOOK_PATH, options.webhookHandler);
  }

  // ── Static frontend (production: the same process serves the Mini App) ─────────
  const dist = resolve(ctx.config.frontendDistPath);
  if (existsSync(join(dist, 'index.html'))) {
    // Hono resolves files relative to the working directory.
    const root = relative(process.cwd(), dist).replaceAll('\\', '/');
    const indexFallback = serveStatic({ root, path: 'index.html' });

    app.use('/assets/*', async (c, next) => {
      await next();
      c.header('cache-control', 'public, max-age=31536000, immutable');
    });
    app.get('/assets/*', serveStatic({ root }));
    app.get('*', serveStatic({ root }));

    app.notFound(async (c) => {
      const isApi = c.req.path === API_PREFIX || c.req.path.startsWith(`${API_PREFIX}/`);
      if (isApi || c.req.method !== 'GET') return apiNotFound(c);
      // SPA: every other GET renders the application shell.
      const shell = await indexFallback(c, async () => {});
      return shell instanceof Response ? shell : apiNotFound(c);
    });
  } else {
    app.notFound(apiNotFound);
  }

  return app;
}

function payloadTooLarge(c: Context<AppEnv>): Response {
  return c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Слишком большой запрос' } }, 413);
}
