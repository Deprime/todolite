import { buildInviteStartParam, buildListStartParam, buildMiniAppUrl } from '@todolite/shared';

import type { AppContext } from '../app/context.js';
import { errors } from '../utils/errors.js';

/** The bot and the Mini App must be configured for deep links to exist. */
export function requireLinkConfig(ctx: AppContext): { botUsername: string; appShortName: string } {
  const { botUsername, appShortName } = ctx.config;
  if (!botUsername || !appShortName) throw errors.telegramNotConfigured();
  return { botUsername, appShortName };
}

/** https://t.me/<bot>/<app>?startapp=<startapp> */
export function buildMiniAppDeepLink(ctx: AppContext, startapp?: string): string {
  const { botUsername, appShortName } = requireLinkConfig(ctx);
  return buildMiniAppUrl(botUsername, appShortName, startapp);
}

/** https://t.me/<bot>/<app>?startapp=invite_<token> */
export function buildInviteUrl(ctx: AppContext, token: string): string {
  return buildMiniAppDeepLink(ctx, buildInviteStartParam(token));
}

/** https://t.me/<bot>/<app>?startapp=list_<token> */
export function buildListUrl(ctx: AppContext, token: string): string {
  return buildMiniAppDeepLink(ctx, buildListStartParam(token));
}

/** Payload of t.me/<bot>?start=<payload>, forwarded to the Mini App as startapp. */
export function parseBotStartPayload(payload: string | false | undefined): string | undefined {
  if (typeof payload !== 'string') return undefined;
  const value = payload.trim();
  // Telegram's own constraint for deep-link payloads.
  return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;
}
