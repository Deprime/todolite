/**
 * Поведение диалога (Modal, BottomSheet): фокус не уходит за его пределы, Esc закрывает,
 * прокрутка страницы под ним блокируется, по закрытии фокус возвращается прежнему элементу.
 */
export interface DialogOptions {
  onClose(): void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function dialog(
  node: HTMLElement,
  options: DialogOptions,
): {
  update(next: DialogOptions): void;
  destroy(): void;
} {
  let current = options;
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const previousOverflow = document.body.style.overflow;

  const focusable = () =>
    Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.getClientRects().length > 0,
    );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      current.onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const list = focusable();
    if (list.length === 0) return;
    const first = list[0]!;
    const last = list.at(-1)!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !node.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !node.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.body.style.overflow = 'hidden';

  // The element is not in the DOM yet when the action runs: focus on the next microtask.
  queueMicrotask(() => {
    const preferred = node.querySelector<HTMLElement>('[data-autofocus]');
    (preferred ?? focusable()[0] ?? node).focus();
  });

  return {
    update(next: DialogOptions) {
      current = next;
    },
    destroy() {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    },
  };
}
