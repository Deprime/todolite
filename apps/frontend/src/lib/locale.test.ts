import { describe, expect, test } from 'bun:test';

import type { UserDto } from '@todolite/shared';

import { resolveLocale } from './locale';

type LanguageSource = Pick<UserDto, 'locale' | 'languageCode'>;

describe('выбор языка интерфейса', () => {
  test('язык из настроек важнее языка Telegram и определённого ранее', () => {
    const user: LanguageSource = { locale: 'en', languageCode: 'ru' };

    expect(resolveLocale(user, 'ru')).toBe('en');
  });

  test('без выбора в настройках берётся язык клиента Telegram', () => {
    const user: LanguageSource = { locale: null, languageCode: 'en' };

    expect(resolveLocale(user, 'ru')).toBe('en');
  });

  test('язык, которого приложение не знает, и отсутствие Telegram ничего не меняют', () => {
    expect(resolveLocale({ locale: null, languageCode: 'de' }, 'en')).toBe('en');
    expect(resolveLocale({ locale: null, languageCode: 'pt-br' }, 'en')).toBe('en');
    expect(resolveLocale({ locale: null, languageCode: null }, 'en')).toBe('en');
    expect(resolveLocale(null, 'en')).toBe('en');
  });
});
