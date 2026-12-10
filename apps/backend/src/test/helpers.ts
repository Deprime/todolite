import { createHmac } from 'node:crypto';

import type { Hono } from 'hono';
import type { InlineQueryResult, InlineKeyboardMarkup, PreparedInlineMessage } from 'grammy/types';
import type {
  ApiErrorBody,
  ItemMutationResponse,
  ProjectDto,
  TeamDto,
  TodoItemDto,
  TodoListDto,
} from '@todolite/shared';

import { createApp } from '../app.js';
import type { AppContext, AppEnv } from '../app/context.js';
import { loadConfig } from '../config/env.js';
import { openDatabase, runMigrations } from '../db/client.js';
import type { Logger } from '../utils/logger.js';
import type {
  AnswerInlineQueryParams,
  EditMessageTarget,
  PrepareInlineMessageParams,
  TelegramApi,
  TelegramBotSettings,
} from '../services/telegram-api.js';

export const TEST_BOT_TOKEN = '1234567890:TEST-TOKEN-for-local-tests-only';
export const TEST_BOT_USERNAME = 'todolite_test_bot';
export const TEST_APP_SHORT_NAME = 'todolite';
export const TEST_APP_URL = 'https://todo.example.com';
/** Dev origin allowed by the CSRF protection outside production. */
export const ORIGIN = 'http://localhost:5173';
export const TEST_SESSION_SECRET = 'test-session-secret-0123456789-abcdefghijklmnop';

/** Controllable clock: tests simulate expiry, retries and backoff deterministically. */
export interface TestClock {
  now(): Date;
  advance(ms: number): void;
}

export function createTestClock(start: Date = new Date('2026-06-01T12:00:00Z')): TestClock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
  };
}

const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentLogger,
};

/** Recorded Bot API call. */
export interface RecordedEdit {
  target: EditMessageTarget;
  text: string;
  replyMarkup: InlineKeyboardMarkup | undefined;
}

/**
 * In-memory Telegram Bot API. Tests inspect the recorded calls and script failures.
 */
export class FakeTelegramApi implements TelegramApi {
  readonly edits: RecordedEdit[] = [];
  readonly inlineAnswers: Array<AnswerInlineQueryParams & { results: InlineQueryResult[] }> = [];
  readonly callbackAnswers: Array<{ callbackQueryId: string; text: string | undefined }> = [];
  readonly prepared: PrepareInlineMessageParams[] = [];
  readonly menuButtons: Array<{ text: string; url: string }> = [];
  readonly appliedSettings: TelegramBotSettings[] = [];

  /** Thrown by the next editMessageText calls, one per entry; empty = success. */
  readonly editErrors: unknown[] = [];
  /** Runs after a successful edit: used to simulate changes made during the Telegram call. */
  onAfterEdit: (() => void) | null = null;
  /** When set, editMessageText calls reach "Telegram" only after this promise resolves. */
  editGate: Promise<void> | null = null;
  /** editMessageText calls received so far, including failed and still waiting ones. */
  editCalls = 0;
  savePreparedError: unknown = null;

  savePreparedInlineMessage(params: PrepareInlineMessageParams): Promise<PreparedInlineMessage> {
    if (this.savePreparedError) return Promise.reject(this.savePreparedError);
    this.prepared.push(params);
    return Promise.resolve({
      id: `prepared_${this.prepared.length}`,
      expiration_date: Math.floor(Date.now() / 1000) + 3600,
    });
  }

  editMessageText(
    target: EditMessageTarget,
    text: string,
    replyMarkup?: InlineKeyboardMarkup,
  ): Promise<void> {
    this.editCalls += 1;
    const error = this.editErrors.length > 0 ? this.editErrors.shift() : null;
    const deliver = () => {
      if (error !== null) throw error;
      this.edits.push({ target, text, replyMarkup });
      this.onAfterEdit?.();
    };

    const gate = this.editGate;
    if (gate) return gate.then(deliver);
    try {
      deliver();
    } catch (error) {
      return Promise.reject(error);
    }
    return Promise.resolve();
  }

  answerInlineQuery(params: AnswerInlineQueryParams): Promise<void> {
    this.inlineAnswers.push(params);
    return Promise.resolve();
  }

  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    this.callbackAnswers.push({ callbackQueryId, text });
    return Promise.resolve();
  }

  setMiniAppMenuButton(text: string, url: string): Promise<void> {
    this.menuButtons.push({ text, url });
    return Promise.resolve();
  }

  applyBotSettings(settings: TelegramBotSettings): Promise<void> {
    this.appliedSettings.push(settings);
    return Promise.resolve();
  }
}

export interface TestContext {
  ctx: AppContext;
  app: Hono<AppEnv>;
  telegram: FakeTelegramApi | null;
  clock: TestClock;
  /** How many times content changes asked the worker to look for work. */
  wakeCount(): number;
  close(): void;
}

export interface TestContextOptions {
  databasePath?: string;
  /** Environment overrides on top of the test defaults. */
  env?: Record<string, string | undefined>;
  telegram?: FakeTelegramApi | null;
}

/** Fresh database, application and fakes for every test. */
export function createTestContext(options: TestContextOptions = {}): TestContext {
  const { client, db } = openDatabase(options.databasePath ?? ':memory:');
  runMigrations(db);

  const clock = createTestClock();
  const telegram = options.telegram === undefined ? new FakeTelegramApi() : options.telegram;
  let wakeCount = 0;

  let closed = false;

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    DEV_AUTH_ENABLED: 'true',
    RATE_LIMIT_ENABLED: 'false',
    TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
    TELEGRAM_BOT_USERNAME: TEST_BOT_USERNAME,
    TELEGRAM_APP_SHORT_NAME: TEST_APP_SHORT_NAME,
    TELEGRAM_WEBHOOK_SECRET: 'test-webhook-secret-0123456789',
    APP_URL: TEST_APP_URL,
    SESSION_SECRET: TEST_SESSION_SECRET,
    SYNC_DEBOUNCE_MS: '1000',
    ...options.env,
  });

  const ctx: AppContext = {
    config,
    db,
    client,
    telegram,
    logger: silentLogger,
    now: () => clock.now(),
    wakeSyncWorker: () => {
      wakeCount += 1;
    },
  };

  return {
    ctx,
    app: createApp(ctx),
    telegram,
    clock,
    wakeCount: () => wakeCount,
    close: () => {
      if (closed) return;
      closed = true;
      client.close();
    },
  };
}

export interface TestResponse<T = unknown> {
  status: number;
  body: T;
  /** Value of the Set-Cookie header without attributes, when the response sets one. */
  cookie: string | null;
  headers: Headers;
}

export interface TestRequestOptions {
  cookie?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Query string including the leading "?". */
  query?: string;
}

/** Performs an in-process request with the dev origin (passes the CSRF origin check). */
export async function api<T = unknown>(
  app: Hono<AppEnv>,
  method: string,
  path: string,
  options: TestRequestOptions = {},
): Promise<TestResponse<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...options.headers };
  if (options.cookie) headers.cookie = options.cookie;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await app.request(`${path}${options.query ?? ''}`, { method, headers, body });
  const text = await response.text();
  const setCookie = response.headers.get('set-cookie');

  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as T,
    cookie: setCookie?.split(';')[0] ?? null,
    headers: response.headers,
  };
}

export interface TestUser {
  id: string;
  telegramId: number;
  /** `name=value` string for the Cookie header. */
  cookie: string;
}

/** The unified error body of a non-2xx response. */
export function errorOf(body: unknown): ApiErrorBody['error'] {
  return (body as ApiErrorBody).error;
}

// ── Fixtures: one request each, assert success so failures point at the right step ────────

async function must<T>(response: TestResponse<T>, what: string): Promise<T> {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${what} failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body;
}

export function createTeam(app: Hono<AppEnv>, cookie: string, name = 'Команда'): Promise<TeamDto> {
  return api<{ team: TeamDto }>(app, 'POST', '/api/v1/teams', { cookie, body: { name } })
    .then((response) => must(response, 'createTeam'))
    .then((body) => body.team);
}

export function createProject(
  app: Hono<AppEnv>,
  cookie: string,
  teamId: string,
  name = 'Проект',
): Promise<ProjectDto> {
  return api<{ project: ProjectDto }>(app, 'POST', `/api/v1/teams/${teamId}/projects`, {
    cookie,
    body: { name },
  })
    .then((response) => must(response, 'createProject'))
    .then((body) => body.project);
}

export function createList(
  app: Hono<AppEnv>,
  cookie: string,
  projectId: string,
  title = 'Список',
): Promise<TodoListDto> {
  return api<{ list: TodoListDto }>(app, 'POST', `/api/v1/projects/${projectId}/lists`, {
    cookie,
    body: { title },
  })
    .then((response) => must(response, 'createList'))
    .then((body) => body.list);
}

export function addItem(
  app: Hono<AppEnv>,
  cookie: string,
  listId: string,
  title: string,
  version: number,
): Promise<ItemMutationResponse> {
  return api<ItemMutationResponse>(app, 'POST', `/api/v1/lists/${listId}/items`, {
    cookie,
    body: { title, version },
  }).then((response) => must(response, 'addItem'));
}

/** A team with one project, one list and the given tasks, owned by a freshly logged-in user. */
export async function createPopulatedList(
  app: Hono<AppEnv>,
  titles: string[],
  telegramId = 100_000_001,
) {
  const owner = await login(app, telegramId);
  const team = await createTeam(app, owner.cookie);
  const project = await createProject(app, owner.cookie, team.id);
  const list = await createList(app, owner.cookie, project.id);
  let version = list.version;
  const items: TodoItemDto[] = [];
  for (const title of titles) {
    const created = await addItem(app, owner.cookie, list.id, title, version);
    version = created.version;
    items.push(created.item);
  }
  return { owner, team, project, list, items, version };
}

/** Token part of an invitation or share deep link. */
export function tokenOf(url: string): string {
  const startapp = new URL(url).searchParams.get('startapp')!;
  return startapp.slice(startapp.indexOf('_') + 1);
}

/** Logs in as a test user through the development-only auth endpoint. */
export async function login(app: Hono<AppEnv>, telegramId = 100_000_001): Promise<TestUser> {
  const response = await api<{ user: { id: string; telegramId: number } }>(
    app,
    'POST',
    '/api/v1/auth/dev',
    {
      body: { telegramId },
    },
  );
  if (response.status !== 200 || !response.cookie) {
    throw new Error(`dev login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return {
    id: response.body.user.id,
    telegramId: response.body.user.telegramId,
    cookie: response.cookie,
  };
}

/**
 * Creates a signed Telegram initData exactly as Telegram clients do:
 * secret_key = HMAC_SHA256(bot_token, "WebAppData"),
 * hash = hex(HMAC_SHA256(secret_key, data_check_string)).
 */
export function makeInitData(
  botToken: string,
  fields: Record<string, string>,
  authDateSec: number,
): string {
  const params = new URLSearchParams({ ...fields, auth_date: String(authDateSec) });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

export const TELEGRAM_USER = {
  id: 424_242,
  first_name: 'Иван',
  last_name: 'Иванов',
  username: 'ivan_test',
  language_code: 'ru',
} as const;
