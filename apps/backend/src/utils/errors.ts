import type { ApiErrorCode, TodoListDetailDto, ValidationErrorDetail } from '@todolite/shared';

export interface ApiErrorOptions {
  details?: ValidationErrorDetail[];
  /** Current server state returned with 409 VERSION_CONFLICT. */
  current?: TodoListDetailDto;
  cause?: unknown;
}

/**
 * Expected application error: rendered by the global handler as
 * `{ error: { code, message, details? } }` with the matching HTTP status.
 * Never put stack traces, SQL or secrets into `message`.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: ValidationErrorDetail[] | undefined;
  readonly current: TodoListDetailDto | undefined;

  constructor(status: number, code: ApiErrorCode, message: string, options: ApiErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.current = options.current;
  }
}

const unauthorized = (message = 'Требуется авторизация') =>
  new ApiError(401, 'UNAUTHORIZED', message);

const forbidden = (message = 'Недостаточно прав') => new ApiError(403, 'FORBIDDEN', message);

const ownerOnly = (message = 'Это действие доступно только владельцу команды') =>
  new ApiError(403, 'OWNER_ONLY', message);

const notTeamMember = (message = 'Вы не участник этой команды') =>
  new ApiError(403, 'NOT_TEAM_MEMBER', message);

const notFound = (message = 'Объект не найден') => new ApiError(404, 'NOT_FOUND', message);

const versionConflict = (current: TodoListDetailDto) =>
  new ApiError(409, 'VERSION_CONFLICT', 'Список изменился. Данные обновлены.', { current });

const limitReached = (message: string) => new ApiError(422, 'LIMIT_REACHED', message);

const validationError = (message: string, details?: ValidationErrorDetail[]) =>
  new ApiError(422, 'VALIDATION_ERROR', message, { details });

const invalidOrder = (message = 'Порядок задач не соответствует текущему списку') =>
  new ApiError(422, 'INVALID_ORDER', message);

const rateLimited = (retryAfterSec: number) =>
  new ApiError(429, 'RATE_LIMITED', 'Слишком много запросов. Попробуйте позже.', {
    cause: { retryAfterSec },
  });

const telegramNotConfigured = () =>
  new ApiError(503, 'TELEGRAM_NOT_CONFIGURED', 'Публикация недоступна: бот не настроен');

/** Factories for the errors used across the backend. */
export const errors = {
  unauthorized,
  invalidInitData: (message: string) => new ApiError(401, 'INVALID_INIT_DATA', message),
  csrfRejected: () => new ApiError(403, 'CSRF_REJECTED', 'Запрос отклонён проверкой источника'),
  forbidden,
  ownerOnly,
  notTeamMember,
  notFound,
  versionConflict,
  limitReached,
  validationError,
  invalidOrder,
  invitationExpired: () =>
    new ApiError(410, 'INVITATION_EXPIRED', 'Срок действия приглашения истёк'),
  invitationRevoked: () => new ApiError(410, 'INVITATION_REVOKED', 'Приглашение отозвано'),
  shareRevoked: () => new ApiError(410, 'SHARE_REVOKED', 'Доступ к списку закрыт'),
  listDeleted: () => new ApiError(410, 'LIST_DELETED', 'Список удалён'),
  rateLimited,
  telegramNotConfigured,
  internal: (message = 'Внутренняя ошибка сервера') => new ApiError(500, 'INTERNAL_ERROR', message),
};
