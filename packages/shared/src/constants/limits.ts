/** Configurable MVP limits that keep published Telegram messages compact. */

/** Max tasks in one todo list. */
export const MAX_ITEMS_PER_LIST = 30;

/** Max title length (UTF-16 code units) for tasks, todo lists and projects. */
export const MAX_TITLE_LENGTH = 100;

/** Max team name length (UTF-16 code units). */
export const MAX_TEAM_NAME_LENGTH = 64;

/** Max project description length (UTF-16 code units). */
export const MAX_PROJECT_DESCRIPTION_LENGTH = 500;

/** Invitation link lifetime. */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Telegram Bot API limit for a text message, in UTF-16 code units. */
export const TELEGRAM_MESSAGE_MAX_LENGTH = 4096;

/** How long a share attempt (prepared message / inline query reference) stays usable. */
export const SHARE_ATTEMPT_TTL_MS = 60 * 60 * 1000;
