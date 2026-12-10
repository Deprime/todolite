import type { ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { ApiErrorCode, ApiErrorBody, TodoListDetailDto } from '@todolite/shared';

import type { AppEnv } from '../app/context.js';
import { ApiError } from '../utils/errors.js';

const CODE_BY_STATUS: Record<number, ApiErrorCode> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'VALIDATION_ERROR',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

const MESSAGE_BY_STATUS: Record<number, string> = {
  400: 'Некорректный запрос',
  401: 'Требуется авторизация',
  403: 'Доступ запрещён',
  404: 'Объект не найден',
  405: 'Метод не поддерживается',
  413: 'Слишком большой запрос',
  415: 'Неподдерживаемый формат данных',
  429: 'Слишком много запросов',
};

function errorBody(
  code: ApiErrorCode,
  message: string,
  details?: ApiErrorBody['error']['details'],
): ApiErrorBody {
  return { error: details ? { code, message, details } : { code, message } };
}

/**
 * Unified error format: `{ error: { code, message, details? }, current? }`.
 * Internal errors (SQL, stack traces) are logged with the request id and never sent to the
 * client.
 */
export const errorHandler: ErrorHandler<AppEnv> = (error, c) => {
  const ctx = c.get('ctx');
  const requestId = c.get('requestId');

  if (error instanceof ApiError) {
    const body: ApiErrorBody & { current?: TodoListDetailDto } = errorBody(
      error.code,
      error.message,
      error.details,
    );
    if (error.current !== undefined) body.current = error.current;
    return c.json(body, error.status as 400);
  }

  if (error instanceof HTTPException) {
    const status = error.status;
    // Hono's own messages are technical: clients get a stable, non-revealing text.
    return c.json(
      errorBody(
        CODE_BY_STATUS[status] ?? 'INTERNAL_ERROR',
        MESSAGE_BY_STATUS[status] ?? 'Некорректный запрос',
      ),
      status as 400,
    );
  }

  ctx.logger.error('Unhandled error', { requestId, method: c.req.method, path: c.req.path, error });
  return c.json(errorBody('INTERNAL_ERROR', 'Внутренняя ошибка сервера'), 500);
};

/** API routes answer with the unified error body; everything else falls through to the SPA. */
export const apiNotFound: NotFoundHandler<AppEnv> = (c) =>
  c.json(errorBody('NOT_FOUND', 'Маршрут не найден'), 404);
