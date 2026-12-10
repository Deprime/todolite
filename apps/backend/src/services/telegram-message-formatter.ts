import type { InlineKeyboardMarkup, InlineQueryResultArticle } from 'grammy/types';
import {
  TELEGRAM_MESSAGE_MAX_LENGTH,
  TODO_STATUS_ICONS,
  computeProgress,
  type TodoStatus,
} from '@todolite/shared';

import { MESSAGES } from '../config/messages.js';
import { TelegramApiError } from './telegram-api.js';

export interface PublishedItem {
  title: string;
  status: TodoStatus;
}

export interface ListMessageInput {
  listTitle: string;
  projectTitle: string;
  items: PublishedItem[];
  /** Deep link opened by the «Посмотреть» button. */
  url: string;
  /**
   * Inline result id for the «Подключить обновления» button. Shown only on initial
   * publishing: registered messages have the button removed by the sync worker.
   */
  connectResultId?: string;
}

export interface FormattedMessage {
  /** Plain text, no parse_mode: user input needs no escaping. */
  text: string;
  replyMarkup: InlineKeyboardMarkup | undefined;
}

/** Prefix of callback_data of the «Подключить обновления» button. */
export const CONNECT_CALLBACK_PREFIX = 'reg:';

/** Throws when a message would exceed the Bot API limit instead of truncating tasks. */
function assertFits(text: string): void {
  // Telegram counts UTF-16 code units, exactly like JavaScript string length.
  if (text.length > TELEGRAM_MESSAGE_MAX_LENGTH) {
    throw new TelegramApiError(
      'permanent',
      'formatList',
      `message is too long (${text.length} > ${TELEGRAM_MESSAGE_MAX_LENGTH} UTF-16 code units)`,
    );
  }
}

function keyboardFor(input: ListMessageInput): InlineKeyboardMarkup | undefined {
  const rows: InlineKeyboardMarkup['inline_keyboard'] = [
    [{ text: MESSAGES.publishedList.view, url: input.url }],
  ];
  if (input.connectResultId) {
    // 4 + 36 (UUID) = 40 bytes: within the 64-byte callback_data limit.
    rows.push([
      {
        text: MESSAGES.publishedList.connectUpdates,
        callback_data: `${CONNECT_CALLBACK_PREFIX}${input.connectResultId}`,
      },
    ]);
  }
  return { inline_keyboard: rows };
}

/**
 * Builds the text and the inline keyboard of a published todo list.
 *
 *   📋 Подготовка MVP
 *   Проект: Запуск приложения
 *
 *   ✅ Создать репозиторий
 *   🕒 Разработать API
 *   ⬜ Подготовить интерфейс
 *
 *   Выполнено: 2 из 5 (40%)
 */
export class TelegramMessageFormatter {
  /** Message of a live list with the «Посмотреть» button. */
  formatList(input: ListMessageInput): FormattedMessage {
    const lines = [
      `${MESSAGES.publishedList.titleIcon} ${input.listTitle}`,
      `${MESSAGES.publishedList.projectPrefix}${input.projectTitle}`,
      '',
    ];

    if (input.items.length === 0) {
      lines.push(MESSAGES.publishedList.emptyList);
    } else {
      // Every task is kept in order: tasks are never truncated silently.
      for (const item of input.items) {
        lines.push(`${TODO_STATUS_ICONS[item.status]} ${item.title}`);
      }
    }

    const progress = computeProgress(input.items.map((item) => item.status));
    lines.push(
      '',
      MESSAGES.publishedList.progress(progress.done, progress.total, progress.percent),
    );

    const text = lines.join('\n');
    assertFits(text);
    return { text, replyMarkup: keyboardFor(input) };
  }

  /** InlineQueryResultArticle carrying the list message. */
  toInlineResult(resultId: string, input: ListMessageInput): InlineQueryResultArticle {
    const { text, replyMarkup } = this.formatList(input);
    const progress = computeProgress(input.items.map((item) => item.status));
    return {
      type: 'article',
      id: resultId,
      title: `${MESSAGES.publishedList.titleIcon} ${input.listTitle}`,
      description: MESSAGES.publishedList.progress(progress.done, progress.total, progress.percent),
      // Bot API 10.5: InputTextMessageContent has no discriminator field.
      input_message_content: { message_text: text },
      reply_markup: replyMarkup,
    };
  }

  /** Replaces the messages of a deleted list. */
  formatDeleted(): FormattedMessage {
    return { text: MESSAGES.publishedList.deleted, replyMarkup: undefined };
  }

  /** Replaces the messages published through a revoked public link. */
  formatAccessRevoked(): FormattedMessage {
    return { text: MESSAGES.publishedList.accessRevoked, replyMarkup: undefined };
  }
}
