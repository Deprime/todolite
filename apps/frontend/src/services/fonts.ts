/**
 * Шрифты из Google Fonts: Inter — для текста, Noto Color Emoji — для эмодзи (одинаковый вид на
 * всех платформах).
 *
 * Шрифты берутся напрямую из Google Fonts, а не упаковываются в приложение: Noto Color Emoji
 * целиком весит около 10 МБ, а Google нарезает его на сотню небольших файлов, и браузер
 * скачивает только те, в которых есть символы, встретившиеся на странице.
 *
 * Тег `<link>` не кладётся в index.html: синхронная таблица стилей задержала бы показ
 * приложения, пока fonts.googleapis.com не ответит. Ссылка добавляется после первого показа.
 * Пока шрифт не загрузился (или Google недоступен), работает запасная системная гарнитура.
 */
export const GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400..700&family=Noto+Color+Emoji&display=swap';

/** Часть Document, которая нужна для подключения таблицы стилей. */
export interface StylesheetHost {
  createElement(tag: 'link'): { rel: string; href: string };
  head: { append(node: unknown): void };
}

/** Добавляет в `<head>` одну таблицу стилей. */
export function loadStylesheet(host: StylesheetHost, url: string): void {
  const link = host.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  host.head.append(link);
}

/** Подключает шрифты, когда браузер свободен: им не место в очереди за первым запросом API. */
export function loadFonts(): void {
  const start = () => loadStylesheet(document, GOOGLE_FONTS_URL);
  // Safari не умеет requestIdleCallback.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start);
  else setTimeout(start, 50);
}
