import { matchRoute, type Route } from '../lib/router';

const readPath = () => `${window.location.pathname}${window.location.search}`;

/**
 * История приложения на History API. Номер записи хранится в `history.state`, поэтому кнопка
 * «Назад» Telegram знает, есть ли куда возвращаться внутри приложения (спецификация, §20).
 */
class RouterStore {
  path = $state(readPath());
  index = $state(0);
  route: Route = $derived(matchRoute(this.path));
  canBack = $derived(this.index > 0);

  constructor() {
    this.replace(this.path);
    window.addEventListener('popstate', this.onPopState);
  }

  go(path: string): void {
    if (path === this.path) return;
    this.index += 1;
    window.history.pushState({ todolite: this.index }, '', path);
    this.path = path;
    window.scrollTo(0, 0);
  }

  /** Заменяет текущую запись: для редиректов после входа и deep link. */
  replace(path: string): void {
    window.history.replaceState({ todolite: this.index }, '', path);
    this.path = path;
  }

  /** Возвращает false, если внутри приложения возвращаться некуда. */
  back(): boolean {
    if (this.index <= 0) return false;
    window.history.back();
    return true;
  }

  private onPopState = (event: PopStateEvent): void => {
    const index = (event.state as { todolite?: number } | null)?.todolite;
    // Запись создана не этим маршрутизатором (её больше не бывает, но осмотрительность дешевле).
    this.index = typeof index === 'number' ? index : 0;
    this.path = readPath();
  };
}

export const router = new RouterStore();
