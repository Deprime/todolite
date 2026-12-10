import { m } from '../paraglide/messages.js';

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

/** Короткие сообщения внизу экрана: «скопировано», ошибка сохранения и т. п. */
class ToastStore {
  items = $state<ToastItem[]>([]);
  private sequence = 0;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();

  show(message: string, kind: ToastKind = 'info', durationMs = 2_800): void {
    const id = ++this.sequence;
    // Not more than three at a time: the oldest one gives way.
    const rest = this.items.length >= 3 ? this.items.slice(1) : this.items;
    this.items = [...rest, { id, message, kind }];
    this.timers.set(
      id,
      setTimeout(() => this.dismiss(id), durationMs),
    );
  }

  success(message: string): void {
    this.show(message, 'success');
  }

  error(message: string): void {
    this.show(message || m.errors_unknown(), 'error', 4_200);
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    this.items = this.items.filter((item) => item.id !== id);
  }
}

export const toasts = new ToastStore();
