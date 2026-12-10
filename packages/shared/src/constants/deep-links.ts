/**
 * `startapp` values of Mini App deep links (https://t.me/<bot>/<app>?startapp=<value>).
 * The value is passed to the Mini App as `start_param`.
 */
export const START_PARAM_INVITE_PREFIX = 'invite_';
export const START_PARAM_LIST_PREFIX = 'list_';

/** Shared token alphabet: base64url (A-Z a-z 0-9 - _). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface ParsedStartParam {
  type: 'invite' | 'list';
  token: string;
}

export function parseStartParam(value: string | null | undefined): ParsedStartParam | null {
  if (!value) return null;
  if (value.startsWith(START_PARAM_INVITE_PREFIX)) {
    return { type: 'invite', token: value.slice(START_PARAM_INVITE_PREFIX.length) };
  }
  if (value.startsWith(START_PARAM_LIST_PREFIX)) {
    return { type: 'list', token: value.slice(START_PARAM_LIST_PREFIX.length) };
  }
  return null;
}

export function buildInviteStartParam(token: string): string {
  return `${START_PARAM_INVITE_PREFIX}${token}`;
}

export function buildListStartParam(token: string): string {
  return `${START_PARAM_LIST_PREFIX}${token}`;
}

export function buildMiniAppUrl(
  botUsername: string,
  appShortName: string,
  startapp?: string,
): string {
  const base = `https://t.me/${botUsername}/${appShortName}`;
  return startapp ? `${base}?startapp=${startapp}` : base;
}
