import type { Context } from 'hono';
import type { ZodType } from 'zod';
import type { ValidationErrorDetail } from '@todolite/shared';

import type { AppEnv } from '../app/context.js';
import { errors } from '../utils/errors.js';

type IssuesOf = { path: PropertyKey[]; message: string };

/** Zod's built-in messages are English: never let one reach the client untranslated. */
const DEFAULT_ZOD_MESSAGE = /^Invalid input:/;

function toDetails(issues: IssuesOf[]): ValidationErrorDetail[] {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: DEFAULT_ZOD_MESSAGE.test(issue.message) ? 'Некорректное значение' : issue.message,
  }));
}

function parseWith<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = toDetails(result.error.issues);
    const first = details[0]?.message ?? 'Некорректные данные';
    throw errors.validationError(first, details);
  }
  return result.data;
}

/** A lossy decoder would turn broken bytes into U+FFFD and store the garbage as a title. */
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** Parses and validates the JSON body. An empty body is treated as `{}`. */
export async function parseJsonBody<T>(c: Context<AppEnv>, schema: ZodType<T>): Promise<T> {
  let text: string;
  try {
    text = strictUtf8.decode(await c.req.arrayBuffer());
  } catch {
    throw errors.validationError('Тело запроса должно быть в кодировке UTF-8');
  }
  if (text.trim() === '') return parseWith(schema, {});
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw errors.validationError('Некорректный JSON в теле запроса');
  }
  return parseWith(schema, json);
}

export function parseParams<T>(c: Context<AppEnv>, schema: ZodType<T>): T {
  return parseWith(schema, c.req.param());
}

export function parseQuery<T>(c: Context<AppEnv>, schema: ZodType<T>): T {
  return parseWith(schema, c.req.query());
}
