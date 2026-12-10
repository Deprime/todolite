import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

interface Variant {
  declarations: string[];
  match: Record<string, string>;
}

/** Либо строка, либо формы множественного числа (у сообщения одна переменная выбора). */
type Message = string | Variant[];

/**
 * Каталоги лежат вне `src`, а результат компиляции Paraglide в git не попадает: поэтому тесты
 * читают сами сообщения и не требуют компиляции.
 */
const read = (locale: string): Record<string, Message> =>
  JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8'));

const withoutSchema = (catalog: Record<string, Message>): string[] =>
  Object.keys(catalog).filter((key) => key !== '$schema');

/** Все тексты сообщения, включая каждую форму множественного числа. */
const textsOf = (message: Message): string[] =>
  typeof message === 'string' ? [message] : Object.values(message[0]!.match);

/** Подстановки вида {name} во всех формах сообщения. */
const placeholders = (message: Message): string[] =>
  textsOf(message)
    .flatMap((text) => text.match(/\{\w+\}/g) ?? [])
    .sort();

describe('каталог сообщений', () => {
  const ru = read('ru');
  const en = read('en');
  const keys = withoutSchema(ru);

  test('в русском и английском каталогах одни и те же сообщения', () => {
    expect(withoutSchema(en).sort()).toEqual([...keys].sort());
  });

  test('ключ сообщения — snake_case, как у скомпилированной функции', () => {
    for (const key of keys) expect(key).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
  });

  test('подстановки в обоих языках совпадают', () => {
    for (const key of keys) {
      expect([key, placeholders(en[key])]).toEqual([key, placeholders(ru[key])]);
    }
  });

  test('формы числа выбираются по счётчику count и покрывают любое число', () => {
    const plurals = keys.filter((key) => typeof ru[key] !== 'string');
    expect(plurals.length).toBeGreaterThan(0);
    for (const key of plurals) {
      expect(typeof en[key]).not.toBe('string');
      for (const catalog of [ru, en]) {
        const variant = (catalog[key] as Variant[])[0]!;
        expect(variant.declarations).toContain('local countPlural = count: plural');
        expect(variant.match['countPlural=*']).toBeDefined();
      }
    }
  });
});
