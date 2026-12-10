import type { TodoItemDto, TodoListDetailDto } from '@todolite/shared';
import { LIST_POLL_INTERVAL_MS } from '@todolite/shared/constants';
import { nextTodoStatus } from '@todolite/shared/enums';

import { ListSync, type ListClient, type ListSyncEvent } from '../features/list/list-sync';
import { m } from '../paraglide/messages.js';
import { ApiError, api } from '../services/api';
import { Poller } from '../services/polling';
import { telegram } from '../services/telegram';
import { toasts } from './toast.svelte';

export type ListStatus = 'loading' | 'ready' | 'failed' | 'gone';

/**
 * Открытый todo-лист: состояние для отображения, оптимистичные изменения и polling.
 * Логика изменений — в ListSync (чистый TypeScript, покрыт тестами); здесь только связь
 * с API, Telegram и Svelte-состоянием.
 */
class TodoListStore {
  detail = $state<TodoListDetailDto | null>(null);
  status = $state<ListStatus>('loading');
  saving = $state(false);
  /** Почему список недоступен — для сообщения пользователю (когда status === 'gone'). */
  goneMessage = $state('');

  private sync: ListSync | null = null;
  private poller: Poller | null = null;
  private listId = '';

  async open(listId: string): Promise<void> {
    this.close();
    this.listId = listId;
    this.status = 'loading';

    const client: ListClient = {
      addItem: (id, input) => api.lists.addItem(id, input),
      renameItem: (id, { title, version }) => api.items.update(id, { title, version }),
      setItemStatus: (id, input) => api.items.setStatus(id, input),
      deleteItem: (id, version) => api.items.remove(id, version),
      reorder: (id, input) => api.lists.reorder(id, input),
      renameList: (id, input) => api.lists.rename(id, input),
    };
    this.sync = new ListSync(listId, client, {
      onChange: () => this.mirror(),
      onEvent: (event) => this.onEvent(event),
    });

    this.poller = new Poller({ intervalMs: LIST_POLL_INTERVAL_MS, fetch: () => this.refresh() });
    this.poller.start();
  }

  /** Останавливает polling и забывает список (страница закрыта). */
  close(): void {
    this.poller?.stop();
    this.poller = null;
    this.sync?.reset();
    this.sync = null;
  }

  /** Загружает состояние списка; polling и повторные попытки используют её же. */
  async refresh(): Promise<void> {
    const sync = this.sync;
    if (!sync) return;
    try {
      const detail = await api.lists.detail(this.listId);
      // За время запроса список могли закрыть или заменить другим.
      if (this.sync !== sync) return;
      sync.accept(detail);
      this.mirror();
      this.status = 'ready';
    } catch (error) {
      if (this.sync !== sync) return;
      if (error instanceof ApiError && listIsUnavailable(error)) {
        this.status = 'gone';
        this.goneMessage =
          error.status === 403
            ? m.errors_access_lost()
            : error.status === 410
              ? error.message
              : m.errors_list_deleted();
        return;
      }
      // Уже показанное состояние остаётся: следующий poll повторит попытку сам.
      if (this.status === 'loading') this.status = 'failed';
    }
  }

  // ── Изменения (оптимистичные) ─────────────────────────────────────────────────────────

  addItem(title: string): void {
    this.sync?.addItem(title);
  }

  setStatus(item: TodoItemDto): void {
    this.sync?.setStatus(item.id, nextTodoStatus(item.status));
    telegram.haptic.impact();
  }

  renameItem(item: TodoItemDto, title: string): void {
    this.sync?.renameItem(item.id, title);
  }

  deleteItem(item: TodoItemDto): void {
    this.sync?.deleteItem(item.id);
  }

  reorder(orderedIds: string[]): void {
    this.sync?.reorder(orderedIds);
  }

  renameList(title: string): void {
    this.sync?.renameList(title);
  }

  /** Пока идёт перетаскивание, answers polling'а не применяются. */
  hold(): void {
    this.sync?.hold();
  }

  release(): void {
    this.sync?.release();
  }

  async removeList(): Promise<void> {
    if (!this.sync) return;
    await api.lists.remove(this.listId, this.sync.detail!.list.version);
    this.close();
  }

  // ── Внутреннее ────────────────────────────────────────────────────────────────────────

  private mirror(): void {
    this.detail = this.sync?.detail ?? null;
    this.saving = this.sync?.saving ?? false;
  }

  private onEvent(event: ListSyncEvent): void {
    if (event.type === 'saved') return;
    if (event.type === 'gone') {
      // Сообщение и уход со страницы — забота страницы, которая следит за `status`.
      this.poller?.stop();
      this.status = 'gone';
      this.goneMessage = event.forbidden ? m.errors_access_lost() : m.errors_list_deleted();
      return;
    }
    telegram.haptic.error();
    toasts.error(event.message);
    void this.refresh();
  }
}

function listIsUnavailable(error: ApiError): boolean {
  return error.status === 403 || error.status === 404 || error.status === 410;
}

export const todoList = new TodoListStore();
