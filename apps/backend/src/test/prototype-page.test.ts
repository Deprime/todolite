import { describe, expect, it } from 'bun:test';

import { renderPrototypePage } from '../proto/prototype-page.js';

/**
 * The prototype page cannot be opened in Telegram by an automated test. What can be checked is
 * that it is a complete document whose script is syntactically valid: a typo there would
 * otherwise stay unnoticed until someone runs the manual verification.
 */
describe('prototype page', () => {
  const html = renderPrototypePage('https://t.me/todolite_test_bot/todolite', 'proto_');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';

  it('is a complete document that loads the official Telegram script', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(html).toContain('<script src="https://telegram.org/js/telegram-web-app.js"></script>');
    expect(html).toContain('lang="ru"');
  });

  it('has a script that parses', () => {
    expect(script.length).toBeGreaterThan(1000);
    expect(() => new Function(script)).not.toThrow();
  });

  it('keeps escaped sequences and interpolations out of the inline script', () => {
    // The script is a template literal in TypeScript: leftovers would mean broken escaping.
    expect(script).not.toContain('${');
    expect(script).not.toContain('\\\\');
    expect(script).toContain(
      "out.textContent = new Date().toLocaleTimeString() + '  ' + message + '\\n' + out.textContent",
    );
    expect(script).toContain("replace(/^\\d+\\. /, '')");
    expect(script).toContain(
      "tg.openTelegramLink('https://t.me/todolite_test_bot/todolite?startapp=proto_' + value)",
    );
    expect(script).toContain("tg.switchInlineQuery('proto_' + value, ['users', 'groups'])");
  });

  it('offers a button for every step of the verification', () => {
    for (const id of [
      'share-prepared',
      'share-inline',
      'deep-link',
      'edit',
      'refresh',
      'checks',
      'events',
      'output',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
  });
});
