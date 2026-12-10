/**
 * Ручная сортировка перетаскиванием за рукоятку (спецификация, §12).
 *
 * Использование: `use:sortable` на контейнере. Его потомки с `data-sortable-id` — строки;
 * внутри каждой может быть элемент `data-drag-handle` (рукоятка).
 *
 * Как это работает:
 *  - прокрутка не конфликтует с сортировкой, потому что у рукоятки `touch-action: none` —
 *    за неё страница не прокручивается, а за остальную площадь строки перетаскивания нет;
 *  - пока строку тащат, порядок в DOM не меняется: перетаскиваемая строка следует за пальцем
 *    через `transform`, а строки, которые она пересекла, сдвигаются на её высоту с плавным
 *    переходом;
 *  - при отпускании строка доезжает до своего слота и только затем порядок применяется
 *    к данным (`onDrop`), поэтому DOM меняется незаметно для глаза.
 *
 * С клавиатуры: фокус на рукоятке, ArrowUp / ArrowDown меняют порядок.
 */
import { tick } from 'svelte';

import { dropIndex } from './target';

export interface SortableOptions {
  /** Новый порядок: id всех строк контейнера. */
  onDrop(orderedIds: string[]): void;
  onStart?(): void;
  /** Строка пересекла соседнюю (для тактильного отклика). */
  onMove?(): void;
  onEnd?(): void;
  enabled?: boolean;
}

interface Drag {
  row: HTMLElement;
  rows: HTMLElement[];
  /** Центры строк по вертикали в момент начала перетаскивания (координаты окна). */
  centers: number[];
  originIndex: number;
  targetIndex: number;
  startY: number;
  height: number;
  pointerId: number;
  startScrollY: number;
}

/** Насколько нужно сдвинуть палец, чтобы это считалось перетаскиванием, а не нажатием. */
const THRESHOLD_PX = 6;
/** Время доезда строки в слот после отпускания. */
const SETTLE_MS = 160;
/** Зона у края экрана, где список прокручивается сам. */
const EDGE_PX = 56;
const EDGE_STEP_PX = 8;

export function sortable(
  node: HTMLElement,
  options: SortableOptions,
): { update(next: SortableOptions): void; destroy(): void } {
  let current = options;
  /** Нажали на рукоятку, но ещё не сдвинули. */
  let pressed: { pointerId: number; row: HTMLElement; x: number; y: number } | null = null;
  let drag: Drag | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let frame: number | null = null;
  let lastClientY = 0;

  const rows = () => Array.from(node.querySelectorAll<HTMLElement>('[data-sortable-id]'));

  const stopListening = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
  };

  function clearStyles(state: Drag): void {
    node.classList.remove('is-sorting');
    state.row.classList.remove('is-dragging', 'is-settling');
    for (const row of state.rows) row.style.transform = '';
  }

  /**
   * Применяет новый порядок без скачка. Позиции строк измеряются до применения (при
   * перетаскивании — вместе со сдвигами, то есть там, где их видит пользователь), затем
   * порядок меняется в данных, и каждая строка, чьё место в потоке изменилось, плавно
   * доезжает обратно.
   */
  async function applyOrder(
    ids: string[],
    affected: HTMLElement[],
    state: Drag | null,
  ): Promise<void> {
    const before = new Map(affected.map((row) => [row, row.getBoundingClientRect().top]));
    if (state) clearStyles(state);
    drag = null;
    current.onDrop(ids);
    await tick();
    current.onEnd?.();
    for (const row of affected) {
      const delta = before.get(row)! - row.getBoundingClientRect().top;
      if (Math.abs(delta) < 0.5) continue;
      row.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], {
        duration: SETTLE_MS,
        easing: 'ease-out',
      });
    }
  }

  function finish(state: Drag): void {
    if (state.targetIndex === state.originIndex) {
      clearStyles(state);
      drag = null;
      current.onEnd?.();
      return;
    }
    const ids = state.rows.map((row) => row.dataset.sortableId ?? '');
    const [moved] = ids.splice(state.originIndex, 1);
    ids.splice(state.targetIndex, 0, moved ?? '');
    void applyOrder(ids, state.rows, state);
  }

  /** Сдвигает строки, расположенные между исходным и текущим слотом перетаскиваемой. */
  function displace(state: Drag): void {
    state.rows.forEach((row, index) => {
      if (row === state.row) return;
      const below = index > state.originIndex && index <= state.targetIndex;
      const above = index < state.originIndex && index >= state.targetIndex;
      const shift = below ? -state.height : above ? state.height : 0;
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  function update(state: Drag, clientY: number): void {
    lastClientY = clientY;
    const scrolled = window.scrollY - state.startScrollY;
    const offset = clientY - state.startY;
    state.row.style.transform = `translateY(${offset}px)`;
    // Центр строки там, где её видит пользователь: исходное место + сдвиг − прокрутка.
    const visualCenter = state.centers[state.originIndex]! - scrolled + offset;
    const target = dropIndex(visualCenter, state.centers, state.originIndex);
    if (target !== state.targetIndex) {
      state.targetIndex = target;
      displace(state);
      current.onMove?.();
    }
  }

  /** Прокручивает список, пока палец у края экрана. */
  function autoScroll(): void {
    frame = null;
    if (!drag) return;
    const direction =
      lastClientY < EDGE_PX ? -1 : lastClientY > window.innerHeight - EDGE_PX ? 1 : 0;
    if (direction === 0) return;
    window.scrollBy(0, direction * EDGE_STEP_PX);
    update(drag, lastClientY);
    frame = requestAnimationFrame(autoScroll);
  }

  function onPointerDown(event: PointerEvent): void {
    if (drag || pressed || current.enabled === false) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const handle = (event.target as Element | null)?.closest<HTMLElement>('[data-drag-handle]');
    const row = handle?.closest<HTMLElement>('[data-sortable-id]');
    if (!handle || !row) return;
    pressed = { pointerId: event.pointerId, row, x: event.clientX, y: event.clientY };
    // Захват указателя: события продолжают приходить, даже когда палец уходит с рукоятки.
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Не все клиенты поддерживают захват: обработчики ниже слушают всё окно.
    }
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!pressed) return;
    if (!drag) {
      const moved =
        Math.abs(event.clientY - pressed.y) >= THRESHOLD_PX ||
        Math.abs(event.clientX - pressed.x) >= THRESHOLD_PX;
      if (!moved) return;
      const all = rows();
      const rects = all.map((row) => row.getBoundingClientRect());
      const originIndex = all.indexOf(pressed.row);
      drag = {
        row: pressed.row,
        rows: all,
        centers: rects.map((rect) => rect.top + rect.height / 2),
        originIndex,
        targetIndex: originIndex,
        startY: pressed.y,
        height: rects[originIndex]?.height ?? 0,
        pointerId: pressed.pointerId,
        startScrollY: window.scrollY,
      };
      drag.row.classList.add('is-dragging');
      node.classList.add('is-sorting');
      current.onStart?.();
    }
    if (event.pointerId !== drag!.pointerId) return;
    update(drag!, event.clientY);
    if (
      frame === null &&
      (event.clientY < EDGE_PX || event.clientY > window.innerHeight - EDGE_PX)
    ) {
      frame = requestAnimationFrame(autoScroll);
    }
  }

  function onPointerUp(event: PointerEvent): void {
    stopListening();
    const state = drag;
    pressed = null;
    // Простое нажатие на рукоятку ничего не меняет.
    if (!state) return;
    if (event.pointerId !== state.pointerId) return;

    if (state.targetIndex === state.originIndex) {
      finish(state);
      return;
    }
    event.preventDefault();
    // Строка доезжает в слот, который она сейчас занимает.
    const scrolled = window.scrollY - state.startScrollY;
    const slotTop = state.centers[state.targetIndex]! - state.height / 2 - scrolled;
    const ownTop = state.centers[state.originIndex]! - state.height / 2 - scrolled;
    state.row.classList.remove('is-dragging');
    state.row.classList.add('is-settling');
    state.row.style.transform = `translateY(${slotTop - ownTop}px)`;
    settleTimer = setTimeout(() => finish(state), SETTLE_MS);
  }

  function onKeyDown(event: KeyboardEvent): void {
    const handle = (event.target as Element | null)?.closest<HTMLElement>('[data-drag-handle]');
    if (!handle || current.enabled === false || drag) return;
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;
    const row = handle.closest<HTMLElement>('[data-sortable-id]');
    const all = rows();
    const index = all.indexOf(row!);
    const to = index + step;
    if (index < 0 || to < 0 || to >= all.length) return;
    event.preventDefault();
    const ids = all.map((element) => element.dataset.sortableId ?? '');
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    void applyOrder(ids, all, null);
  }

  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('keydown', onKeyDown);

  return {
    update(next: SortableOptions) {
      current = next;
    },
    destroy() {
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('keydown', onKeyDown);
      stopListening();
      if (settleTimer) clearTimeout(settleTimer);
      if (frame !== null) cancelAnimationFrame(frame);
      if (drag) clearStyles(drag);
      drag = null;
      pressed = null;
    },
  };
}
