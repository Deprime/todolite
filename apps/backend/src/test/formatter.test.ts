import { describe, expect, it } from 'bun:test';
import type { InlineKeyboardMarkup, InlineQueryResultArticle } from 'grammy/types';

import {
  MAX_ITEMS_PER_LIST,
  MAX_TITLE_LENGTH,
  TELEGRAM_MESSAGE_MAX_LENGTH,
} from '@todolite/shared';

import {
  TelegramMessageFormatter,
  type ListMessageInput,
} from '../services/telegram-message-formatter.js';
import { TelegramApiError } from '../services/telegram-api.js';

const URL = `https://t.me/todolite_test_bot/todolite?startapp=list_${'a'.repeat(43)}`;
const RESULT_ID = '9d2f4c1e-6b3a-4c5d-8e7f-0a1b2c3d4e5f';

const input = (overrides: Partial<ListMessageInput> = {}): ListMessageInput => ({
  listTitle: 'Подготовка MVP',
  projectTitle: 'Запуск приложения',
  url: URL,
  items: [
    { title: 'Создать репозиторий', status: 'done' },
    { title: 'Настроить окружение', status: 'done' },
    { title: 'Разработать API', status: 'in_progress' },
    { title: 'Подготовить интерфейс', status: 'default' },
    { title: 'Развернуть приложение', status: 'default' },
  ],
  ...overrides,
});

describe('TelegramMessageFormatter', () => {
  const formatter = new TelegramMessageFormatter();

  it('renders the reference message from the specification', () => {
    const { text } = formatter.formatList(input());
    expect(text).toBe(
      [
        '📋 Подготовка MVP',
        'Проект: Запуск приложения',
        '',
        '✅ Создать репозиторий',
        '✅ Настроить окружение',
        '🕒 Разработать API',
        '⬜ Подготовить интерфейс',
        '⬜ Развернуть приложение',
        '',
        'Выполнено: 2 из 5 (40%)',
      ].join('\n'),
    );
  });

  it('renders an empty list without a progress division by zero', () => {
    const { text } = formatter.formatList(input({ items: [] }));
    expect(text).toBe(
      [
        '📋 Подготовка MVP',
        'Проект: Запуск приложения',
        '',
        'Пока нет задач',
        '',
        'Выполнено: 0 из 0 (0%)',
      ].join('\n'),
    );
  });

  it('rounds the progress to whole percents', () => {
    const one = (status: 'default' | 'done') => ({ title: 'x', status });
    expect(
      formatter.formatList(input({ items: [one('done'), one('default'), one('default')] })).text,
    ).toContain('Выполнено: 1 из 3 (33%)');
    expect(
      formatter.formatList(input({ items: [one('done'), one('done'), one('default')] })).text,
    ).toContain('Выполнено: 2 из 3 (67%)');
    expect(formatter.formatList(input({ items: [one('done')] })).text).toContain(
      'Выполнено: 1 из 1 (100%)',
    );
  });

  it('keeps every task in order and within the Bot API limit at the maximum sizes', () => {
    const items = Array.from({ length: MAX_ITEMS_PER_LIST }, (_, index) => ({
      title: `${index}`.padStart(2, '0') + 'з'.repeat(MAX_TITLE_LENGTH - 2),
      status: 'default' as const,
    }));
    const { text } = formatter.formatList(
      input({
        listTitle: 'н'.repeat(MAX_TITLE_LENGTH),
        projectTitle: 'п'.repeat(MAX_TITLE_LENGTH),
        items,
      }),
    );

    const lines = text.split('\n');
    // The order of tasks is preserved and nothing is truncated.
    expect(lines.slice(3, 3 + MAX_ITEMS_PER_LIST)).toEqual(items.map((item) => `⬜ ${item.title}`));
    expect(lines[0]).toBe(`📋 ${'н'.repeat(MAX_TITLE_LENGTH)}`);
    expect(lines[1]).toBe(`Проект: ${'п'.repeat(MAX_TITLE_LENGTH)}`);
    expect(lines.at(-1)).toBe(`Выполнено: 0 из ${MAX_ITEMS_PER_LIST} (0%)`);
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MESSAGE_MAX_LENGTH);
  });

  it('refuses an oversized message instead of cutting tasks', () => {
    const items = Array.from({ length: 45 }, (_, index) => ({
      title: `${index}`.padStart(2, '0') + 'з'.repeat(MAX_TITLE_LENGTH - 2),
      status: 'default' as const,
    }));
    expect(() => formatter.formatList(input({ items }))).toThrow(TelegramApiError);
    try {
      formatter.formatList(input({ items }));
    } catch (error) {
      expect((error as TelegramApiError).kind).toBe('permanent');
    }
  });

  it('sends plain text: user input needs no escaping and is never interpreted', () => {
    const title = '<b>жирный</b> & "кавычки" _курсив_ *звёздочки* `код` [ссылка](http://x)';
    const result = formatter.toInlineResult(
      RESULT_ID,
      input({ listTitle: title, items: [{ title, status: 'default' }] }),
    );

    expect(result.input_message_content).toEqual({
      message_text: expect.stringContaining(title),
    });
    expect(result.input_message_content).not.toHaveProperty('parse_mode');
    expect(result.input_message_content).not.toHaveProperty('entities');
  });

  it('attaches the "Посмотреть" link and the "Подключить обновления" callback button', () => {
    const { replyMarkup } = formatter.formatList(input({ connectResultId: RESULT_ID }));

    expect(replyMarkup).toEqual({
      inline_keyboard: [
        [{ text: 'Посмотреть', url: URL }],
        [{ text: '🔄 Подключить обновления', callback_data: `reg:${RESULT_ID}` }],
      ],
    });
    // callback_data is limited to 64 bytes.
    expect(new TextEncoder().encode(`reg:${RESULT_ID}`).length).toBeLessThanOrEqual(64);
  });

  it('omits the callback button when no result id is given', () => {
    const { replyMarkup } = formatter.formatList(input());
    expect((replyMarkup as InlineKeyboardMarkup).inline_keyboard).toEqual([
      [{ text: 'Посмотреть', url: URL }],
    ]);
  });

  it('builds a complete InlineQueryResultArticle', () => {
    const result = formatter.toInlineResult(RESULT_ID, input({ connectResultId: RESULT_ID }));

    expect(result.type).toBe('article');
    expect(result.id).toBe(RESULT_ID);
    expect(result.title).toBe('📋 Подготовка MVP');
    expect(result.description).toBe('Выполнено: 2 из 5 (40%)');
    const { text } = formatter.formatList(input({ connectResultId: RESULT_ID }));
    expect((result.input_message_content as { message_text: string }).message_text).toBe(text);
    expect(result.reply_markup?.inline_keyboard[0][0]).toEqual({ text: 'Посмотреть', url: URL });
    // Nothing in the article carries a parse mode that user input could break.
    const serialized = JSON.stringify(result satisfies InlineQueryResultArticle);
    expect(serialized).not.toContain('parse_mode');
    expect(serialized).not.toContain('<');
  });

  it('renders terminal notices without any keyboard', () => {
    expect(formatter.formatDeleted()).toEqual({
      text: 'Этот список удалён',
      replyMarkup: undefined,
    });
    expect(formatter.formatAccessRevoked()).toEqual({
      text: '🔒 Доступ к списку закрыт владельцем команды',
      replyMarkup: undefined,
    });
  });
});
