import type { InlineKeyboardMarkup, InlineQueryResult, PreparedInlineMessage } from 'grammy/types';

/** Identifies the message to edit: either an inline message or a bot-sent message. */
export interface EditMessageTarget {
  inlineMessageId?: string;
  chatId?: number;
  messageId?: number;
}

export interface PrepareInlineMessageParams {
  userId: number;
  result: InlineQueryResult;
}

export interface AnswerInlineQueryParams {
  inlineQueryId: string;
  results: InlineQueryResult[];
}

export interface TelegramBotSettings {
  /** Placeholder shown in the input field after the bot's username. */
  inlineQueryPlaceholder: string;
}

/**
 * The subset of the Telegram Bot API used by the app. Services depend on this interface, not on
 * grammy, so tests substitute a fake and no real Telegram calls are made.
 */
export interface TelegramApi {
  /** Stores a message the given user can share via Telegram.WebApp.shareMessage. */
  savePreparedInlineMessage(params: PrepareInlineMessageParams): Promise<PreparedInlineMessage>;
  /** Edits a previously published list message. */
  editMessageText(
    target: EditMessageTarget,
    text: string,
    replyMarkup?: InlineKeyboardMarkup,
  ): Promise<void>;
  /** Answers an inline query with a single personalized, non-cached result. */
  answerInlineQuery(params: AnswerInlineQueryParams): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  /** Sets the persistent menu button that opens the Mini App. */
  setMiniAppMenuButton(text: string, url: string): Promise<void>;
  /** Enables inline mode and delivery of every chosen inline result. */
  applyBotSettings(settings: TelegramBotSettings): Promise<void>;
}

export type TelegramErrorKind = 'permanent' | 'temporary' | 'not_modified';

/**
 * Error of a Telegram Bot API call.
 *  - `not_modified`: "message is not modified" — the message already has the requested content;
 *  - `temporary`: network failures, 5xx and flood control (respect `retryAfterSec`);
 *  - `permanent`: any other 4xx — the message is gone, the bot is blocked or has no rights.
 */
export class TelegramApiError extends Error {
  readonly kind: TelegramErrorKind;
  readonly method: string;
  readonly description: string | undefined;
  readonly retryAfterSec: number | undefined;

  constructor(
    kind: TelegramErrorKind,
    method: string,
    description?: string,
    retryAfterSec?: number,
    options?: { cause?: unknown },
  ) {
    const suffix = description ? `: ${description}` : '';
    super(`Telegram API ${method} failed (${kind})${suffix}`, options);
    this.name = 'TelegramApiError';
    this.kind = kind;
    this.method = method;
    this.description = description;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Shape of the error object grammy throws when the Bot API answers with ok: false. */
interface ApiErrorShape {
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

/**
 * Converts any error thrown by a Bot API call into a classified TelegramApiError.
 *
 * The Bot API reference does not publish a list of error descriptions, so classification relies
 * on the HTTP status, which is stable: flood control (429) and server errors (5xx) are worth a
 * retry, every other 4xx (message deleted, bot blocked, bad request) never succeeds on retry.
 */
export function classifyTelegramError(error: unknown, method: string): TelegramApiError {
  if (error instanceof TelegramApiError) return error;

  const shape = (error ?? {}) as ApiErrorShape;
  const description = typeof shape.description === 'string' ? shape.description : undefined;
  const errorCode = typeof shape.error_code === 'number' ? shape.error_code : undefined;

  if (description && /message is not modified/i.test(description)) {
    return new TelegramApiError('not_modified', method, description, undefined, { cause: error });
  }

  if (errorCode !== undefined) {
    const retryAfter = shape.parameters?.retry_after;
    if (errorCode === 429 || retryAfter !== undefined) {
      return new TelegramApiError('temporary', method, description, retryAfter, { cause: error });
    }
    const kind: TelegramErrorKind = errorCode >= 500 ? 'temporary' : 'permanent';
    return new TelegramApiError(kind, method, description, undefined, { cause: error });
  }

  // No API response at all (grammy's HttpError, a timeout or a dropped connection): retry later.
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = (error as { error?: unknown }).error;
  const detail = wrapped instanceof Error ? wrapped.message : undefined;
  return new TelegramApiError(
    'temporary',
    method,
    [message, detail].filter(Boolean).join(' ').slice(0, 200) || undefined,
    undefined,
    { cause: error },
  );
}
