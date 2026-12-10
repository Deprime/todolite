import { z } from 'zod';

import type { ApiErrorCode } from '@todolite/shared';

const boolString = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['true', 'false', '1', '0'], { error: 'Ожидается true или false' }))
  .transform((value) => value === 'true' || value === '1');

const intString = z.coerce.number().int('Ожидается целое число');

const httpUrl = z
  .string()
  .trim()
  .transform((value) => value.replace(/\/+$/, ''))
  .pipe(z.url({ error: 'Ожидается корректный URL' }));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: intString.min(1).max(65_535).default(3000),
  DATABASE_PATH: z.string().min(1).default('./data/app.sqlite'),

  TELEGRAM_BOT_TOKEN: z
    .string()
    .trim()
    .regex(/^\d+:[A-Za-z0-9_-]+$/, 'Некорректный формат токена бота')
    .optional(),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{3,31}[a-z0-9]$/, 'Некорректный username бота')
    .optional(),
  TELEGRAM_APP_SHORT_NAME: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]+$/, 'Некорректное short name Mini App')
    .optional(),
  TELEGRAM_WEBHOOK_SECRET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,256}$/, 'Секрет webhook: 16–256 символов, A-Z a-z 0-9 _ -')
    .optional(),
  APP_URL: httpUrl.optional(),

  SESSION_SECRET: z.string().optional(),

  DEV_AUTH_ENABLED: boolString.default(false),
  TELEGRAM_INIT_DATA_MAX_AGE_SEC: intString.min(1).default(86_400),
  SESSION_TTL_SEC: intString.min(60).default(2_592_000),

  SYNC_WORKER_ENABLED: boolString.default(true),
  SYNC_DEBOUNCE_MS: intString.min(0).max(60_000).default(1000),

  BOT_MODE: z.enum(['polling', 'webhook', 'off']).optional(),
  /** Enable inline mode and 100% inline feedback through the Bot API (setMySettings). */
  TELEGRAM_APPLY_BOT_SETTINGS: boolString.default(true),
  /** Content-Security-Policy for the Mini App. Disable only if a client breaks on it. */
  CSP_ENABLED: boolString.default(true),
  TRUST_PROXY: boolString.default(false),
  RATE_LIMIT_ENABLED: boolString.default(true),
  FRONTEND_DIST_PATH: z.string().min(1).default('./apps/frontend/dist'),
  ALLOWED_ORIGINS: z.string().optional(),
});

export type BotMode = 'polling' | 'webhook' | 'off';

export interface AppConfig {
  env: 'development' | 'production' | 'test';
  isProduction: boolean;
  host: string;
  port: number;
  databasePath: string;

  telegramEnabled: boolean;
  botToken: string | null;
  botUsername: string | null;
  appShortName: string | null;
  webhookSecret: string | null;
  /** Public Mini App URL without a trailing slash. */
  appUrl: string | null;

  sessionSecret: string;
  devAuthEnabled: boolean;
  initDataMaxAgeSec: number;
  sessionTtlSec: number;
  /** Cookies are Secure in production and whenever APP_URL is https. */
  cookieSecure: boolean;
  /** Origins allowed to perform state-changing API requests (CSRF protection). */
  allowedOrigins: Set<string>;

  syncWorkerEnabled: boolean;
  syncDebounceMs: number;
  botMode: BotMode;
  applyBotSettings: boolean;

  trustProxy: boolean;
  rateLimitEnabled: boolean;
  cspEnabled: boolean;
  frontendDistPath: string;
}

/** Thrown at startup when the environment is invalid: the app refuses to start. */
export class ConfigError extends Error {
  readonly code: ApiErrorCode = 'INTERNAL_ERROR';
  constructor(message: string) {
    super(`Ошибка конфигурации окружения: ${message}`);
    this.name = 'ConfigError';
  }
}

const DEV_FALLBACK_SECRET = 'dev-only-insecure-session-secret-do-not-use';

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  // `KEY=` in an env file means "not set", exactly like a missing line: .env.example keeps the
  // optional variables as empty lines, and a copied file has to start as it is.
  const defined = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));
  const parsed = envSchema.safeParse(defined);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(details);
  }
  const raw = parsed.data;

  const isProduction = raw.NODE_ENV === 'production';
  const telegramEnabled = Boolean(
    raw.TELEGRAM_BOT_TOKEN && raw.TELEGRAM_BOT_USERNAME && raw.TELEGRAM_APP_SHORT_NAME,
  );

  if (isProduction) {
    if (raw.DEV_AUTH_ENABLED) {
      throw new ConfigError('DEV_AUTH_ENABLED не может быть включён в production');
    }
    const required: Array<[string, string | undefined]> = [
      ['TELEGRAM_BOT_TOKEN', raw.TELEGRAM_BOT_TOKEN],
      ['TELEGRAM_BOT_USERNAME', raw.TELEGRAM_BOT_USERNAME],
      ['TELEGRAM_APP_SHORT_NAME', raw.TELEGRAM_APP_SHORT_NAME],
      ['TELEGRAM_WEBHOOK_SECRET', raw.TELEGRAM_WEBHOOK_SECRET],
      ['APP_URL', raw.APP_URL],
      ['SESSION_SECRET', raw.SESSION_SECRET],
    ];
    const missing = required.filter(([, value]) => !value).map(([name]) => name);
    if (missing.length > 0) {
      throw new ConfigError(`в production обязательны: ${missing.join(', ')}`);
    }
    if (!raw.APP_URL?.startsWith('https://')) {
      throw new ConfigError('APP_URL в production должен начинаться с https://');
    }
    if ((raw.SESSION_SECRET?.length ?? 0) < 32) {
      throw new ConfigError('SESSION_SECRET должен содержать не менее 32 символов');
    }
    if (raw.BOT_MODE === 'polling') {
      throw new ConfigError('в production недоступен BOT_MODE=polling, используйте webhook');
    }
  }

  const allowedOrigins = new Set<string>();
  if (raw.APP_URL) allowedOrigins.add(raw.APP_URL);
  if (!isProduction) {
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
    allowedOrigins.add('http://localhost:3000');
    allowedOrigins.add('http://127.0.0.1:3000');
  }
  for (const origin of (raw.ALLOWED_ORIGINS ?? '').split(',')) {
    if (origin.trim()) allowedOrigins.add(origin.trim().replace(/\/+$/, ''));
  }

  const botMode: BotMode =
    raw.BOT_MODE ?? (telegramEnabled ? (isProduction ? 'webhook' : 'polling') : 'off');
  if (botMode !== 'off' && !telegramEnabled) {
    throw new ConfigError(
      'BOT_MODE требует TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME и TELEGRAM_APP_SHORT_NAME',
    );
  }
  if (botMode === 'webhook' && !raw.TELEGRAM_WEBHOOK_SECRET) {
    throw new ConfigError('BOT_MODE=webhook требует TELEGRAM_WEBHOOK_SECRET');
  }

  return {
    env: raw.NODE_ENV,
    isProduction,
    host: raw.HOST,
    port: raw.PORT,
    databasePath: raw.DATABASE_PATH,

    telegramEnabled,
    botToken: raw.TELEGRAM_BOT_TOKEN ?? null,
    botUsername: raw.TELEGRAM_BOT_USERNAME ?? null,
    appShortName: raw.TELEGRAM_APP_SHORT_NAME ?? null,
    webhookSecret: raw.TELEGRAM_WEBHOOK_SECRET ?? null,
    appUrl: raw.APP_URL ?? null,

    sessionSecret: raw.SESSION_SECRET || DEV_FALLBACK_SECRET,
    devAuthEnabled: raw.DEV_AUTH_ENABLED,
    initDataMaxAgeSec: raw.TELEGRAM_INIT_DATA_MAX_AGE_SEC,
    sessionTtlSec: raw.SESSION_TTL_SEC,
    cookieSecure: isProduction || Boolean(raw.APP_URL?.startsWith('https://')),
    allowedOrigins,

    syncWorkerEnabled: raw.SYNC_WORKER_ENABLED,
    syncDebounceMs: raw.SYNC_DEBOUNCE_MS,
    botMode,
    applyBotSettings: raw.TELEGRAM_APPLY_BOT_SETTINGS,

    trustProxy: raw.TRUST_PROXY,
    rateLimitEnabled: raw.RATE_LIMIT_ENABLED,
    cspEnabled: raw.CSP_ENABLED,
    frontendDistPath: raw.FRONTEND_DIST_PATH,
  };
}
