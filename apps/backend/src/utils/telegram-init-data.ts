import { z } from 'zod';

import { ApiError } from '../utils/errors.js';
import { hmacSha256, safeEqual } from '../utils/crypto.js';

const initDataUserSchema = z.object({
  id: z.number().int().positive(),
  first_name: z.string().max(256),
  last_name: z.string().max(256).optional(),
  username: z.string().max(256).optional(),
  language_code: z.string().max(64).optional(),
  photo_url: z.string().max(2048).optional(),
});

/** Profile fields taken from a verified Telegram initData payload. */
export interface TelegramUserProfile {
  telegramId: number;
  firstName: string;
  lastName: string | null;
  username: string | null;
  languageCode: string | null;
  photoUrl: string | null;
}

export interface VerifiedInitData {
  user: TelegramUserProfile;
  /** Unix time (seconds) when Telegram generated the initData. */
  authDate: number;
}

/** Allowed clock skew for auth_date values that lie in the future. */
const FUTURE_SKEW_SEC = 60;

/**
 * Verifies Telegram.WebApp.initData exactly as described in
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app:
 * the received `hash` must equal hex(HMAC_SHA256(data_check_string, secret_key)), where
 * secret_key = HMAC_SHA256(bot_token, "WebAppData") and data_check_string is all other
 * fields sorted alphabetically as `key=<value>` joined by line feeds.
 *
 * Nothing from initDataUnsafe is trusted: the user identity comes only from this payload.
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  maxAgeSec: number,
  nowMs: number = Date.now(),
): VerifiedInitData {
  const invalid = (reason: string): ApiError =>
    new ApiError(401, 'INVALID_INIT_DATA', 'Данные авторизации Telegram недействительны', {
      cause: new Error(reason),
    });

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    throw invalid('malformed query string');
  }

  const hash = params.get('hash')?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) throw invalid('missing or malformed hash');

  const entries = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join('\n');

  const secretKey = hmacSha256('WebAppData', botToken);
  const signature = hmacSha256(secretKey, dataCheckString).toString('hex');
  if (!safeEqual(signature, hash)) throw invalid('signature mismatch');

  const rawAuthDate = params.get('auth_date');
  const authDate = rawAuthDate === null ? Number.NaN : Number(rawAuthDate);
  if (!Number.isInteger(authDate) || authDate <= 0) throw invalid('missing auth_date');

  const nowSec = Math.floor(nowMs / 1000);
  if (authDate > nowSec + FUTURE_SKEW_SEC) throw invalid('auth_date is in the future');
  if (nowSec - authDate > maxAgeSec) {
    throw new ApiError(
      401,
      'EXPIRED_INIT_DATA',
      'Данные авторизации Telegram устарели. Откройте приложение заново.',
    );
  }

  const rawUser = params.get('user');
  if (!rawUser) throw invalid('missing user');
  let userJson: unknown;
  try {
    userJson = JSON.parse(rawUser);
  } catch {
    throw invalid('user is not valid JSON');
  }
  const parsedUser = initDataUserSchema.safeParse(userJson);
  if (!parsedUser.success) throw invalid('invalid user payload');

  const user = parsedUser.data;
  return {
    user: {
      telegramId: user.id,
      firstName: user.first_name.trim() || 'Telegram User',
      lastName: user.last_name?.trim() || null,
      username: user.username?.trim() || null,
      languageCode: user.language_code?.trim() || null,
      photoUrl: user.photo_url?.trim() || null,
    },
    authDate,
  };
}
