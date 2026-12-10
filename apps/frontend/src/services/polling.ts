/**
 * Polling открытого todo-листа (спецификация, §18): пока приложение активно — каждые 3–5 с,
 * в неактивном — никогда, при возвращении — сразу.
 *
 * Это только транспорт. Потребитель сам решает, что делать с ответом, поэтому позже polling
 * можно заменить на SSE или WebSocket, не трогая логику списка.
 */
export interface PollingEnvironment {
  /** Пользователь видит приложение прямо сейчас. */
  isForeground(): boolean;
  /** Подписка на «пользователь вернулся» (свернули и открыли, переключилась вкладка, появилась сеть). */
  onReturn(listener: () => void): () => void;
}

export const browserPollingEnvironment: PollingEnvironment = {
  isForeground: () => document.visibilityState !== 'hidden',
  onReturn: (listener) => {
    const visible = () => {
      if (document.visibilityState !== 'hidden') listener();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    window.addEventListener('online', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
      window.removeEventListener('online', visible);
    };
  },
};

export interface PollerOptions {
  intervalMs: number;
  /** Выполняет один запрос; ошибки обрабатывает сам потребитель. */
  fetch: () => Promise<unknown>;
  environment?: PollingEnvironment;
}

export class Poller {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private inFlight: Promise<void> | null = null;
  private running = false;
  private readonly environment: PollingEnvironment;

  constructor(private readonly options: PollerOptions) {
    this.environment = options.environment ?? browserPollingEnvironment;
  }

  /** Начинает цикл с немедленного первого запроса. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribe = this.environment.onReturn(() => void this.refresh());
    void this.refresh();
  }

  /** Останавливает цикл; запрос в полёте завершится, его результат потребитель отбросит. */
  stop(): void {
    this.running = false;
    this.clearTimer();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Запрашивает данные сейчас (не дублируя запрос в полёте) и перезапускает интервал. */
  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.clearTimer();
    const run = this.cycle().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async cycle(): Promise<void> {
    if (!this.running) return;
    if (this.environment.isForeground()) {
      try {
        await this.options.fetch();
      } catch {
        // Ошибка одного запроса не останавливает цикл; потребитель уже на неё отреагировал.
      }
    }
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.cycle();
    }, this.options.intervalMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
