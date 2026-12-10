import { describe, expect, test } from 'bun:test';

import { formatDate } from './format';

describe('formatDate', () => {
  // Полдень по местному времени: при разборе получится та же дата в любом часовом поясе.
  const iso = new Date(2025, 11, 31, 12).toISOString();

  test('дата следует языку интерфейса', () => {
    expect(formatDate(iso, 'ru')).toBe('31 декабря');
    expect(formatDate(iso, 'en')).toBe('December 31');
  });

  test('со временем дата получается подробнее', () => {
    expect(formatDate(iso, 'ru', true)).not.toBe(formatDate(iso, 'ru'));
  });

  test('неверная дата даёт пустую строку', () => {
    expect(formatDate('не дата', 'ru')).toBe('');
  });
});
