/**
 * Единственная зависимость от Telegram Mini Apps SDK в приложении.
 *
 * Обёртки SDK безопасны вне Telegram: каждая функция проверена через `isAvailable()`, поэтому
 * в обычном браузере (разработка, публичные ссылки) фасад просто ничего не делает.
 */
import { createSubscriber } from 'svelte/reactivity';
import {
  hapticFeedback,
  backButton,
  init as initSdk,
  initData,
  miniApp,
  on,
  openLink,
  openTelegramLink,
  shareMessage,
  shareURL,
  switchInlineQuery,
  themeParams,
  viewport,
} from '@telegram-apps/sdk';

import {
  loadTelegramScript,
  TELEGRAM_SCRIPT_TIMEOUT_MS,
  type ScriptLoadResult,
} from './telegram-script';

export type ShareOutcome = 'sent' | 'cancelled' | 'unsupported';

/**
 * Результат запуска:
 *  - `ready` — приложение открыто в Telegram, SDK инициализирован;
 *  - `browser` — обычный браузер, SDK не нужен;
 *  - `unavailable` — в Telegram не загрузился официальный скрипт: без него вход невозможен.
 */
export type TelegramLoadResult = 'ready' | 'browser' | 'unavailable';

/**
 * Клиент Telegram всегда открывает Mini App с параметрами `#tgWebAppPlatform=…&tgWebAppData=…`
 * в адресе — по ним среда распознаётся ещё до загрузки SDK.
 */
function openedInTelegram(): boolean {
  return /[#&]tgWebApp\w+=/.test(window.location.hash);
}

/** Вызов обёртки SDK: вне Telegram или без поддержки молча пропускается. */
function safe(run: () => unknown): void {
  try {
    run();
  } catch {
    // The client does not support it: not an error for the user.
  }
}

class TelegramBridge {
  private readonly insideTelegram = openedInTelegram();
  private prepared = false;
  private readonly updaters = new Set<() => void>();
  /** Делает `available` реактивным для эффектов и производных значений Svelte. */
  private readonly track = createSubscriber((update) => {
    this.updaters.add(update);
    return () => {
      this.updaters.delete(update);
    };
  });

  /** Приложение открыто внутри клиента Telegram и SDK готов. */
  get available(): boolean {
    this.track();
    return this.prepared;
  }

  /**
   * Подключает официальный скрипт Telegram и инициализирует SDK: тему, кнопку «Назад» и
   * safe area. В обычном браузере скрипт не нужен, поэтому `load()` завершается сразу.
   * После `unavailable` вызов стоит повторить — загрузка продолжается в фоне.
   */
  async load(): Promise<TelegramLoadResult> {
    if (!this.insideTelegram) return 'browser';
    if (this.prepared) return 'ready';
    const script: ScriptLoadResult = await loadTelegramScript(TELEGRAM_SCRIPT_TIMEOUT_MS);
    if (script !== 'loaded') return 'unavailable';
    this.prepare();
    return this.prepared ? 'ready' : 'unavailable';
  }

  private prepare(): void {
    try {
      initSdk();
      initData.restore();
      miniApp.mountSync();
      themeParams.mountSync();
      miniApp.bindCssVars();
      themeParams.bindCssVars();
      backButton.mount();
      miniApp.ready();
      viewport
        .mount()
        .then(() => {
          viewport.bindCssVars();
          // Раскрывает приложение, если клиент открыл его в свёрнутом виде.
          if (!viewport.isExpanded()) viewport.expand.ifAvailable();
        })
        .catch(() => {});
      this.setPrepared(true);
    } catch {
      this.setPrepared(false);
    }
  }

  private setPrepared(value: boolean): void {
    if (this.prepared === value) return;
    this.prepared = value;
    this.updaters.forEach((update) => update());
  }

  /** Подписанные данные авторизации; вне Telegram их нет. */
  initData(): string | undefined {
    return this.prepared ? initData.raw() : undefined;
  }

  /** Параметр `startapp` deep link, если приложение открыто по ссылке. */
  startParam(): string | undefined {
    return this.prepared ? safeValue(() => initData.startParam()) : undefined;
  }

  setBackVisible(visible: boolean): void {
    if (!this.prepared) return;
    safe(() => (visible ? backButton.show : backButton.hide).ifAvailable());
  }

  /** Возвращает функцию отписки. */
  onBack(handler: () => void): () => void {
    if (!this.prepared) return () => {};
    let off: (() => void) | undefined;
    try {
      off = backButton.onClick(handler);
    } catch {
      return () => {};
    }
    return () => off?.();
  }

  readonly haptic = {
    impact: () => safe(() => hapticFeedback.impactOccurred.ifAvailable('light')),
    select: () => safe(() => hapticFeedback.selectionChanged.ifAvailable()),
    success: () => safe(() => hapticFeedback.notificationOccurred.ifAvailable('success')),
    error: () => safe(() => hapticFeedback.notificationOccurred.ifAvailable('error')),
  };

  /** Поддерживает ли клиент Telegram.WebApp.shareMessage (Bot API 8.0). */
  canSharePrepared(): boolean {
    return this.prepared && shareMessage.isAvailable();
  }

  /**
   * Открывает нативный выбор чата для подготовленного сообщения. Промис завершается, когда
   * сообщение отправлено; отмена или сбой клиентом дают `cancelled`.
   */
  async sharePrepared(id: string): Promise<ShareOutcome> {
    if (!this.canSharePrepared()) return 'unsupported';
    try {
      await shareMessage(id);
      return 'sent';
    } catch {
      return 'cancelled';
    }
  }

  /** Резервный способ: подставить запрос бота в поле ввода выбранного чата. */
  switchInline(query: string): boolean {
    if (!this.prepared || !switchInlineQuery.isAvailable()) return false;
    return safeResult(() => switchInlineQuery(query, ['users', 'groups']));
  }

  /** Открывает ссылку: `https://t.me/…` — внутри Telegram, остальные — в браузере. */
  open(url: string): void {
    if (this.prepared && /^https:\/\/t\.me\//.test(url) && openTelegramLink.isAvailable()) {
      safe(() => openTelegramLink(url));
      return;
    }
    openLink.ifAvailable(url);
  }

  /**
   * Предлагает отправить ссылку в чат через «Поделиться» Telegram.
   * Вне Telegram копирует ссылку в буфер обмена; вернувшееся значение говорит, что сделано.
   */
  shareLink(url: string, text?: string): 'shared' | 'copied' {
    if (this.prepared && shareURL.isAvailable()) {
      safe(() => shareURL(url, text));
      return 'shared';
    }
    void this.copy(url);
    return 'copied';
  }

  /** Копирует текст; `false`, если буфер обмена недоступен. */
  async copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return legacyCopy(text);
    }
  }

  isDark(): boolean {
    if (this.prepared) return themeParams.isDark();
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /** Тема сменилась (пользователь переключил тему Telegram или системы). */
  onThemeChange(handler: (dark: boolean) => void): () => void {
    if (!this.prepared) {
      const query = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => handler(query.matches);
      query.addEventListener('change', listener);
      return () => query.removeEventListener('change', listener);
    }
    // The SDK updates its own signals first; reading them on the next tick sees the new theme.
    return on('theme_changed', () => {
      setTimeout(() => handler(themeParams.isDark()), 0);
    });
  }

  /** Приложение видимо пользователю: polling и анимации работают только тогда. */
  isActive(): boolean {
    if (document.visibilityState === 'hidden') return false;
    return this.prepared ? miniApp.isActive() : true;
  }

  /** Видимость изменилась (свернули приложение, вернулись в него). */
  onActiveChange(handler: (active: boolean) => void): () => void {
    const listeners: Array<() => void> = [];
    const visibility = () => handler(this.isActive());
    document.addEventListener('visibilitychange', visibility);
    listeners.push(() => document.removeEventListener('visibilitychange', visibility));
    if (this.prepared) {
      const off = on('visibility_changed', () => {
        setTimeout(visibility, 0);
      });
      listeners.push(off);
    }
    return () => listeners.forEach((off) => off());
  }
}

function safeValue<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function safeResult(run: () => void): boolean {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export const telegram = new TelegramBridge();
