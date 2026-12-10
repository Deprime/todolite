/** Machine-readable codes of the unified API error format: `{ error: { code, message } }`. */
export const API_ERROR_CODES = [
  // 401
  'UNAUTHORIZED',
  'INVALID_INIT_DATA',
  'EXPIRED_INIT_DATA',
  // 403
  'CSRF_REJECTED',
  'FORBIDDEN',
  'OWNER_ONLY',
  'NOT_TEAM_MEMBER',
  'TELEGRAM_USER_MISMATCH',
  // 404
  'NOT_FOUND',
  // 409
  'VERSION_CONFLICT',
  'ALREADY_EXISTS',
  // 410
  'INVITATION_EXPIRED',
  'INVITATION_REVOKED',
  'SHARE_REVOKED',
  'LIST_DELETED',
  // 413
  'PAYLOAD_TOO_LARGE',
  // 422
  'VALIDATION_ERROR',
  'LIMIT_REACHED',
  'INVALID_ORDER',
  // 429
  'RATE_LIMITED',
  // 503
  'TELEGRAM_NOT_CONFIGURED',
  'TELEGRAM_UNAVAILABLE',
  // 500
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
