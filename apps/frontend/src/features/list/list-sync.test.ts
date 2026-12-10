import { describe, expect, it } from 'bun:test';
import type { TodoItemDto, TodoListDetailDto, TodoStatus } from '@todolite/shared';

import { ApiError } from '../../services/api';
import { ListSync, type ListClient, type ListSyncEvent } from './list-sync';

function task(index: number, title: string, status: TodoStatus = 'default'): TodoItemDto {
  return {
    id: `item-${index}`,
    todoListId: 'list-1',
    title,
    status,
    position: index - 1,
    createdBy: 'u-1',
    updatedBy: 'u-1',
    createdAt: '2026-06-01T12:00:00.000Z',
    updatedAt: '2026-06-01T12:00:00.000Z',
    completedAt: null,
  };
}

function detail(titles: string[], version = 1): TodoListDetailDto {
  return {
    list: {
      id: 'list-1',
      projectId: 'p-1',
      title: 'Список',
      position: 0,
      version,
      createdAt: '2026-06-01T12:00:00.000Z',
      updatedAt: '2026-06-01T12:00:00.000Z',
    },
    items: titles.map((title, index) => task(index + 1, title)),
    project: { id: 'p-1', title: 'Проект', color: '#3390ec', icon: null },
    team: { id: 't-1', name: 'Команда' },
    role: 'member',
    isShared: false,
  };
}

/**
 * A tiny in-memory "server" that enforces the list version exactly like the backend does:
 * a request made from a stale version gets 409 with the current state.
 */
function createHarness(initial: TodoListDetailDto) {
  const state = structuredClone(initial);
  const calls: string[] = [];
  const events: ListSyncEvent[] = [];
  /** Runs at the start of every request: simulates whatever happens while it is in flight. */
  const hooks: { beforeRespond?: () => void | Promise<void> } = {};

  const snapshot = () => structuredClone(state);
  const bump = () => {
    state.list.version += 1;
    return state.list.version;
  };
  const check = (version: number) => {
    if (version !== state.list.version) {
      throw new ApiError(409, 'VERSION_CONFLICT', 'Конфликт версий', undefined, snapshot());
    }
  };
  const find = (id: string) => {
    const item = state.items.find((candidate) => candidate.id === id);
    if (!item) throw new ApiError(404, 'NOT_FOUND', 'Не найдено');
    return item;
  };
  const itemResult = (item: TodoItemDto) => ({ item: structuredClone(item), version: bump() });

  const client: ListClient = {
    async addItem(_listId, { title, version }) {
      calls.push(`addItem:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      state.items.push(task(state.items.length + 1, title));
      return itemResult(state.items.at(-1)!);
    },
    async renameItem(id, { title, version }) {
      calls.push(`renameItem:${id}:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      find(id).title = title;
      return itemResult(find(id));
    },
    async setItemStatus(id, { status, version }) {
      calls.push(`setItemStatus:${id}:${status}:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      find(id).status = status;
      return itemResult(find(id));
    },
    async deleteItem(id, version) {
      calls.push(`deleteItem:${id}:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      find(id);
      state.items = state.items.filter((item) => item.id !== id);
      return { version: bump() };
    },
    async reorder(_listId, { itemIds, version }) {
      calls.push(`reorder:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      const complete =
        itemIds.length === state.items.length && new Set(itemIds).size === itemIds.length;
      if (!complete) throw new ApiError(422, 'INVALID_ORDER', 'Некорректный порядок');
      state.items = itemIds.map((id) => find(id));
      return { version: bump() };
    },
    async renameList(_listId, { title, version }) {
      calls.push(`renameList:${version}`);
      await hooks.beforeRespond?.();
      check(version);
      state.list.title = title;
      bump();
      return snapshot();
    },
  };

  const sync = new ListSync('list-1', client, {
    onChange: () => {},
    onEvent: (event) => events.push(event),
  });
  sync.accept(structuredClone(initial));

  return {
    sync,
    calls,
    events,
    hooks,
    bump,
    server: () => state,
    titles: () => sync.detail!.items.map((item) => item.title),
  };
}

/** Lets every started request finish. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ListSync', () => {
  it('shows a new task immediately and swaps its temporary id for the server one', async () => {
    const h = createHarness(detail(['Первая']));

    h.sync.addItem('Вторая');
    expect(h.titles()).toEqual(['Первая', 'Вторая']);
    expect(h.sync.saving).toBe(true);

    await h.sync.whenIdle();
    expect(h.sync.detail!.items.map((item) => item.id)).toEqual(['item-1', 'item-2']);
    expect(h.sync.detail!.list.version).toBe(2);
    expect(h.sync.saving).toBe(false);
    expect(h.events).toEqual([{ type: 'saved' }]);
    expect(h.server().items.map((item) => item.title)).toEqual(['Первая', 'Вторая']);
  });

  it('sends quick changes one by one, each with the version the previous one returned', async () => {
    const h = createHarness(detail([]));
    let release!: () => void;
    let first = true;
    h.hooks.beforeRespond = async () => {
      if (!first) return;
      first = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    };

    h.sync.addItem('Первая');
    h.sync.addItem('Вторая');
    // A change to a task that does not exist on the server yet.
    h.sync.setStatus('new-2', 'in_progress');

    expect(h.titles()).toEqual(['Первая', 'Вторая']);
    expect(h.sync.detail!.items.map((item) => item.status)).toEqual(['default', 'in_progress']);
    expect(h.calls).toEqual(['addItem:1']);

    release();
    await h.sync.whenIdle();
    // The status change waited for its task and targeted the real id.
    expect(h.calls).toEqual(['addItem:1', 'addItem:2', 'setItemStatus:item-2:in_progress:3']);
    expect(h.sync.detail!.items.map((item) => item.status)).toEqual(['default', 'in_progress']);
    expect(h.server().items.map((item) => item.status)).toEqual(['default', 'in_progress']);
  });

  it('puts unsaved changes on top of the server state when someone else edited the list', async () => {
    const h = createHarness(detail(['Первая']));
    let remoteDone = false;
    h.hooks.beforeRespond = () => {
      if (remoteDone) return;
      remoteDone = true;
      // Another member added a task while ours was in flight.
      h.server().items.push(task(2, 'Чужая'));
      h.bump();
    };

    h.sync.addItem('Моя');
    await h.sync.whenIdle();

    expect(h.titles()).toEqual(['Первая', 'Чужая', 'Моя']);
    expect(h.server().items.map((item) => item.title)).toEqual(['Первая', 'Чужая', 'Моя']);
    expect(h.calls).toEqual(['addItem:1', 'addItem:2']);
    expect(h.events).toEqual([{ type: 'saved' }]);
  });

  it('rolls back and reports a failure when the same change conflicts twice', async () => {
    const h = createHarness(detail(['Первая']));
    h.hooks.beforeRespond = () => {
      h.server().items[0]!.title = 'Изменено другим участником';
      h.bump();
    };

    h.sync.addItem('Моя');
    await h.sync.whenIdle();

    expect(h.titles()).toEqual(['Изменено другим участником']);
    expect(h.server().items.map((item) => item.title)).toEqual(['Изменено другим участником']);
    expect(h.events).toEqual([{ type: 'failed', message: 'Конфликт версий' }]);
  });

  it('rolls back every pending change when a request fails', async () => {
    const h = createHarness(detail(['Первая']));
    h.hooks.beforeRespond = () => {
      throw new ApiError(0, 'NETWORK', 'Нет связи с сервером');
    };

    h.sync.addItem('Моя');
    h.sync.setStatus('item-1', 'done');
    expect(h.titles()).toEqual(['Первая', 'Моя']);
    expect(h.sync.detail!.items[0]!.status).toBe('done');

    await h.sync.whenIdle();

    // The first request failed, so the second was never sent; the list is what the server has.
    expect(h.calls).toEqual(['addItem:1']);
    expect(h.titles()).toEqual(['Первая']);
    expect(h.sync.detail!.items[0]!.status).toBe('default');
    expect(h.sync.pending).toBe(0);
    expect(h.events).toEqual([{ type: 'failed', message: 'Нет связи с сервером' }]);
  });

  it('ignores polled state while changes are in flight and accepts it when idle', async () => {
    const h = createHarness(detail(['Первая']));
    let release!: () => void;
    let first = true;
    h.hooks.beforeRespond = async () => {
      if (!first) return;
      first = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    };

    h.sync.addItem('Моя');
    // Polling answered in the middle of our request: applying it would drop the new task.
    expect(h.sync.accept(detail(['Чужая'], 5))).toBe(false);
    expect(h.titles()).toEqual(['Первая', 'Моя']);

    release();
    await h.sync.whenIdle();
    expect(h.sync.accept(detail(['Первая', 'Моя', 'Ещё'], 3))).toBe(true);
    expect(h.titles()).toEqual(['Первая', 'Моя', 'Ещё']);
    expect(h.sync.detail!.list.version).toBe(3);
  });

  it('defers polled state while the list is held', () => {
    const h = createHarness(detail(['Первая']));

    h.sync.hold();
    expect(h.sync.accept(detail(['Чужая'], 2))).toBe(false);
    expect(h.titles()).toEqual(['Первая']);

    h.sync.release();
    expect(h.sync.accept(detail(['Чужая'], 2))).toBe(true);
    expect(h.titles()).toEqual(['Чужая']);
  });

  it('reorders optimistically and sends the complete order of server ids', async () => {
    const h = createHarness(detail(['A', 'B', 'C']));

    h.sync.reorder(['item-3', 'item-1', 'item-2']);
    expect(h.titles()).toEqual(['C', 'A', 'B']);
    await h.sync.whenIdle();

    expect(h.calls).toEqual(['reorder:1']);
    expect(h.server().items.map((item) => item.id)).toEqual(['item-3', 'item-1', 'item-2']);
    expect(h.sync.detail!.items.map((item) => item.position)).toEqual([0, 1, 2]);
  });

  it('keeps a task added by someone else during the drag at the end', async () => {
    const h = createHarness(detail(['A', 'B']));
    let remoteDone = false;
    h.hooks.beforeRespond = () => {
      if (remoteDone) return;
      remoteDone = true;
      h.server().items.push(task(3, 'D'));
      h.bump();
    };

    h.sync.reorder(['item-2', 'item-1']);
    await h.sync.whenIdle();

    expect(h.calls).toEqual(['reorder:1', 'reorder:2']);
    expect(h.server().items.map((item) => item.title)).toEqual(['B', 'A', 'D']);
    expect(h.titles()).toEqual(['B', 'A', 'D']);
  });

  it('drops a change to a task that someone else deleted instead of failing', async () => {
    const h = createHarness(detail(['A', 'B']));
    let remoteDone = false;
    h.hooks.beforeRespond = () => {
      if (remoteDone) return;
      remoteDone = true;
      h.server().items = h.server().items.filter((item) => item.id !== 'item-1');
      h.bump();
    };

    h.sync.setStatus('item-1', 'done');
    await h.sync.whenIdle();

    expect(h.calls).toEqual(['setItemStatus:item-1:done:1']);
    expect(h.titles()).toEqual(['B']);
    expect(h.events).toEqual([]);
  });

  it('deletes a task and renames the list', async () => {
    const h = createHarness(detail(['A', 'B']));

    h.sync.deleteItem('item-1');
    h.sync.renameList('Новое название');
    expect(h.titles()).toEqual(['B']);
    expect(h.sync.detail!.list.title).toBe('Новое название');

    await h.sync.whenIdle();
    expect(h.server().items.map((item) => item.title)).toEqual(['B']);
    expect(h.server().list.title).toBe('Новое название');
    expect(h.sync.detail!.list.version).toBe(3);
  });

  it('reports a deleted list', async () => {
    const h = createHarness(detail(['A']));
    h.hooks.beforeRespond = () => {
      throw new ApiError(410, 'LIST_DELETED', 'Список удалён');
    };

    h.sync.addItem('B');
    await h.sync.whenIdle();

    expect(h.events).toEqual([{ type: 'gone', forbidden: false }]);
    expect(h.titles()).toEqual(['A']);
  });

  it('ignores changes made before the list is loaded', async () => {
    const empty = new ListSync(
      'list-1',
      {
        addItem: async () => {
          throw new Error('must not be called');
        },
      } as unknown as ListClient,
      { onChange: () => {}, onEvent: () => {} },
    );

    empty.addItem('B');
    await settle();
    expect(empty.detail).toBeNull();
  });
});
