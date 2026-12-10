import { describe, expect, it } from 'bun:test';
import { isNull } from 'drizzle-orm';

import { MAX_TITLE_LENGTH, TODO_STATUS_ICONS } from '@todolite/shared';
import type {
  ApiErrorBody,
  ItemMutationResponse,
  ListsResponse,
  ProjectResponse,
  ProjectsResponse,
  TodoListDetailResponse,
  TodoItemDto,
} from '@todolite/shared';

import { syncJobs, todoItems, todoLists } from '../db/schema.js';
import {
  addItem,
  api,
  createList,
  createPopulatedList,
  createProject,
  createTeam,
  createTestContext,
  errorOf,
  login,
  tokenOf,
} from './helpers.js';

const detail = (app: Parameters<typeof api>[0], cookie: string, listId: string) =>
  api<TodoListDetailResponse>(app, 'GET', `/api/v1/lists/${listId}`, { cookie });

const statusesOf = (items: TodoItemDto[]) => items.map((item) => item.status);

describe('projects', () => {
  it('creates a project with defaults and lists the projects of the team in order', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);

    const created = await api<ProjectResponse>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/projects`,
      {
        cookie: owner.cookie,
        body: { name: 'Запуск приложения' },
      },
    );
    expect(created.status).toBe(201);
    expect(created.body.project).toMatchObject({
      teamId: team.id,
      name: 'Запуск приложения',
      description: null,
      color: '#3390ec',
      icon: null,
      position: 0,
    });

    const second = await api<ProjectResponse>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/projects`,
      {
        cookie: owner.cookie,
        body: { name: 'Дом', color: '#ef5b5b', icon: '🏠', description: 'Бытовые дела' },
      },
    );
    expect(second.body.project).toMatchObject({
      position: 1,
      color: '#ef5b5b',
      icon: '🏠',
      description: 'Бытовые дела',
    });

    const list = await api<ProjectsResponse>(test.app, 'GET', `/api/v1/teams/${team.id}/projects`, {
      cookie: owner.cookie,
    });
    expect(list.status).toBe(200);
    expect(list.body.projects.map((project) => project.name)).toEqual(['Запуск приложения', 'Дом']);
    expect(list.body.projects[0].stats).toEqual({
      listsCount: 0,
      progress: { total: 0, done: 0, percent: 0 },
    });

    const single = await api<ProjectResponse>(
      test.app,
      'GET',
      `/api/v1/projects/${created.body.project.id}`,
      {
        cookie: owner.cookie,
      },
    );
    expect(single.body.project).toEqual(created.body.project);
    expect(list.body.projects[0]).toMatchObject(created.body.project);
  });

  it('aggregates task statistics per project', async () => {
    const test = createTestContext();
    const {
      owner,
      team,
      project,
      list,
      version: initialVersion,
    } = await createPopulatedList(test.app, ['a', 'b']);
    const otherList = await createList(test.app, owner.cookie, project.id, 'Второй');

    let version = initialVersion;
    for (const status of ['in_progress', 'done'] as const) {
      const listDetail = await detail(test.app, owner.cookie, list.id);
      const item = listDetail.body.items[status === 'done' ? 1 : 0];
      const updated = await api<ItemMutationResponse>(
        test.app,
        'PATCH',
        `/api/v1/items/${item.id}/status`,
        {
          cookie: owner.cookie,
          body: { status, version },
        },
      );
      expect(updated.status).toBe(200);
      version = updated.body.version;
    }
    await addItem(test.app, owner.cookie, otherList.id, 'c', 1);
    await addItem(test.app, owner.cookie, otherList.id, 'd', 2);
    // The second list is at version 3: created, then two tasks added.
    const lastItem = (await detail(test.app, owner.cookie, otherList.id)).body.items[1];
    const marked = await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${lastItem.id}/status`,
      {
        cookie: owner.cookie,
        body: { status: 'done', version: 3 },
      },
    );
    expect(marked.status).toBe(200);

    const projectList = await api<ProjectsResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${team.id}/projects`,
      { cookie: owner.cookie },
    );
    expect(projectList.body.projects[0].stats).toEqual({
      listsCount: 2,
      progress: { total: 4, done: 2, percent: 50 },
    });
  });

  it('validates the palette and updates fields', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const project = await createProject(test.app, owner.cookie, team.id);

    for (const body of [{ color: '#fff' }, { icon: '🔥' }, { name: '' }, {}]) {
      const response = await api(test.app, 'PATCH', `/api/v1/projects/${project.id}`, {
        cookie: owner.cookie,
        body,
      });
      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('VALIDATION_ERROR');
    }

    const updated = await api<ProjectResponse>(
      test.app,
      'PATCH',
      `/api/v1/projects/${project.id}`,
      {
        cookie: owner.cookie,
        body: { name: 'Новое имя', description: 'Описание', color: '#3ebc62', icon: '🎓' },
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.body.project).toMatchObject({
      name: 'Новое имя',
      description: 'Описание',
      color: '#3ebc62',
      icon: '🎓',
    });

    // An omitted field is kept, an empty description clears it.
    const renamed = await api<ProjectResponse>(
      test.app,
      'PATCH',
      `/api/v1/projects/${project.id}`,
      {
        cookie: owner.cookie,
        body: { description: '   ' },
      },
    );
    expect(renamed.body.project).toMatchObject({
      name: 'Новое имя',
      description: null,
      icon: '🎓',
    });
  });

  it('lets a plain member create and delete projects', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const invitation = await api<{ invitation: { url: string } }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    const created = await createProject(test.app, member.cookie, team.id, 'Проект участника');
    expect(
      (await api(test.app, 'DELETE', `/api/v1/projects/${created.id}`, { cookie: member.cookie }))
        .status,
    ).toBe(204);
    expect(
      (await api(test.app, 'GET', `/api/v1/projects/${created.id}`, { cookie: member.cookie }))
        .status,
    ).toBe(404);
  });

  it('deleting a project hides it and marks its lists deleted without destroying data', async () => {
    const test = createTestContext();
    const { owner, list, items } = await createPopulatedList(test.app, ['a']);

    const deleted = await api(
      test.app,
      'DELETE',
      `/api/v1/projects/${(await detail(test.app, owner.cookie, list.id)).body.project.id}`,
      {
        cookie: owner.cookie,
      },
    );
    expect(deleted.status).toBe(204);

    const gone = await detail(test.app, owner.cookie, list.id);
    expect(gone.status).toBe(410);
    expect(errorOf(gone.body).code).toBe('LIST_DELETED');
    expect(
      (
        await api(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
          cookie: owner.cookie,
          body: { title: 'x', version: 1 },
        })
      ).status,
    ).toBe(410);

    // Soft delete: the list and its items are kept for updating previously published messages.
    const row = test.ctx.db.select().from(todoLists).where(isNull(todoLists.deletedAt)).all();
    expect(row.some((candidate) => candidate.id === list.id)).toBe(false);
    expect(
      test.ctx.db
        .select()
        .from(todoLists)
        .all()
        .some((candidate) => candidate.id === list.id),
    ).toBe(true);
    expect(
      test.ctx.db
        .select()
        .from(todoItems)
        .all()
        .some((candidate) => candidate.id === items[0].id),
    ).toBe(true);
  });
});

describe('todo lists', () => {
  it('creates lists with increasing positions and reports their progress', async () => {
    const test = createTestContext();
    const { owner, project, list } = await createPopulatedList(test.app, ['a', 'b']);
    const second = await createList(test.app, owner.cookie, project.id, 'Второй список');

    // The DTO returned at creation carries the initial version.
    expect(list).toMatchObject({ projectId: project.id, title: 'Список', position: 0, version: 1 });
    expect(second).toMatchObject({ position: 1, version: 1 });
    // Two tasks were added since: the version follows the number of changes.
    expect((await detail(test.app, owner.cookie, list.id)).body.list.version).toBe(3);

    await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${(await detail(test.app, owner.cookie, list.id)).body.items[0].id}/status`,
      {
        cookie: owner.cookie,
        body: { status: 'done', version: 3 },
      },
    );

    const lists = await api<ListsResponse>(
      test.app,
      'GET',
      `/api/v1/projects/${project.id}/lists`,
      { cookie: owner.cookie },
    );
    expect(lists.body.lists.map((item) => item.title)).toEqual(['Список', 'Второй список']);
    expect(lists.body.lists[0].progress).toEqual({ total: 2, done: 1, percent: 50 });
    expect(lists.body.lists[1].progress).toEqual({ total: 0, done: 0, percent: 0 });
  });

  it('returns the full state of a list for a team member', async () => {
    const test = createTestContext();
    const { owner, team, project, list } = await createPopulatedList(test.app, ['a']);

    const response = await detail(test.app, owner.cookie, list.id);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      list: { id: list.id, title: 'Список', version: 2 },
      project: { id: project.id, title: 'Проект', color: '#3390ec', icon: null },
      team: { id: team.id, name: 'Команда' },
      role: 'owner',
      isShared: false,
    });
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      title: 'a',
      status: 'default',
      position: 0,
      createdBy: owner.id,
      updatedBy: owner.id,
      completedAt: null,
    });
  });

  it('renames a list when the version matches', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);

    const renamed = await api<TodoListDetailResponse>(
      test.app,
      'PATCH',
      `/api/v1/lists/${list.id}`,
      {
        cookie: owner.cookie,
        body: { title: '  Новое   название ', version: 1 },
      },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.list).toMatchObject({ title: 'Новое название', version: 2 });

    const stale = await api<ApiErrorBody>(test.app, 'PATCH', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
      body: { title: 'Ещё раз', version: 1 },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect(stale.body.current!.list.title).toBe('Новое название');
  });
});

describe('items', () => {
  it('adds tasks to the bottom of the list with sane bookkeeping', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, ['Создать репозиторий']);
    const listId = list.id;

    const second = await addItem(
      test.app,
      owner.cookie,
      listId,
      '  Подготовить\t\n интерфейс  ',
      2,
    );
    expect(second.version).toBe(3);
    expect(second.item).toMatchObject({
      todoListId: listId,
      title: 'Подготовить интерфейс',
      status: 'default',
      position: 1,
      createdBy: owner.id,
      updatedBy: owner.id,
      completedAt: null,
    });

    const third = await addItem(test.app, owner.cookie, listId, 'Развернуть приложение', 3);
    expect(third.item.position).toBe(2);

    const state = await detail(test.app, owner.cookie, listId);
    expect(state.body.items.map((item) => item.title)).toEqual([
      'Создать репозиторий',
      'Подготовить интерфейс',
      'Развернуть приложение',
    ]);
    expect(state.body.list.version).toBe(4);
  });

  it('validates the title and the size of the list', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);

    for (const title of ['', '   \n\t ', 'x'.repeat(MAX_TITLE_LENGTH + 1)]) {
      const response = await api(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
        cookie: owner.cookie,
        body: { title, version: 1 },
      });
      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('VALIDATION_ERROR');
      expect(errorOf(response.body).details![0].path).toBe('title');
    }

    const maxLength = await api<ItemMutationResponse>(
      test.app,
      'POST',
      `/api/v1/lists/${list.id}/items`,
      {
        cookie: owner.cookie,
        body: { title: 'x'.repeat(MAX_TITLE_LENGTH), version: 1 },
      },
    );
    expect(maxLength.status).toBe(201);

    // Emoji count as UTF-16 code units, like in Telegram and JavaScript.
    const emoji = await api<ItemMutationResponse>(
      test.app,
      'POST',
      `/api/v1/lists/${list.id}/items`,
      {
        cookie: owner.cookie,
        body: { title: '🚀'.repeat(50), version: 2 },
      },
    );
    expect(emoji.status).toBe(201);

    const noVersion = await api(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
      cookie: owner.cookie,
      body: { title: 'x' },
    });
    expect(noVersion.status).toBe(422);
    expect(errorOf(noVersion.body).details![0].path).toBe('version');

    // Fill the list up to the limit: the next task is refused.
    let version = 3;
    for (let index = 0; index < 28; index += 1) {
      version = (await addItem(test.app, owner.cookie, list.id, `Задача ${index}`, version))
        .version;
    }
    expect((await detail(test.app, owner.cookie, list.id)).body.items).toHaveLength(30);

    const overflow = await api<ApiErrorBody>(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
      cookie: owner.cookie,
      body: { title: 'Лишняя', version },
    });
    expect(overflow.status).toBe(422);
    expect(overflow.body.error.code).toBe('LIMIT_REACHED');
    expect((await detail(test.app, owner.cookie, list.id)).body.list.version).toBe(version);
  });

  it('cycles the three statuses without moving the task', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['a', 'b', 'c']);
    const target = items[1];
    let current = version;

    const set = async (status: 'in_progress' | 'done' | 'default') => {
      const response = await api<ItemMutationResponse>(
        test.app,
        'PATCH',
        `/api/v1/items/${target.id}/status`,
        {
          cookie: owner.cookie,
          body: { status, version: current },
        },
      );
      expect(response.status).toBe(200);
      current = response.body.version;
      return response.body.item;
    };

    // default → in_progress
    const inProgress = await set('in_progress');
    expect(inProgress).toMatchObject({
      status: 'in_progress',
      position: 1,
      completedAt: null,
      updatedBy: owner.id,
    });

    // in_progress → done: completedAt is set
    const done = await set('done');
    expect(done.status).toBe('done');
    expect(done.completedAt).not.toBeNull();
    expect(done.position).toBe(1);

    // done → default: completedAt is reset
    const reset = await set('default');
    expect(reset).toMatchObject({ status: 'default', completedAt: null, position: 1 });

    // The status changes never reordered the list and bumped the version each time.
    const state = await detail(test.app, owner.cookie, list.id);
    expect(state.body.items.map((item) => item.id)).toEqual(items.map((item) => item.id));
    expect(state.body.items.map((item) => item.position)).toEqual([0, 1, 2]);
    expect(state.body.list.version).toBe(version + 3);

    const invalid = await api(test.app, 'PATCH', `/api/v1/items/${target.id}/status`, {
      cookie: owner.cookie,
      body: { status: 'cancelled', version: current },
    });
    expect(invalid.status).toBe(422);
  });

  it('edits and deletes tasks', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['a', 'b', 'c']);
    const [first, second] = items as [TodoItemDto, TodoItemDto, TodoItemDto];

    const edited = await api<ItemMutationResponse>(test.app, 'PATCH', `/api/v1/items/${first.id}`, {
      cookie: owner.cookie,
      body: { title: 'Изменённая задача', version },
    });
    expect(edited.status).toBe(200);
    expect(edited.body.item).toMatchObject({ title: 'Изменённая задача', status: 'default' });
    expect(edited.body.version).toBe(version + 1);

    const nothing = await api(test.app, 'PATCH', `/api/v1/items/${first.id}`, {
      cookie: owner.cookie,
      body: { version: edited.body.version },
    });
    expect(nothing.status).toBe(422);
    expect(errorOf(nothing.body).message).toBe('Нет изменений');

    const deleted = await api<{ version: number }>(
      test.app,
      'DELETE',
      `/api/v1/items/${second.id}`,
      {
        cookie: owner.cookie,
        query: `?version=${edited.body.version}`,
      },
    );
    expect(deleted.status).toBe(200);
    expect(deleted.body.version).toBe(edited.body.version + 1);

    const state = await detail(test.app, owner.cookie, list.id);
    expect(state.body.items.map((item) => item.title)).toEqual(['Изменённая задача', 'c']);

    const staleDelete = await api<ApiErrorBody>(test.app, 'DELETE', `/api/v1/items/${first.id}`, {
      cookie: owner.cookie,
      query: '?version=1',
    });
    expect(staleDelete.status).toBe(409);
    expect(errorOf(staleDelete.body).code).toBe('VERSION_CONFLICT');
    expect((await detail(test.app, owner.cookie, list.id)).body.items).toHaveLength(2);

    const noVersion = await api(test.app, 'DELETE', `/api/v1/items/${first.id}`, {
      cookie: owner.cookie,
    });
    expect(noVersion.status).toBe(422);
  });

  it('reorders tasks by an ordered id array and validates it', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, [
      'a',
      'b',
      'c',
      'd',
    ]);
    const ids = items.map((item) => item.id);
    const reorder = (itemIds: string[], listVersion: number, listId = list.id) =>
      api(test.app, 'PUT', `/api/v1/lists/${listId}/items/reorder`, {
        cookie: owner.cookie,
        body: { itemIds, version: listVersion },
      });

    const reversed = await reorder([...ids].reverse(), version);
    expect(reversed.status).toBe(200);
    expect(reversed.body).toEqual({ version: version + 1 });

    const state = await detail(test.app, owner.cookie, list.id);
    expect(state.body.items.map((item) => item.id)).toEqual([...ids].reverse());
    expect(state.body.items.map((item) => item.position)).toEqual([0, 1, 2, 3]);
    // Only the order changed: statuses and titles are intact.
    expect(statusesOf(state.body.items)).toEqual(['default', 'default', 'default', 'default']);

    // Submitting the order that is already stored is a no-op.
    const same = await reorder([...ids].reverse(), version + 1);
    expect(same.body).toEqual({ version: version + 1 });

    const tooMany = await reorder(['x', 'x'], version + 2);
    expect(tooMany.status).toBe(422);

    // Not a permutation of the current set: duplicates, a missing task, a foreign id.
    const invalidOrders = [
      [ids[0], ids[0], ids[2], ids[3]],
      ids.slice(0, 3),
      [...ids, '00000000-0000-4000-8000-000000000001'],
    ];
    for (const bad of invalidOrders) {
      const response = await reorder(bad as string[], version + 1);
      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('INVALID_ORDER');
    }

    const stale = await reorder(ids, version);
    expect(stale.status).toBe(409);
    expect(errorOf(stale.body).code).toBe('VERSION_CONFLICT');
    expect((stale.body as ApiErrorBody).current!.items.map((item: TodoItemDto) => item.id)).toEqual(
      [...ids].reverse(),
    );

    const noVersion = await api(test.app, 'PUT', `/api/v1/lists/${list.id}/items/reorder`, {
      cookie: owner.cookie,
      body: { itemIds: ids },
    });
    expect(noVersion.status).toBe(422);
  });

  it('rejects a change made from a stale version and returns the current state', async () => {
    const test = createTestContext();
    const { owner, team, items, version } = await createPopulatedList(test.app, ['a', 'b']);
    const invitation = await api<{ invitation: { url: string } }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      { cookie: owner.cookie },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    // Both users loaded the list at the same version; the member acts first.
    const byMember = await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${items[0].id}/status`,
      {
        cookie: member.cookie,
        body: { status: 'done', version },
      },
    );
    expect(byMember.status).toBe(200);

    // The owner still sends the old version with a different change.
    const byOwner = await api<ApiErrorBody>(test.app, 'PATCH', `/api/v1/items/${items[1].id}`, {
      cookie: owner.cookie,
      body: { title: 'Изменение владельца', version },
    });
    expect(byOwner.status).toBe(409);
    expect(errorOf(byOwner.body).code).toBe('VERSION_CONFLICT');
    expect(byOwner.body.current!.list.version).toBe(version + 1);
    expect(byOwner.body.current!.items.map((item) => item.status)).toEqual(['done', 'default']);
    expect(byOwner.body.current!.items.map((item) => item.title)).toEqual(['a', 'b']);

    // The rejected request changed nothing.
    expect(
      test.ctx.db
        .select()
        .from(todoItems)
        .all()
        .map((row) => row.title),
    ).toEqual(['a', 'b']);

    // With the fresh version the same change goes through.
    const retried = await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${items[1].id}`,
      {
        cookie: owner.cookie,
        body: { title: 'Изменение владельца', version: version + 1 },
      },
    );
    expect(retried.status).toBe(200);
    expect(retried.body.version).toBe(version + 2);
  });

  it('does not schedule Telegram work for lists that were never published', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);
    const wakes = test.wakeCount();

    await addItem(test.app, owner.cookie, list.id, 'b', version);
    await api(test.app, 'PATCH', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
      body: { title: 'Новое', version: version + 1 },
    });

    expect(test.ctx.db.select().from(syncJobs).all()).toEqual([]);
    expect(test.wakeCount()).toBe(wakes);
    expect(test.telegram?.edits).toEqual([]);
  });

  it('never exposes the entities of another team', async () => {
    const test = createTestContext();
    const { owner, project, list, items, version } = await createPopulatedList(test.app, [
      'a',
      'b',
    ]);
    const intruder = await login(test.app, 100_000_004);
    const intruderTeam = await createTeam(test.app, intruder.cookie, 'Команда злоумышленника');
    const intruderProject = await createProject(test.app, intruder.cookie, intruderTeam.id);
    const intruderList = await createList(test.app, intruder.cookie, intruderProject.id);
    await addItem(test.app, intruder.cookie, intruderList.id, 'своя', 1);

    const requests: Array<[string, string, unknown]> = [
      ['GET', `/api/v1/projects/${project.id}`, undefined],
      ['PATCH', `/api/v1/projects/${project.id}`, { name: 'Украдено' }],
      ['DELETE', `/api/v1/projects/${project.id}`, undefined],
      ['GET', `/api/v1/projects/${project.id}/lists`, undefined],
      ['POST', `/api/v1/projects/${project.id}/lists`, { title: 'Украдено' }],
      ['GET', `/api/v1/lists/${list.id}`, undefined],
      ['PATCH', `/api/v1/lists/${list.id}`, { title: 'Украдено', version: 2 }],
      ['DELETE', `/api/v1/lists/${list.id}?version=2`, undefined],
      ['POST', `/api/v1/lists/${list.id}/items`, { title: 'Украдено', version: 2 }],
      ['PATCH', `/api/v1/items/${items[0].id}`, { title: 'Украдено', version: 2 }],
      ['PATCH', `/api/v1/items/${items[0].id}/status`, { status: 'done', version: 2 }],
      ['DELETE', `/api/v1/items/${items[0].id}?version=2`, undefined],
    ];
    for (const [method, path, body] of requests) {
      const response = await api(test.app, method, path, { cookie: intruder.cookie, body });
      expect([403, 404]).toContain(response.status);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    }

    // Someone else's task id inside the intruder's own list is not a valid order.
    const mixed = await api<ApiErrorBody>(
      test.app,
      'PUT',
      `/api/v1/lists/${intruderList.id}/items/reorder`,
      {
        cookie: intruder.cookie,
        body: { itemIds: [items[0].id], version: 2 },
      },
    );
    expect(mixed.status).toBe(422);
    expect(errorOf(mixed.body).code).toBe('INVALID_ORDER');

    // Nothing of the other team is visible through listings.
    const projects = await api<ProjectsResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${intruderTeam.id}/projects`,
      { cookie: intruder.cookie },
    );
    expect(projects.body.projects.map((item) => item.id)).toEqual([intruderProject.id]);
    const lists = await api<ListsResponse>(
      test.app,
      'GET',
      `/api/v1/projects/${intruderProject.id}/lists`,
      { cookie: intruder.cookie },
    );
    expect(lists.body.lists.map((item) => item.id)).toEqual([intruderList.id]);

    // The data of the first team is untouched: same tasks, same version.
    const state = await detail(test.app, owner.cookie, list.id);
    expect(state.body.items.map((item) => item.title)).toEqual(['a', 'b']);
    expect(state.body.list.version).toBe(version);
  });

  it('tells an open client that the list was deleted by someone else', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);

    const deleted = await api(test.app, 'DELETE', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
      query: `?version=${version}`,
    });
    expect(deleted.status).toBe(204);

    const polled = await detail(test.app, owner.cookie, list.id);
    expect(polled.status).toBe(410);
    expect(errorOf(polled.body).code).toBe('LIST_DELETED');

    const projectLists = await api<ListsResponse>(
      test.app,
      'GET',
      `/api/v1/projects/${list.projectId}/lists`,
      { cookie: owner.cookie },
    );
    expect(projectLists.body.lists).toEqual([]);
  });

  it('requires authentication on every todo route', async () => {
    const test = createTestContext();
    const { owner, project, list, items } = await createPopulatedList(test.app, ['a']);
    const id = items[0].id;

    const requests: Array<[string, string, unknown]> = [
      [
        'GET',
        `/api/v1/teams/${(await detail(test.app, owner.cookie, list.id)).body.team.id}/projects`,
        undefined,
      ],
      ['GET', `/api/v1/projects/${project.id}`, undefined],
      ['GET', `/api/v1/projects/${project.id}/lists`, undefined],
      ['GET', `/api/v1/lists/${list.id}`, undefined],
      ['POST', `/api/v1/lists/${list.id}/items`, { title: 'x', version: 1 }],
      ['PATCH', `/api/v1/items/${id}`, { title: 'x', version: 1 }],
      ['DELETE', `/api/v1/items/${id}?version=1`, undefined],
      ['PUT', `/api/v1/lists/${list.id}/items/reorder`, { itemIds: [id], version: 1 }],
      ['GET', `/api/v1/lists/${list.id}/shares`, undefined],
      ['DELETE', `/api/v1/shares/${id}`, undefined],
    ];
    for (const [method, path, body] of requests) {
      expect((await api(test.app, method, path, { body })).status).toBe(401);
    }
  });

  it('publishes icons for all three statuses', () => {
    expect(TODO_STATUS_ICONS).toEqual({ default: '⬜', in_progress: '🕒', done: '✅' });
  });

  it('keeps list versions consistent with the number of changes', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    const created = await addItem(test.app, owner.cookie, list.id, 'a', version);

    expect(list.version).toBe(1);
    expect(created.version).toBe(2);
    expect((await detail(test.app, owner.cookie, list.id)).body.list.version).toBe(2);

    const todoListRow = test.ctx.db
      .select()
      .from(todoLists)
      .all()
      .find((row) => row.id === list.id);
    expect(todoListRow?.version).toBe(2);
  });
});
