/**
 * Загрузка официального скрипта Telegram Mini Apps (`telegram-web-app.js`).
 *
 * Скрипт подключается не из index.html, а по требованию: синхронный тег `<script>` в `<head>`
 * блокирует показ приложения, пока telegram.org не ответит. В обычном браузере скрипт не нужен,
 * внутри Telegram он загружается параллельно с приложением.
 */
export const TELEGRAM_SCRIPT_URL = 'https://telegram.org/js/telegram-web-app.js';

/** Сколько ждать скрипт, прежде чем предложить повторить попытку. */
export const TELEGRAM_SCRIPT_TIMEOUT_MS = 10_000;

/** `timeout` — загрузка ещё идёт, приложение устало ждать. */
export type ScriptLoadResult = 'loaded' | 'failed' | 'timeout';

/** Часть Document, которая нужна для загрузки скрипта. */
export interface ScriptHost {
  createElement(tag: 'script'): {
    src: string;
    async: boolean;
    addEventListener(type: 'load' | 'error', listener: () => void): void;
  };
  head: { append(node: unknown): void };
}

/**
 * Загрузчик, который держит не более одной загрузки скрипта: повторные вызовы присоединяются
 * к уже идущей, а после ошибки сети начинают её заново.
 */
export function createScriptLoader(host: ScriptHost, url: string) {
  let download: Promise<'loaded' | 'failed'> | null = null;

  const request = (): Promise<'loaded' | 'failed'> => {
    if (download) return download;
    const script = host.createElement('script');
    script.src = url;
    script.async = true;
    download = new Promise<'loaded' | 'failed'>((resolve) => {
      script.addEventListener('load', () => resolve('loaded'));
      script.addEventListener('error', () => {
        download = null;
        resolve('failed');
      });
    });
    host.head.append(script);
    return download;
  };

  /**
   * Ждёт скрипт не дольше `timeoutMs`. Таймаут не отменяет загрузку: следующий вызов
   * присоединится к ней и не станет скачивать скрипт второй раз.
   */
  return async (timeoutMs: number): Promise<ScriptLoadResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ScriptLoadResult>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const result = await Promise.race([request(), timeout]);
    if (timer !== undefined) clearTimeout(timer);
    return result;
  };
}

let loadScript: ((timeoutMs: number) => Promise<ScriptLoadResult>) | null = null;

/** Загружает `telegram-web-app.js` в текущем документе (всегда одна параллельная загрузка). */
export function loadTelegramScript(timeoutMs: number): Promise<ScriptLoadResult> {
  loadScript ??= createScriptLoader(document, TELEGRAM_SCRIPT_URL);
  return loadScript(timeoutMs);
}
