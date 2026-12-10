import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import { TOKEN_PATTERN } from '@todolite/shared';

/** UUID v4 for internal entity ids. */
export function newId(): string {
  return randomUUID();
}

/** Cryptographically random 256-bit token in base64url (43 characters, URL-safe). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/**
 * Tokens are looked up by hash, so a database leak does not expose usable invitation and
 * share links.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time comparison of two same-length strings (e.g. hex signatures). */
export function safeEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function deriveKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, '', 'todolite/token-encryption/v1', 32));
}

/**
 * AES-256-GCM encryption of invitation and share tokens. The server needs the open value to
 * show the link to the owner and to build the "Посмотреть" button, so a plain hash is not
 * enough — but the database never stores the open token in clear.
 */
export function encryptToken(plainText: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function decryptToken(payload: string, secret: string): string | null {
  try {
    const raw = Buffer.from(payload, 'base64url');
    if (raw.length <= 28) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    // Wrong key (SESSION_SECRET changed) or corrupted value: the link is no longer re-copyable.
    return null;
  }
}

/** Stable fingerprint of a message (text + keyboard) used to skip no-op Telegram edits. */
export function hashMessage(text: string, replyMarkup: unknown): string {
  return createHash('sha256')
    .update(text)
    .update('\u0000')
    .update(replyMarkup === undefined ? '' : JSON.stringify(replyMarkup))
    .digest('hex');
}

export function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}
