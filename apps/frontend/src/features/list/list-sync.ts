/**
 * Состояние открытого todo-листа: оптимистичные изменения поверх подтверждённого сервером
 * состояния (спецификация, §18).
 *
 * Инвариант: то, что видит пользователь = подтверждённое состояние + превью всех ещё не
 * отправленных изменений. Отсюда следуют откат (очистить очередь и перерисовать) и повтор при
 * конфликте (заменить подтверждённое состояние пришедшим и перерисовать).
 *
 * Запросы отправляются строго по очереди: каждый узнаёт версию списка из ответа предыдущего.
 * Класс не зависит от Svelte и браузера — его логику проверяют тесты.
 */
import type {
  ItemMutationResponse,
  TodoItemDto,
  TodoListDetailDto,
  TodoStatus,
  VersionResponse,
} from '@todolite/shared';

import { m } from '../../paraglide/messages.js';
import { ApiError } from '../../services/api';

export interface ListClient {
  addItem(listId: string, input: { title: string; version: number }): Promise<ItemMutationResponse>;
  renameItem(
    itemId: string,
    input: { title: string; version: number },
  ): Promise<ItemMutationResponse>;
  setItemStatus(
    itemId: string,
    input: { status: TodoStatus; version: number },
  ): Promise<ItemMutationResponse>;
  deleteItem(itemId: string, version: number): Promise<VersionResponse>;
  reorder(listId: string, input: { itemIds: string[]; version: number }): Promise<VersionResponse>;
  renameList(listId: string, input: { title: string; version: number }): Promise<TodoListDetailDto>;
}

export type ListSyncEvent =
  /** Все локальные изменения сохранены на сервере. */
  | { type: 'saved' }
  /** Изменение не сохранилось; список откачен к последнему подтверждённому состоянию. */
  | { type: 'failed'; message: string }
  /** Список удалён (`forbidden: false`) или доступ к нему потерян. */
  | { type: 'gone'; forbidden: boolean };

export interface ListSyncListeners {
  /** Состояние для отображения изменилось. */
  onChange(): void;
  onEvent(event: ListSyncEvent): void;
}

type MutationResult =
  | { kind: 'item'; item: TodoItemDto; version: number }
  | { kind: 'version'; version: number }
  | { kind: 'list'; detail: TodoListDetailDto };

interface Op {
  /** Локальный ключ затронутой задачи; у переименования списка его нет. */
  key?: string;
  /** Оптимистичное изменение копии подтверждённого состояния. */
  preview(draft: TodoListDetailDto): void;
  send(version: number): Promise<MutationResult>;
  /** Применяет подтверждённое сервером к самому подтверждённому состоянию. */
  commit(state: TodoListDetailDto, result: MutationResult): void;
}

export class ListSync {
  /** Что видит пользователь. */
  detail: TodoListDetailDto | null = null;
  saving = false;

  private confirmed: TodoListDetailDto | null = null;
  private queue: Op[] = [];
  private draining = false;
  private drainPromise: Promise<void> | null = null;
  private held = false;
  private sequence = 0;
  /** Ключ только что созданной задачи → id, присвоенный сервером. */
  private serverIds = new Map<string, string>();

  constructor(
    private readonly listId: string,
    private readonly client: ListClient,
    private readonly listeners: ListSyncListeners,
  ) {}

  /**
   * Состояние, полученное от сервера (загрузка или polling). Пока есть неотправленные
   * изменения или список «удержан» (идёт сортировка), ответ не применяется — иначе он
   * перезаписал бы локальные правки. Возвращает `true`, если состояние принято.
   */
  accept(detail: TodoListDetailDto): boolean {
    if (this.draining || this.queue.length > 0 || this.held) return false;
    this.confirmed = detail;
    this.render();
    return true;
  }

  /** Приостанавливает применение server-состояния (пользователь перетаскивает задачу). */
  hold(): void {
    this.held = true;
  }

  release(): void {
    this.held = false;
  }

  /** Завершение всех запросов, отправленных на данный момент. */
  whenIdle(): Promise<void> {
    return this.drainPromise ?? Promise.resolve();
  }

  get pending(): number {
    return this.queue.length;
  }

  reset(): void {
    this.confirmed = null;
    this.queue = [];
    this.serverIds.clear();
    this.held = false;
    this.detail = null;
    this.listeners.onChange();
  }

  addItem(title: string): void {
    const key = `new-${++this.sequence}`;
    const now = new Date().toISOString();
    const placeholder: TodoItemDto = {
      id: key,
      todoListId: this.listId,
      title,
      status: 'default',
      position: 0,
      createdBy: '',
      updatedBy: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    // Without a key the operation always runs: creating a task must never be skipped.
    this.enqueue({
      preview: (draft) => {
        const last = draft.items.at(-1);
        draft.items.push({ ...placeholder, position: (last?.position ?? -1) + 1 });
      },
      send: async (version) => {
        const result = await this.client.addItem(this.listId, { title, version });
        return { kind: 'item' as const, ...result };
      },
      commit: (state, result) => {
        if (result.kind !== 'item') return;
        state.items.push(result.item);
        this.serverIds.set(key, result.item.id);
      },
    });
  }

  setStatus(key: string, status: TodoStatus): void {
    const completedAt = status === 'done' ? new Date().toISOString() : null;
    this.enqueue({
      key,
      preview: (draft) => {
        const item = this.find(draft, key);
        if (!item) return;
        item.status = status;
        item.completedAt = completedAt;
      },
      send: (version) =>
        this.client
          .setItemStatus(this.serverId(key), { status, version })
          .then((result) => ({ kind: 'item' as const, ...result })),
      commit: (state, result) => this.replaceItem(state, key, result),
    });
  }

  renameItem(key: string, title: string): void {
    this.enqueue({
      key,
      preview: (draft) => {
        const item = this.find(draft, key);
        if (item) item.title = title;
      },
      send: (version) =>
        this.client
          .renameItem(this.serverId(key), { title, version })
          .then((result) => ({ kind: 'item' as const, ...result })),
      commit: (state, result) => this.replaceItem(state, key, result),
    });
  }

  deleteItem(key: string): void {
    const drop = (state: TodoListDetailDto) => {
      state.items = state.items.filter((item) => item.id !== this.serverId(key));
      this.renumber(state);
    };
    this.enqueue({
      key,
      preview: drop,
      send: (version) =>
        this.client
          .deleteItem(this.serverId(key), version)
          .then((result) => ({ kind: 'version' as const, version: result.version })),
      commit: (state) => drop(state),
    });
  }

  /**
   * Новый порядок: ключи задач в порядке следования. Задачи, которых нет в списке ключей
   * (например, добавленные другим участником в момент перетаскивания), остаются в конце.
   */
  reorder(orderedKeys: readonly string[]): void {
    const apply = (state: TodoListDetailDto) => {
      state.items = this.orderFor(state, orderedKeys);
      this.renumber(state);
    };
    this.enqueue({
      preview: apply,
      send: (version) => {
        const confirmed = this.confirmed!;
        return this.client
          .reorder(this.listId, {
            itemIds: this.orderFor(confirmed, orderedKeys).map((item) => item.id),
            version,
          })
          .then((result) => ({ kind: 'version' as const, version: result.version }));
      },
      commit: (state) => apply(state),
    });
  }

  renameList(title: string): void {
    this.enqueue({
      preview: (draft) => {
        draft.list.title = title;
      },
      send: (version) =>
        this.client
          .renameList(this.listId, { title, version })
          .then((detail) => ({ kind: 'list' as const, detail })),
      commit: () => {},
    });
  }

  // ── Очередь ──────────────────────────────────────────────────────────────────────────

  private enqueue(op: Op): void {
    if (!this.confirmed) return;
    this.queue.push(op);
    this.render();
    if (!this.draining) {
      this.drainPromise = this.drain().finally(() => {
        this.drainPromise = null;
      });
    }
  }

  /** Отправляет изменения по одному, пока очередь не опустеет. */
  private async drain(): Promise<void> {
    if (this.draining || !this.confirmed) return;
    this.draining = true;
    this.saving = true;
    this.listeners.onChange();
    let saved = false;

    try {
      while (this.queue.length > 0 && this.confirmed) {
        const op = this.queue[0]!;
        let rebased = false;

        for (;;) {
          // Задачу уже удалили на сервере — возможно, пока летел наш запрос: сохранять нечего,
          // изменение просто пропускается.
          if (op.key && !this.exists(op.key)) break;

          try {
            const result = await op.send(this.confirmed!.list.version);
            if (result.kind === 'list') this.confirmed = result.detail;
            else {
              op.commit(this.confirmed!, result);
              this.confirmed!.list.version = result.version;
            }
            saved = true;
          } catch (error) {
            if (!rebased && this.isConflict(error)) {
              // Список изменился без нас. Берём состояние сервера и кладём свои несохранённые
              // изменения поверх него, затем повторяем — уже с новой версией.
              rebased = true;
              this.confirmed = error.current;
              this.render();
              continue;
            }
            this.abort(error);
            return;
          }
          break;
        }

        this.queue.shift();
        this.render();
      }

      this.serverIds.clear();
      if (saved) this.listeners.onEvent({ type: 'saved' });
    } finally {
      this.draining = false;
      this.saving = false;
      this.listeners.onChange();
    }
  }

  private abort(error: unknown): void {
    this.queue = [];
    this.serverIds.clear();
    this.render();
    if (error instanceof ApiError && listIsGone(error)) {
      this.listeners.onEvent({
        type: 'gone',
        forbidden: error.status === 403 || error.code === 'NOT_TEAM_MEMBER',
      });
    } else {
      this.listeners.onEvent({
        type: 'failed',
        message: error instanceof ApiError ? error.message : m.errors_unknown(),
      });
    }
  }

  private isConflict(error: unknown): error is ApiError & { current: TodoListDetailDto } {
    return error instanceof ApiError && error.code === 'VERSION_CONFLICT' && !!error.current;
  }

  /** Откат к подтверждённому состоянию: черновик снова равен ему. */
  private render(): void {
    if (!this.confirmed) {
      this.detail = null;
      this.listeners.onChange();
      return;
    }
    const draft = structuredClone(this.confirmed);
    for (const op of this.queue) op.preview(draft);
    this.detail = draft;
    this.listeners.onChange();
  }

  /** Ключ задачи → её id на сервере. Для существующих задач ключ и есть id. */
  private serverId(key: string): string {
    return this.serverIds.get(key) ?? key;
  }

  /** id задачи на сервере → её ключ (у созданных локально ключ временный). */
  private keyOf(id: string): string {
    for (const [key, serverId] of this.serverIds) if (serverId === id) return key;
    return id;
  }

  private find(state: TodoListDetailDto, key: string): TodoItemDto | undefined {
    return state.items.find((item) => item.id === this.serverId(key));
  }

  /** Есть ли задача, которую меняет операция, в подтверждённом состоянии сервера. */
  private exists(key: string): boolean {
    const id = this.serverId(key);
    // A task created locally exists only after its own add request was confirmed.
    if (key.startsWith('new-') && !this.serverIds.has(key)) return false;
    return this.confirmed!.items.some((item) => item.id === id);
  }

  private orderFor(state: TodoListDetailDto, keys: readonly string[]): TodoItemDto[] {
    const rank = new Map(keys.map((key, index) => [key, index]));
    const position = (item: TodoItemDto) =>
      rank.get(this.keyOf(item.id)) ?? Number.MAX_SAFE_INTEGER;
    // Array.prototype.sort is stable: tasks missing from `keys` keep their relative order.
    return [...state.items].sort((a, b) => position(a) - position(b));
  }

  private replaceItem(state: TodoListDetailDto, key: string, result: MutationResult): void {
    if (result.kind !== 'item') return;
    const index = state.items.findIndex((item) => item.id === result.item.id);
    if (index >= 0) state.items[index] = result.item;
    else state.items.push(result.item);
  }

  private renumber(state: TodoListDetailDto): void {
    state.items.forEach((item, index) => {
      item.position = index;
    });
  }
}

/** Ошибки, после которых список недоступен: удалён или доступ к команде потерян. */
function listIsGone(error: ApiError): boolean {
  return (
    error.status === 404 ||
    error.status === 410 ||
    error.code === 'NOT_TEAM_MEMBER' ||
    error.code === 'FORBIDDEN'
  );
}
