import { describe, expect, test } from 'bun:test';

import { GOOGLE_FONTS_URL, loadStylesheet, type StylesheetHost } from './fonts';

function fakeHost() {
  const appended: unknown[] = [];
  const host: StylesheetHost = {
    createElement: (tag) => ({ tag, rel: '', href: '' }),
    head: { append: (node) => appended.push(node) },
  };
  return { host, appended };
}

describe('шрифты Google Fonts', () => {
  test('таблица стилей добавляется в head с адресом шрифтов', () => {
    const { host, appended } = fakeHost();

    loadStylesheet(host, GOOGLE_FONTS_URL);

    expect(appended).toEqual([{ tag: 'link', rel: 'stylesheet', href: GOOGLE_FONTS_URL }]);
  });

  test('запрашиваются Inter и Noto Color Emoji с заменой системного шрифта после загрузки', () => {
    const params = new URL(GOOGLE_FONTS_URL).searchParams.getAll('family');

    expect(params).toEqual(['Inter:wght@400..700', 'Noto Color Emoji']);
    expect(new URL(GOOGLE_FONTS_URL).searchParams.get('display')).toBe('swap');
  });
});
