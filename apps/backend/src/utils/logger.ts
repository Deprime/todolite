export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  /** Returns a logger with a nested scope, e.g. `app:sync-worker`. */
  child(scope: string): Logger;
}

interface LoggerOptions {
  minLevel: LogLevel;
  /** JSON lines (production) or readable text (development). */
  json: boolean;
}

/** Meta keys that may hold secrets are always redacted. initData is never logged at all. */
const SECRET_KEY = /token|secret|initdata|authorization|cookie|password/i;
/** Shape of a Telegram bot token, in case one leaks into an error message. */
const BOT_TOKEN = /\d{5,}:[A-Za-z0-9_-]{30,}/g;

function redactFields(meta: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    result[key] = SECRET_KEY.test(key) ? '[redacted]' : value;
  }
  return result;
}

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

function createLogger(scope: string, options: LoggerOptions): Logger {
  const write = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[options.minLevel]) return;

    const { error, ...rest } = meta ?? {};
    const entry: Record<string, unknown> = {
      level,
      time: new Date().toISOString(),
      scope,
      msg: message,
      ...redactFields(rest),
      ...(error === undefined ? {} : { error: serializeError(error) }),
    };

    const line = options.json
      ? JSON.stringify(entry)
      : `${entry.time} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}${
          Object.keys(rest).length > 0 ? ` ${JSON.stringify(redactFields(rest))}` : ''
        }${error === undefined ? '' : `\n    ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`}`;

    const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    out.write(line.replace(BOT_TOKEN, '[redacted]') + '\n');
  };

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
    child: (childScope) => createLogger(`${scope}:${childScope}`, options),
  };
}

export function createRootLogger(options: { isProduction: boolean }): Logger {
  return createLogger('app', {
    minLevel: options.isProduction ? 'info' : 'debug',
    json: options.isProduction,
  });
}
