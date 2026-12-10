import { describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { InlineQueryResultArticle } from 'grammy/types';

import type {
  ApiErrorBody,
  ItemMutationResponse,
  PrepareShareResponse,
  SharesResponse,
  SharedListResponse,
  TodoListDetailResponse,
} from '@todolite/shared';

import {
  syncJobs,
  teamMembers,
  telegramPublications,
  telegramShareAttempts,
  todoListShares,
  todoLists,
} from '../db/schema.js';
import {
  TelegramPublicationService,
  type RegistrationOutcome,
} from '../services/telegram-publication-service.js';
import { SyncWorker } from '../workers/sync-worker.js';
import {
  api,
  createList,
  createPopulatedList,
  createProject,
  createTestContext,
  errorOf,
  login,
  tokenOf,
  type TestContext,
  type TestUser,
} from './helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function shareList(
  test: TestContext,
  cookie: string,
  listId: string,
): Promise<PrepareShareResponse> {
  const response = await api<PrepareShareResponse>(
    test.app,
    'POST',
    `/api/v1/lists/${listId}/share`,
    { cookie },
  );
  if (response.status !== 200)
    throw new Error(`share failed: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

const registerInline = (
  test: TestContext,
  resultId: string,
  inlineMessageId: string,
  from: TestUser,
) =>
  new TelegramPublicationService(test.ctx).registerChosenResult({
    resultId,
    fromTelegramId: from.telegramId,
    inlineMessageId,
  });

/** Makes every due job run once and returns the number of processed jobs. */
const runWorker = (test: TestContext) => new SyncWorker(test.ctx).runOnce();
const passDebounce = (test: TestContext) => test.clock.advance(test.ctx.config.syncDebounceMs);
const publicationsOf = (test: TestContext, listId: string) =>
  test.ctx.db
    .select()
    .from(telegramPublications)
    .where(eq(telegramPublications.todoListId, listId))
    .all();
const editsTo = (test: TestContext, inlineMessageId: string) =>
  test.telegram!.edits.filter((edit) => edit.target.inlineMessageId === inlineMessageId);

/** A second user joined to the owner's team as a plain member. */
async function joinAsMember(test: TestContext, owner: TestUser, teamId: string): Promise<TestUser> {
  const invitation = await api<{ invitation: { url: string } }>(
    test.app,
    'POST',
    `/api/v1/teams/${teamId}/invitations`,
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
  return member;
}

async function teamIdOf(test: TestContext, cookie: string, listId: string): Promise<string> {
  const state = await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${listId}`, {
    cookie,
  });
  return state.body.team.id;
}

describe('preparing a publication', () => {
  it('stores a prepared message and returns everything both publishing flows need', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, [
      'Создать репозиторий',
      'Разработать API',
    ]);

    const response = await api<PrepareShareResponse>(
      test.app,
      'POST',
      `/api/v1/lists/${list.id}/share`,
      { cookie: owner.cookie },
    );

    expect(response.status).toBe(200);
    const body = response.body;
    const token = tokenOf(body.share.url);
    expect(body.share.url).toBe(`https://t.me/todolite_test_bot/todolite?startapp=list_${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.share).toMatchObject({ todoListId: list.id, publicationsCount: 0 });
    expect(body.resultId).toMatch(UUID);
    expect(body.preparedMessageId).toBe('prepared_1');
    expect(body.preparedMessageExpiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(body.fallbackQuery).toMatch(/^share_[0-9a-f-]{36}$/);
    // The access token is independent of the internal list id.
    expect(token).not.toBe(list.id);

    // Telegram received an article for exactly this user.
    expect(test.telegram!.prepared).toHaveLength(1);
    const { userId, result } = test.telegram!.prepared[0];
    expect(userId).toBe(owner.telegramId);
    expect(result.id).toBe(body.resultId);
    expect(result.type).toBe('article');

    const article = result as InlineQueryResultArticle;
    expect(article.title).toBe('📋 Список');
    const content = article.input_message_content as { message_text: string };
    expect(content.message_text).toBe(
      [
        '📋 Список',
        'Проект: Проект',
        '',
        '⬜ Создать репозиторий',
        '⬜ Разработать API',
        '',
        'Выполнено: 0 из 2 (0%)',
      ].join('\n'),
    );
    // The inline keyboard is what makes Telegram report inline_message_id at all.
    expect(article.reply_markup?.inline_keyboard).toEqual([
      [{ text: 'Посмотреть', url: body.share.url }],
      [{ text: '🔄 Подключить обновления', callback_data: `reg:${body.resultId}` }],
    ]);

    const attempt = test.ctx.db.select().from(telegramShareAttempts).all()[0];
    expect(attempt).toMatchObject({
      resultId: body.resultId,
      preparedMessageId: 'prepared_1',
      status: 'prepared',
      createdBy: owner.id,
    });

    const state = await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
    });
    expect(state.body.isShared).toBe(true);
  });

  it('keeps a single active public link per list', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);

    const first = await shareList(test, owner.cookie, list.id);
    const second = await shareList(test, owner.cookie, list.id);

    expect(second.share.id).toBe(first.share.id);
    expect(second.share.url).toBe(first.share.url);
    // Every attempt has its own result id, so each message can be registered separately.
    expect(second.resultId).not.toBe(first.resultId);
    expect(test.ctx.db.select().from(todoListShares).all()).toHaveLength(1);
    expect(test.ctx.db.select().from(telegramShareAttempts).all()).toHaveLength(2);

    const links = await api<SharesResponse>(test.app, 'GET', `/api/v1/lists/${list.id}/shares`, {
      cookie: owner.cookie,
    });
    expect(links.body.shares).toEqual([first.share]);
  });

  it('is available to every team member and to nobody else', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const member = await joinAsMember(test, owner, await teamIdOf(test, owner.cookie, list.id));
    const stranger = await login(test.app, 100_000_004);

    expect((await shareList(test, member.cookie, list.id)).share.todoListId).toBe(list.id);
    const denied = await api(test.app, 'POST', `/api/v1/lists/${list.id}/share`, {
      cookie: stranger.cookie,
    });
    expect(denied.status).toBe(404);
    expect(errorOf(denied.body).code).toBe('NOT_FOUND');
    expect(
      (await api(test.app, 'GET', `/api/v1/lists/${list.id}/shares`, { cookie: stranger.cookie }))
        .status,
    ).toBe(404);
  });

  it('falls back to the inline flow when the prepared message cannot be saved', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    test.telegram!.savePreparedError = {
      error_code: 400,
      description: 'Bad Request: user not found',
    };

    const response = await api<PrepareShareResponse>(
      test.app,
      'POST',
      `/api/v1/lists/${list.id}/share`,
      { cookie: owner.cookie },
    );

    expect(response.status).toBe(200);
    expect(response.body.preparedMessageId).toBeNull();
    expect(response.body.preparedMessageExpiresAt).toBeNull();
    expect(response.body.fallbackQuery).toMatch(/^share_[0-9a-f-]{36}$/);
  });

  it('fails with a clear error when the bot is not configured', async () => {
    const test = createTestContext({
      telegram: null,
      env: {
        TELEGRAM_BOT_TOKEN: undefined,
        TELEGRAM_BOT_USERNAME: undefined,
        TELEGRAM_APP_SHORT_NAME: undefined,
      },
    });
    const { owner, list } = await createPopulatedList(test.app, []);

    const response = await api<ApiErrorBody>(test.app, 'POST', `/api/v1/lists/${list.id}/share`, {
      cookie: owner.cookie,
    });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('TELEGRAM_NOT_CONFIGURED');
    expect(test.ctx.db.select().from(todoListShares).all()).toEqual([]);
  });

  it('rate limits the endpoint', async () => {
    const realNow = Date.now;
    Date.now = () => realNow();
    try {
      const test = createTestContext({ env: { RATE_LIMIT_ENABLED: 'true' } });
      const { owner, list } = await createPopulatedList(test.app, []);

      for (let attempt = 0; attempt < 30; attempt += 1)
        await shareList(test, owner.cookie, list.id);
      const limited = await api<ApiErrorBody>(test.app, 'POST', `/api/v1/lists/${list.id}/share`, {
        cookie: owner.cookie,
      });
      expect(limited.status).toBe(429);
      expect(errorOf(limited.body).code).toBe('RATE_LIMITED');
    } finally {
      Date.now = realNow;
    }
  });
});

describe('registering published messages', () => {
  it('registers by chosen_inline_result and is idempotent', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const { resultId, share } = await shareList(test, owner.cookie, list.id);

    expect(await registerInline(test, resultId, 'inline-1', owner)).toBe('registered');

    const rows = publicationsOf(test, list.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      inlineMessageId: 'inline-1',
      todoListId: list.id,
      shareId: share.id,
      status: 'active',
      lastSyncedVersion: null,
    });

    // A redelivered update or a repeated tap changes nothing.
    expect(await registerInline(test, resultId, 'inline-1', owner)).toBe('already_registered');
    expect(publicationsOf(test, list.id)).toHaveLength(1);

    // The same attempt can be published into several chats.
    expect(await registerInline(test, resultId, 'inline-2', owner)).toBe('registered');
    expect(publicationsOf(test, list.id).map((row) => row.inlineMessageId)).toEqual([
      'inline-1',
      'inline-2',
    ]);
  });

  it('ignores results of other users and results without an inline_message_id', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    const stranger = await login(test.app, 100_000_004);

    // Only the user who pressed "Поделиться" can register the result of their attempt.
    expect(await registerInline(test, resultId, 'inline-1', stranger)).toBe('invalid');
    // Telegram does not always provide the identifier: there is nothing to register by.
    expect(await registerInline(test, resultId, '', owner)).toBe('unavailable');
    expect(
      await registerInline(test, '00000000-0000-4000-8000-000000000000', 'inline-1', owner),
    ).toBe('invalid');

    expect(publicationsOf(test, list.id)).toEqual([]);
  });

  it('registers by the "Подключить обновления" callback button', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    const publications = new TelegramPublicationService(test.ctx);
    const data = `reg:${resultId}`;

    expect(publications.registerByCallback({ data, inlineMessageId: 'callback-1' })).toBe(
      'registered',
    );
    expect(publications.registerByCallback({ data, inlineMessageId: 'callback-1' })).toBe(
      'already_registered',
    );

    expect(
      publications.registerByCallback({
        data: 'reg:00000000-0000-4000-8000-000000000000',
        inlineMessageId: 'x',
      }),
    ).toBe('invalid');
    expect(publications.registerByCallback({ data: 'something-else', inlineMessageId: 'x' })).toBe(
      'invalid',
    );
    expect(publications.registerByCallback({ data })).toBe('unavailable');

    // Messages sent by the bot itself are identified by chat_id + message_id.
    expect(publications.registerByCallback({ data, chatId: -100_123, messageId: 77 })).toBe(
      'registered',
    );

    const rows = publicationsOf(test, list.id);
    expect(rows.map((row) => [row.inlineMessageId, row.chatId, row.messageId])).toEqual([
      ['callback-1', null, null],
      [null, -100_123, 77],
    ]);
  });

  it('never grants editing rights', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['a']);
    const { resultId } = await shareList(test, owner.cookie, list.id);

    const stranger = await login(test.app, 100_000_004);
    const membershipsBefore = test.ctx.db.select().from(teamMembers).all().length;

    await registerInline(test, resultId, 'inline-1', owner);
    new TelegramPublicationService(test.ctx).registerByCallback({
      data: `reg:${resultId}`,
      inlineMessageId: 'callback-1',
    });

    // Registering (by anyone, at any time) never changes who may edit the list: a stranger
    // holding the real task id and the current version is still refused.
    expect(test.ctx.db.select().from(teamMembers).all()).toHaveLength(membershipsBefore);
    const denied = await api(test.app, 'PATCH', `/api/v1/items/${items[0].id}`, {
      cookie: stranger.cookie,
      body: { title: 'x', version },
    });
    expect(denied.status).toBe(404);
    expect(
      (await api(test.app, 'GET', `/api/v1/lists/${list.id}`, { cookie: stranger.cookie })).status,
    ).toBe(404);
  });

  it('brings a freshly registered message to the current state', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['Старая задача']);
    const { resultId, share } = await shareList(test, owner.cookie, list.id);

    // The list changes between sharing and the moment Telegram reports the message.
    await api<ItemMutationResponse>(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
      cookie: owner.cookie,
      body: { title: 'Новая задача', version },
    });
    await registerInline(test, resultId, 'inline-1', owner);

    passDebounce(test);
    expect(await runWorker(test)).toBe(1);

    const edits = editsTo(test, 'inline-1');
    expect(edits).toHaveLength(1);
    expect(edits[0].text).toContain('⬜ Новая задача');
    // The job of the extra button is done: only "Посмотреть" remains.
    expect(edits[0].replyMarkup?.inline_keyboard).toEqual([
      [{ text: 'Посмотреть', url: share.url }],
    ]);
  });
});

describe('read-only access by link', () => {
  it('returns the published list to anyone holding the link, and nothing else', async () => {
    const test = createTestContext();
    const { owner, project, list } = await createPopulatedList(test.app, ['a', 'b']);
    await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${(await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${list.id}`, { cookie: owner.cookie })).body.items[0].id}/status`,
      {
        cookie: owner.cookie,
        body: { status: 'done', version: 3 },
      },
    );
    const { share } = await shareList(test, owner.cookie, list.id);
    const token = tokenOf(share.url);

    // No session at all: the token is the credential.
    const response = await api<SharedListResponse>(
      test.app,
      'GET',
      `/api/v1/shared/lists/${token}`,
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      mode: 'active',
      list: { title: 'Список', projectTitle: project.name },
      items: [
        { title: 'a', status: 'done' },
        { title: 'b', status: 'default' },
      ],
      progress: { total: 2, done: 1, percent: 50 },
      memberListId: null,
    });

    // No internal identifiers of the team leak through the public endpoint.
    const serialized = JSON.stringify(response.body);
    for (const internal of [list.id, project.id, owner.id, teamOfFirst(test)])
      expect(serialized).not.toContain(internal);
    expect(serialized).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/);
  });

  it('sends team members to the full list instead of the read-only view', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const token = tokenOf((await shareList(test, owner.cookie, list.id)).share.url);
    const member = await joinAsMember(test, owner, await teamIdOf(test, owner.cookie, list.id));

    const asOwner = await api<SharedListResponse>(
      test.app,
      'GET',
      `/api/v1/shared/lists/${token}`,
      { cookie: owner.cookie },
    );
    const asMember = await api<SharedListResponse>(
      test.app,
      'GET',
      `/api/v1/shared/lists/${token}`,
      { cookie: member.cookie },
    );
    expect(asOwner.body.memberListId).toBe(list.id);
    expect(asMember.body.memberListId).toBe(list.id);

    const other = await login(test.app, 100_000_004);
    const asStranger = await api<SharedListResponse>(
      test.app,
      'GET',
      `/api/v1/shared/lists/${token}`,
      { cookie: other.cookie },
    );
    expect(asStranger.body.memberListId).toBeNull();
  });

  it('rejects unknown and malformed tokens', async () => {
    const test = createTestContext();

    const unknown = await api<ApiErrorBody>(
      test.app,
      'GET',
      `/api/v1/shared/lists/${'A'.repeat(43)}`,
    );
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body).code).toBe('NOT_FOUND');

    const malformed = await api(test.app, 'GET', '/api/v1/shared/lists/not-a-token');
    expect(malformed.status).toBe(422);
  });

  it('forbids every edit to a stranger who holds the link', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['a', 'b']);
    const token = tokenOf((await shareList(test, owner.cookie, list.id)).share.url);
    const stranger = await login(test.app, 100_000_004);
    // The stranger read the list by link, knows its internal id from nowhere but guesses it anyway.
    expect(
      (await api(test.app, 'GET', `/api/v1/shared/lists/${token}`, { cookie: stranger.cookie }))
        .status,
    ).toBe(200);

    const attempts: Array<[string, string, unknown]> = [
      ['POST', `/api/v1/lists/${list.id}/items`, { title: 'Вредоносная', version }],
      ['PATCH', `/api/v1/items/${items[0].id}`, { title: 'Вредоносная', version }],
      ['PATCH', `/api/v1/items/${items[0].id}/status`, { status: 'done', version }],
      ['DELETE', `/api/v1/items/${items[0].id}?version=${version}`, undefined],
      [
        'PUT',
        `/api/v1/lists/${list.id}/items/reorder`,
        { itemIds: items.map((item) => item.id).reverse(), version },
      ],
      ['PATCH', `/api/v1/lists/${list.id}`, { title: 'Вредоносная', version }],
      ['DELETE', `/api/v1/lists/${list.id}?version=${version}`, undefined],
      ['POST', `/api/v1/lists/${list.id}/share`, undefined],
      ['GET', `/api/v1/lists/${list.id}/shares`, undefined],
    ];
    for (const [method, path, body] of attempts) {
      const response = await api(test.app, method, path, { cookie: stranger.cookie, body });
      expect(response.status).toBe(404);
    }

    const state = await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
    });
    expect(state.body.items.map((item) => item.title)).toEqual(['a', 'b']);
    expect(state.body.list.version).toBe(version);
  });

  it('closes the link on revocation and replaces the messages with a notice', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);
    const { resultId, share } = await shareList(test, owner.cookie, list.id);
    const token = tokenOf(share.url);
    await registerInline(test, resultId, 'inline-1', owner);
    await registerInline(test, resultId, 'inline-2', owner);
    passDebounce(test);
    await runWorker(test);
    const editsBefore = test.telegram!.edits.length;

    const revoked = await api(test.app, 'DELETE', `/api/v1/shares/${share.id}`, {
      cookie: owner.cookie,
    });
    expect(revoked.status).toBe(204);

    // The link is dead immediately…
    const closed = await api<SharedListResponse>(test.app, 'GET', `/api/v1/shared/lists/${token}`);
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({
      mode: 'revoked',
      list: null,
      items: [],
      progress: { total: 0, done: 0, percent: 0 },
      memberListId: null,
    });

    // …and the published messages no longer show the tasks.
    passDebounce(test);
    expect(await runWorker(test)).toBe(1);
    const edits = test.telegram!.edits.slice(editsBefore);
    expect(edits.map((edit) => edit.target.inlineMessageId).sort()).toEqual([
      'inline-1',
      'inline-2',
    ]);
    for (const edit of edits) {
      expect(edit.text).toBe('🔒 Доступ к списку закрыт владельцем команды');
      expect(edit.replyMarkup).toBeUndefined();
    }
    expect(publicationsOf(test, list.id).map((row) => row.status)).toEqual(['closed', 'closed']);

    // The list itself keeps working for the team, but the closed messages are left alone.
    await api<ItemMutationResponse>(test.app, 'POST', `/api/v1/lists/${list.id}/items`, {
      cookie: owner.cookie,
      body: { title: 'b', version },
    });
    passDebounce(test);
    await runWorker(test);
    expect(test.telegram!.edits).toHaveLength(editsBefore + 2);
    expect(
      (
        await api<SharesResponse>(test.app, 'GET', `/api/v1/lists/${list.id}/shares`, {
          cookie: owner.cookie,
        })
      ).body.shares,
    ).toEqual([]);
  });

  it('lets only the owner revoke, and issues a new link afterwards', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, []);
    const first = await shareList(test, owner.cookie, list.id);
    const member = await joinAsMember(test, owner, await teamIdOf(test, owner.cookie, list.id));

    const byMember = await api<ApiErrorBody>(
      test.app,
      'DELETE',
      `/api/v1/shares/${first.share.id}`,
      { cookie: member.cookie },
    );
    expect(byMember.status).toBe(403);
    expect(errorOf(byMember.body).code).toBe('OWNER_ONLY');

    expect(
      (await api(test.app, 'DELETE', `/api/v1/shares/${first.share.id}`, { cookie: owner.cookie }))
        .status,
    ).toBe(204);
    const second = await shareList(test, owner.cookie, list.id);
    expect(second.share.id).not.toBe(first.share.id);
    expect(tokenOf(second.share.url)).not.toBe(tokenOf(first.share.url));

    expect(
      (
        await api<SharedListResponse>(
          test.app,
          'GET',
          `/api/v1/shared/lists/${tokenOf(first.share.url)}`,
        )
      ).body.mode,
    ).toBe('revoked');
    expect(
      (
        await api<SharedListResponse>(
          test.app,
          'GET',
          `/api/v1/shared/lists/${tokenOf(second.share.url)}`,
        )
      ).body.mode,
    ).toBe('active');
  });
});

describe('keeping published messages in sync', () => {
  it('updates every published instance once per change', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['Задача']);
    const first = await shareList(test, owner.cookie, list.id);
    const second = await shareList(test, owner.cookie, list.id);
    await registerInline(test, first.resultId, 'inline-1', owner);
    await registerInline(test, first.resultId, 'inline-2', owner);
    await registerInline(test, second.resultId, 'inline-3', owner);
    passDebounce(test);
    await runWorker(test);
    const editsBefore = test.telegram!.edits.length;
    const wakes = test.wakeCount();

    const updated = await api<ItemMutationResponse>(
      test.app,
      'PATCH',
      `/api/v1/items/${items[0].id}/status`,
      {
        cookie: owner.cookie,
        body: { status: 'done', version },
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.body.version).toBe(version + 1);
    expect(test.wakeCount()).toBe(wakes + 1);

    // The change and its job were saved together, as a single open debounced job.
    const open = test.ctx.db
      .select()
      .from(syncJobs)
      .all()
      .filter((job) => job.status !== 'done');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      todoListId: list.id,
      targetVersion: version + 1,
      status: 'pending',
      attempts: 0,
    });

    // Nothing is sent before the debounce elapses…
    expect(await runWorker(test)).toBe(0);
    expect(test.telegram!.edits).toHaveLength(editsBefore);

    // …then every instance is edited exactly once, outside the request cycle.
    passDebounce(test);
    expect(await runWorker(test)).toBe(1);
    const edits = test.telegram!.edits.slice(editsBefore);
    expect(edits.map((edit) => edit.target.inlineMessageId).sort()).toEqual([
      'inline-1',
      'inline-2',
      'inline-3',
    ]);
    for (const edit of edits) expect(edit.text).toContain('✅ Задача');

    expect(test.ctx.db.select().from(syncJobs).all()[0].status).toBe('done');
    for (const row of publicationsOf(test, list.id))
      expect(row).toMatchObject({ status: 'active', lastSyncedVersion: version + 1 });
  });

  it('merges quick successive changes into one Telegram update', async () => {
    const test = createTestContext();
    const { owner, list, items, version } = await createPopulatedList(test.app, ['a', 'b', 'c']);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    await registerInline(test, resultId, 'inline-1', owner);
    passDebounce(test);
    await runWorker(test);
    const editsBefore = test.telegram!.edits.length;

    let current = version;
    for (const item of items) {
      current = (
        await api<ItemMutationResponse>(test.app, 'PATCH', `/api/v1/items/${item.id}/status`, {
          cookie: owner.cookie,
          body: { status: 'done', version: current },
        })
      ).body.version;
    }
    // Three changes, still a single open job.
    expect(
      test.ctx.db
        .select()
        .from(syncJobs)
        .all()
        .filter((job) => job.status !== 'done'),
    ).toHaveLength(1);
    expect(await runWorker(test)).toBe(0);

    passDebounce(test);
    expect(await runWorker(test)).toBe(1);
    const edits = test.telegram!.edits.slice(editsBefore);
    expect(edits).toHaveLength(1);
    expect(edits[0].text).toContain('Выполнено: 3 из 3 (100%)');
    expect(publicationsOf(test, list.id)[0].lastSyncedVersion).toBe(current);
  });

  it('skips Telegram when nothing changed', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    await registerInline(test, resultId, 'inline-1', owner);
    passDebounce(test);
    await runWorker(test);
    expect(editsTo(test, 'inline-1')).toHaveLength(1);

    // Reorder that results in the same stored order is a no-op for the version…
    const ids = (
      await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${list.id}`, {
        cookie: owner.cookie,
      })
    ).body.items.map((item) => item.id);
    const same = await api<{ version: number }>(
      test.app,
      'PUT',
      `/api/v1/lists/${list.id}/items/reorder`,
      {
        cookie: owner.cookie,
        body: { itemIds: ids, version },
      },
    );
    expect(same.status).toBe(200);
    expect(same.body).toEqual({ version });

    // …and nothing is scheduled or sent.
    expect(
      test.ctx.db
        .select()
        .from(syncJobs)
        .all()
        .filter((job) => job.status !== 'done'),
    ).toEqual([]);
    passDebounce(test);
    expect(await runWorker(test)).toBe(0);
    expect(editsTo(test, 'inline-1')).toHaveLength(1);
  });

  it('reflects renames of the list and of the project in the message', async () => {
    const test = createTestContext();
    const { owner, project, list } = await createPopulatedList(test.app, []);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    await registerInline(test, resultId, 'inline-1', owner);
    passDebounce(test);
    await runWorker(test);

    await api<TodoListDetailResponse>(test.app, 'PATCH', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
      body: { title: 'Подготовка MVP', version: 1 },
    });
    passDebounce(test);
    await runWorker(test);
    const renamedList = editsTo(test, 'inline-1').at(-1)!;
    expect(renamedList.text.split('\n')[0]).toBe('📋 Подготовка MVP');

    await api(test.app, 'PATCH', `/api/v1/projects/${project.id}`, {
      cookie: owner.cookie,
      body: { name: 'Запуск приложения' },
    });
    passDebounce(test);
    await runWorker(test);
    const renamedProject = editsTo(test, 'inline-1').at(-1)!;
    expect(renamedProject.text.split('\n')[1]).toBe('Проект: Запуск приложения');
  });

  it('replaces the messages when the list is deleted and keeps the data', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);
    const { resultId, share } = await shareList(test, owner.cookie, list.id);
    await registerInline(test, resultId, 'inline-1', owner);
    passDebounce(test);
    await runWorker(test);
    const editsBefore = test.telegram!.edits.length;

    const deleted = await api(test.app, 'DELETE', `/api/v1/lists/${list.id}`, {
      cookie: owner.cookie,
      query: `?version=${version}`,
    });
    expect(deleted.status).toBe(204);

    passDebounce(test);
    expect(await runWorker(test)).toBe(1);
    const edits = test.telegram!.edits.slice(editsBefore);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ text: 'Этот список удалён', replyMarkup: undefined });

    // The publication is closed and the link is dead, the rows are kept for traceability.
    expect(publicationsOf(test, list.id)[0].status).toBe('closed');
    expect(
      (await api<SharedListResponse>(test.app, 'GET', `/api/v1/shared/lists/${tokenOf(share.url)}`))
        .body.mode,
    ).toBe('deleted');
    expect(
      test.ctx.db
        .select()
        .from(todoLists)
        .all()
        .some((row) => row.id === list.id),
    ).toBe(true);
    expect(test.ctx.db.select().from(telegramPublications).all()).toHaveLength(1);
  });

  it('replaces the messages when the project or the whole team is deleted', async () => {
    const test = createTestContext();
    const { owner, team, project } = await createPopulatedList(test.app, []);
    const first = await createList(test.app, owner.cookie, project.id, 'Первый');
    const second = await createList(test.app, owner.cookie, project.id, 'Второй');
    const published = [
      await shareList(test, owner.cookie, first.id),
      await shareList(test, owner.cookie, second.id),
    ];
    await registerInline(test, published[0].resultId, 'inline-1', owner);
    await registerInline(test, published[1].resultId, 'inline-2', owner);

    const removedProject = await api(test.app, 'DELETE', `/api/v1/projects/${project.id}`, {
      cookie: owner.cookie,
    });
    expect(removedProject.status).toBe(204);
    passDebounce(test);
    expect(await runWorker(test)).toBe(2);
    expect(test.telegram!.edits.map((edit) => [edit.target.inlineMessageId, edit.text])).toEqual([
      ['inline-1', 'Этот список удалён'],
      ['inline-2', 'Этот список удалён'],
    ]);

    // A new published list in another project of the same team…
    const another = await createProject(test.app, owner.cookie, team.id);
    const list = await createList(test.app, owner.cookie, another.id);
    const third = await shareList(test, owner.cookie, list.id);
    await registerInline(test, third.resultId, 'inline-3', owner);
    passDebounce(test);
    await runWorker(test);

    // …is closed the same way when the team is deleted.
    const removedTeam = await api(test.app, 'DELETE', `/api/v1/teams/${team.id}`, {
      cookie: owner.cookie,
    });
    expect(removedTeam.status).toBe(204);
    passDebounce(test);
    await runWorker(test);
    expect(test.telegram!.edits.at(-1)).toMatchObject({ text: 'Этот список удалён' });
    expect(test.telegram!.edits.at(-1)!.target.inlineMessageId).toBe('inline-3');
  });

  it('answers inline queries of the fallback flow for the creator only', async () => {
    const test = createTestContext();
    const { owner, list } = await createPopulatedList(test.app, ['Задача']);
    const { resultId, fallbackQuery, share } = await shareList(test, owner.cookie, list.id);
    const publications = new TelegramPublicationService(test.ctx);
    const ask = (query: string, from: TestUser, id = 'iq-1') =>
      publications.handleInlineQuery({ inlineQueryId: id, query, fromTelegramId: from.telegramId });

    await ask(fallbackQuery, owner);
    const answer = test.telegram!.inlineAnswers.at(-1)!;
    expect(answer.results).toHaveLength(1);
    expect(answer.results[0]).toMatchObject({ type: 'article', id: resultId });
    expect(answer.results[0].reply_markup?.inline_keyboard[0][0]).toEqual({
      text: 'Посмотреть',
      url: share.url,
    });

    // Another user, a stale attempt and a garbage query get an empty answer.
    const stranger = await login(test.app, 100_000_004);
    await ask(fallbackQuery, stranger, 'iq-2');
    expect(test.telegram!.inlineAnswers.at(-1)!.results).toEqual([]);

    test.clock.advance(2 * 60 * 60 * 1000);
    await ask(fallbackQuery, owner, 'iq-3');
    expect(test.telegram!.inlineAnswers.at(-1)!.results).toEqual([]);

    await ask('just some text', owner, 'iq-4');
    expect(test.telegram!.inlineAnswers.at(-1)!.results).toEqual([]);
  });

  it('reactivates a deactivated publication when its button is pressed again', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['a']);
    const { resultId } = await shareList(test, owner.cookie, list.id);
    await registerInline(test, resultId, 'inline-1', owner);
    test.ctx.db
      .update(telegramPublications)
      .set({ status: 'inactive', lastError: 'Bad Request: message to edit not found' })
      .run();

    const outcome: RegistrationOutcome = new TelegramPublicationService(
      test.ctx,
    ).registerByCallback({
      data: `reg:${resultId}`,
      inlineMessageId: 'inline-1',
    });
    expect(outcome).toBe('reactivated');
    expect(publicationsOf(test, list.id)[0]).toMatchObject({ status: 'active', lastError: null });

    // The message belongs to its publication: it is never re-linked to another share.
    const other = await createList(
      test.app,
      owner.cookie,
      (
        await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${list.id}`, {
          cookie: owner.cookie,
        })
      ).body.project.id,
    );
    const otherShare = await shareList(test, owner.cookie, other.id);
    expect(
      new TelegramPublicationService(test.ctx).registerByCallback({
        data: `reg:${otherShare.resultId}`,
        inlineMessageId: 'inline-1',
      }),
    ).toBe('invalid');
    expect(publicationsOf(test, other.id)).toEqual([]);
    expect(version).toBeGreaterThan(0);
  });
});

function teamOfFirst(test: TestContext): string {
  return test.ctx.db.select().from(teamMembers).all()[0].teamId;
}
