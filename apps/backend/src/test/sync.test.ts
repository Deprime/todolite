import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import type { PrepareShareResponse, TodoListDetailResponse } from '@todolite/shared';

import { syncJobs, telegramPublications, type SyncJobRow } from '../db/schema.js';
import {
  SYNC_JOB_LEASE_MS,
  SYNC_RETRY,
  TelegramMessageSyncService,
} from '../services/telegram-message-sync-service.js';
import { TelegramPublicationService } from '../services/telegram-publication-service.js';
import { SyncWorker } from '../workers/sync-worker.js';
import {
  addItem,
  api,
  createPopulatedList,
  createTestContext,
  login,
  type TestContext,
  type TestUser,
} from './helpers.js';

// ── Helpers ───────────────────────────────────────────────────────────────────────────

const runWorker = (test: TestContext) => new SyncWorker(test.ctx).runOnce();
const passDebounce = (test: TestContext) => test.clock.advance(test.ctx.config.syncDebounceMs);
const jobsOf = (test: TestContext, listId: string) =>
  test.ctx.db.select().from(syncJobs).where(eq(syncJobs.todoListId, listId)).all();
/** The list's pending or running job, if any. */
const openJob = (test: TestContext, listId: string) =>
  jobsOf(test, listId).find((job) => job.status === 'pending' || job.status === 'running');
const failedJobs = (test: TestContext, listId: string) =>
  jobsOf(test, listId).filter((job) => job.status === 'failed');
const publicationOf = (test: TestContext, listId: string) =>
  test.ctx.db
    .select()
    .from(telegramPublications)
    .where(eq(telegramPublications.todoListId, listId))
    .get()!;
const lastEditText = (test: TestContext) => test.telegram!.edits.at(-1)!.text;
const titlesOf = async (test: TestContext, owner: TestUser, listId: string) =>
  (
    await api<TodoListDetailResponse>(test.app, 'GET', `/api/v1/lists/${listId}`, {
      cookie: owner.cookie,
    })
  ).body.items.map((item) => item.title);

/** Moves the clock to the moment the open job becomes due. */
function advanceToDue(test: TestContext, listId: string): SyncJobRow {
  const job = openJob(test, listId);
  if (!job) throw new Error('no open job to wait for');
  test.clock.advance(Math.max(0, job.availableAt.getTime() - test.clock.now().getTime()));
  return job;
}

/** Publishes the list as an inline message and brings the message to the current state. */
async function publish(test: TestContext, owner: TestUser, listId: string): Promise<string> {
  const response = await api<PrepareShareResponse>(
    test.app,
    'POST',
    `/api/v1/lists/${listId}/share`,
    { cookie: owner.cookie },
  );
  if (response.status !== 200)
    throw new Error(`share failed: ${response.status} ${JSON.stringify(response.body)}`);
  new TelegramPublicationService(test.ctx).registerChosenResult({
    resultId: response.body.resultId,
    fromTelegramId: owner.telegramId,
    inlineMessageId: 'inline-1',
  });
  passDebounce(test);
  await runWorker(test);
  return response.body.resultId;
}

/** A fresh database file with its own directory, as a real deployment has. */
function temporaryDatabase(): { path: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'todolite-sync-'));
  return {
    path: join(dir, 'app.sqlite'),
    cleanup: async () => {
      // bun:sqlite keeps the file open until every prepared statement is garbage-collected, so
      // a closed database is released only after a collection.
      await Bun.sleep(0);
      Bun.gc(true);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // An indexer or antivirus may still hold a file in the temp directory: leave it there.
      }
    },
  };
}

/** Polls with real time until the condition holds; the worker loop sleeps on real timers. */
async function waitFor<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting, last value: ${String(value)}`);
    await Bun.sleep(5);
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────────────

describe('retrying failed synchronizations', () => {
  it('keeps the saved change and retries later when Telegram does not answer', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, ['Молоко']);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Хлеб', version);

    test.telegram!.editErrors.push(new Error('ECONNRESET'));
    passDebounce(test);
    expect(await runWorker(test)).toBe(1);

    // The todo change is safe; only the Telegram update is still pending.
    expect(await titlesOf(test, owner, list.id)).toEqual(['Молоко', 'Хлеб']);
    const job = openJob(test, list.id)!;
    expect(job).toMatchObject({ status: 'pending', attempts: 1, targetVersion: version + 1 });
    expect(job.lastError).toContain('ECONNRESET');
    expect(test.telegram!.edits).toHaveLength(1);

    // Not before the backoff has passed…
    test.clock.advance(SYNC_RETRY.baseDelayMs - 1);
    expect(await runWorker(test)).toBe(0);
    // …then the message is brought up to date.
    test.clock.advance(1);
    expect(await runWorker(test)).toBe(1);
    expect(openJob(test, list.id)).toBeUndefined();
    expect(test.telegram!.edits).toHaveLength(2);
    expect(lastEditText(test)).toContain('Хлеб');
    expect(publicationOf(test, list.id)).toMatchObject({
      status: 'active',
      lastSyncedVersion: version + 1,
      lastError: null,
    });
  });

  it('backs off exponentially and caps the delay', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    const delays: number[] = [];
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      test.telegram!.editErrors.push({ error_code: 500, description: 'Internal Server Error' });
      advanceToDue(test, list.id);
      expect(await runWorker(test)).toBe(1);
      const job = openJob(test, list.id)!;
      expect(job).toMatchObject({ status: 'pending', attempts: attempt });
      delays.push(job.availableAt.getTime() - job.updatedAt.getTime());
    }

    expect(delays).toEqual([
      2_000,
      4_000,
      8_000,
      16_000,
      32_000,
      64_000,
      128_000,
      256_000,
      512_000,
      SYNC_RETRY.maxDelayMs,
    ]);
  });

  it('gives up after the maximum number of attempts without losing the change', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Первая', version);

    for (let attempt = 1; attempt <= SYNC_RETRY.maxAttempts; attempt += 1) {
      test.telegram!.editErrors.push({ error_code: 500 });
      advanceToDue(test, list.id);
      expect(await runWorker(test)).toBe(1);
    }
    expect(failedJobs(test, list.id)).toHaveLength(1);
    expect(failedJobs(test, list.id)[0]).toMatchObject({
      attempts: SYNC_RETRY.maxAttempts,
    });
    expect(failedJobs(test, list.id)[0]!.lastError).toBeTruthy();
    // …but the list is intact.
    expect(await titlesOf(test, owner, list.id)).toEqual(['Первая']);

    // No further attempts, however much time passes…
    test.clock.advance(365 * 24 * 60 * 60_000);
    expect(await runWorker(test)).toBe(0);

    // …and the next change gets a fresh job (a year later the session has expired too).
    const relogin = await login(test.app, owner.telegramId);
    await addItem(test.app, relogin.cookie, list.id, 'Вторая', version + 1);
    expect(openJob(test, list.id)).toMatchObject({ status: 'pending', attempts: 0 });
    advanceToDue(test, list.id);
    expect(await runWorker(test)).toBe(1);
    expect(lastEditText(test)).toContain('Вторая');
    expect(publicationOf(test, list.id).lastSyncedVersion).toBe(version + 2);
  });

  it('counts "message is not modified" as a success', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    // Telegram applied the edit, but the process died before it could record that.
    test.telegram!.onAfterEdit = () => {
      throw new Error('process killed');
    };
    passDebounce(test);
    await runWorker(test);
    expect(openJob(test, list.id)).toMatchObject({ status: 'pending', attempts: 1 });
    expect(publicationOf(test, list.id).lastSyncedVersion).toBe(1);

    // The retry sends the same text again and Telegram answers that nothing changed.
    test.telegram!.onAfterEdit = null;
    test.telegram!.editErrors.push({
      error_code: 400,
      description: 'Bad Request: message is not modified',
    });
    advanceToDue(test, list.id);
    await runWorker(test);

    expect(openJob(test, list.id)).toBeUndefined();
    expect(publicationOf(test, list.id)).toMatchObject({
      status: 'active',
      lastSyncedVersion: version + 1,
      lastError: null,
    });
  });

  it('deactivates the publication when the message is gone for good', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    test.telegram!.editErrors.push({
      error_code: 400,
      description: 'Bad Request: message to edit not found',
    });
    advanceToDue(test, list.id);
    await runWorker(test);

    // A permanent error is final: no retries.
    expect(openJob(test, list.id)).toBeUndefined();
    expect(publicationOf(test, list.id)).toMatchObject({
      status: 'inactive',
      lastSyncedVersion: 1,
    });
    expect(publicationOf(test, list.id)!.lastError).toContain('not found');

    // Later changes neither create jobs nor reach Telegram.
    const wakes = test.wakeCount();
    const jobsBefore = jobsOf(test, list.id).length;
    await addItem(test.app, owner.cookie, list.id, 'Ещё', version + 1);
    expect(jobsOf(test, list.id)).toHaveLength(jobsBefore);
    expect(test.wakeCount()).toBe(wakes);
    expect(await runWorker(test)).toBe(0);
    expect(test.telegram!.edits).toHaveLength(1);
  });
});

describe('handling Telegram rate limits', () => {
  it('waits as long as Telegram asks (retry_after)', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    test.telegram!.editErrors.push({
      error_code: 429,
      description: 'Too Many Requests: retry after 17',
      parameters: { retry_after: 17 },
    });
    advanceToDue(test, list.id);
    await runWorker(test);

    const job = openJob(test, list.id)!;
    expect(job).toMatchObject({ status: 'pending', attempts: 1 });
    expect(job.availableAt.getTime() - job.updatedAt.getTime()).toBe(17_000);

    test.clock.advance(16_999);
    expect(await runWorker(test)).toBe(0);
    test.clock.advance(1);
    expect(await runWorker(test)).toBe(1);
    expect(openJob(test, list.id)).toBeUndefined();
  });

  it('keeps its own backoff when retry_after is shorter', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      test.telegram!.editErrors.push({ error_code: 500 });
      advanceToDue(test, list.id);
      await runWorker(test);
    }
    test.telegram!.editErrors.push({
      error_code: 429,
      description: 'Too Many Requests: retry after 3',
      parameters: { retry_after: 3 },
    });
    advanceToDue(test, list.id);
    await runWorker(test);

    const job = openJob(test, list.id)!;
    expect(job).toMatchObject({ status: 'pending', attempts: 6 });
    // 2 s × 2⁵, not the 3 seconds Telegram named.
    expect(job.availableAt.getTime() - job.updatedAt.getTime()).toBe(64_000);
  });

  it('retries flood control that comes without a retry_after value', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    test.telegram!.editErrors.push({ error_code: 429, description: 'Too Many Requests' });
    advanceToDue(test, list.id);
    await runWorker(test);

    const job = openJob(test, list.id)!;
    expect(job).toMatchObject({ status: 'pending', attempts: 1 });
    expect(job.availableAt.getTime() - job.updatedAt.getTime()).toBe(SYNC_RETRY.baseDelayMs);
  });
});

describe('recovering sync jobs after a restart', () => {
  it('finishes a job that was interrupted while running', async () => {
    const file = temporaryDatabase();
    let first: TestContext | undefined;
    let second: TestContext | undefined;
    try {
      first = createTestContext({ databasePath: file.path });
      const { owner, list, version } = await createPopulatedList(first.app, []);
      await publish(first, owner, list.id);
      await addItem(first.app, owner.cookie, list.id, 'Задача', version);

      // The worker takes the job and the process goes down before Telegram is called.
      passDebounce(first);
      expect(new TelegramMessageSyncService(first.ctx).claimDueJob()).not.toBeNull();
      first.close();

      second = createTestContext({ databasePath: file.path });
      const restarted = second;
      restarted.clock.advance(5_000); // time spent restarting
      expect(openJob(restarted, list.id)).toMatchObject({
        status: 'running',
        targetVersion: version + 1,
      });

      const worker = new SyncWorker(restarted.ctx, { pollMs: 5 });
      worker.start();
      await waitFor(
        () => openJob(restarted, list.id),
        (job) => job === undefined,
      );
      await worker.stop();

      expect(restarted.telegram!.edits).toHaveLength(1);
      expect(lastEditText(restarted)).toContain('Задача');
      expect(publicationOf(restarted, list.id)).toMatchObject({
        status: 'active',
        lastSyncedVersion: version + 1,
      });
    } finally {
      second?.close();
      first?.close();
      await file.cleanup();
    }
  });

  it('runs the jobs that became due while the app was down', async () => {
    const file = temporaryDatabase();
    let first: TestContext | undefined;
    let second: TestContext | undefined;
    try {
      first = createTestContext({ databasePath: file.path });
      const { owner, list, version } = await createPopulatedList(first.app, []);
      await publish(first, owner, list.id);
      // Saved together with its sync job, inside the debounce window.
      await addItem(first.app, owner.cookie, list.id, 'Задача', version);
      first.close();

      second = createTestContext({ databasePath: file.path });
      second.clock.advance(60_000);
      expect(await runWorker(second)).toBe(1);
      expect(second.telegram!.edits).toHaveLength(1);
      expect(lastEditText(second)).toContain('Задача');
    } finally {
      second?.close();
      first?.close();
      await file.cleanup();
    }
  });

  it('leaves waiting and finished jobs as they are at start', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id); // leaves one finished job behind
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);
    test.telegram!.editErrors.push({ error_code: 500 });
    advanceToDue(test, list.id);
    await runWorker(test);
    const waiting = openJob(test, list.id)!;
    expect(waiting).toMatchObject({ status: 'pending', attempts: 1 });

    expect(new TelegramMessageSyncService(test.ctx).recoverStaleJobs()).toBe(0);
    expect(jobsOf(test, list.id)).toHaveLength(2);
    expect(openJob(test, list.id)).toEqual(waiting);
  });
});

describe('ordering guarantees', () => {
  it('sends the newer state again when the list changes while an edit is in flight', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Хлеб', version);
    passDebounce(test);

    // The list changes while the first edit is on its way to Telegram.
    test.telegram!.editGate = addItem(test.app, owner.cookie, list.id, 'Сыр', version + 1).then(
      () => undefined,
    );
    await runWorker(test);
    test.telegram!.editGate = null;

    expect(test.telegram!.edits).toHaveLength(3);
    expect(test.telegram!.edits[1]!.text).toContain('Хлеб');
    expect(test.telegram!.edits[1]!.text).not.toContain('Сыр');
    expect(lastEditText(test)).toContain('Сыр');
    expect(publicationOf(test, list.id).lastSyncedVersion).toBe(version + 2);
    expect(openJob(test, list.id)).toBeUndefined();
  });

  it('never hands one job to two workers', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);
    passDebounce(test);

    const claimed = new TelegramMessageSyncService(test.ctx).claimDueJob();
    expect(claimed).not.toBeNull();
    expect(new TelegramMessageSyncService(test.ctx).claimDueJob()).toBeNull();
    expect(await runWorker(test)).toBe(0);
    expect(test.telegram!.edits).toHaveLength(1);

    await new TelegramMessageSyncService(test.ctx).processJob(claimed!);
    expect(test.telegram!.edits).toHaveLength(2);
    expect(openJob(test, list.id)).toBeUndefined();
  });

  it('takes over an abandoned job and repairs a stale edit that lands late', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Хлеб', version);
    passDebounce(test);

    // Worker 1 takes the job, starts editing and hangs.
    const stuck = new TelegramMessageSyncService(test.ctx);
    const job = stuck.claimDueJob()!;
    let release!: () => void;
    test.telegram!.editGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const latePass = stuck.processJob(job);
    expect(test.telegram!.editCalls).toBe(2);

    // The list moves on; once the lease runs out, worker 2 takes the job over.
    await addItem(test.app, owner.cookie, list.id, 'Сыр', version + 1);
    test.telegram!.editGate = null;
    test.clock.advance(SYNC_JOB_LEASE_MS + 1);
    expect(await runWorker(test)).toBe(1);
    expect(lastEditText(test)).toContain('Сыр');
    expect(publicationOf(test, list.id)).toMatchObject({
      status: 'active',
      lastSyncedVersion: version + 2,
    });

    // Worker 1 comes back and its outdated edit lands after the new one.
    release();
    await latePass;
    expect(lastEditText(test)).toContain('Хлеб');
    expect(lastEditText(test)).not.toContain('Сыр');

    // The list is never marked as older than it is, and the message is repaired.
    expect(publicationOf(test, list.id).lastSyncedVersion).toBe(version + 2);
    expect(openJob(test, list.id)).toMatchObject({ status: 'pending', targetVersion: version + 2 });
    advanceToDue(test, list.id);
    await runWorker(test);
    expect(lastEditText(test)).toContain('Сыр');
    expect(publicationOf(test, list.id)).toMatchObject({
      status: 'active',
      lastSyncedVersion: version + 2,
    });
  });
});

describe('the background worker', () => {
  it('wakes up on demand and stops cleanly', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);

    // A long poll: only a kick can make the loop look for work soon.
    const worker = new SyncWorker(test.ctx, { pollMs: 60_000 });
    worker.start();
    worker.start();
    await Bun.sleep(20);

    passDebounce(test);
    worker.kick();
    await waitFor(
      () => openJob(test, list.id),
      (open) => open === undefined,
    );
    expect(lastEditText(test)).toContain('Задача');
    await worker.stop();

    // The loop is really gone.
    await addItem(test.app, owner.cookie, list.id, 'Ещё', version + 1);
    test.clock.advance(60_000);
    await Bun.sleep(30);
    expect(openJob(test, list.id)).toMatchObject({ status: 'pending' });
    await worker.stop();
  });

  it('prunes finished jobs after a day and keeps open ones', async () => {
    const test = createTestContext();
    const { owner, list, version } = await createPopulatedList(test.app, []);
    await publish(test, owner, list.id);
    await addItem(test.app, owner.cookie, list.id, 'Задача', version);
    advanceToDue(test, list.id);
    await runWorker(test);
    await addItem(test.app, owner.cookie, list.id, 'Ещё', version + 1);

    const service = new TelegramMessageSyncService(test.ctx);
    test.clock.advance(23 * 60 * 60_000);
    service.pruneFinishedJobs(24 * 60 * 60_000);
    expect(jobsOf(test, list.id)).toHaveLength(3);

    test.clock.advance(2 * 60 * 60_000);
    service.pruneFinishedJobs(24 * 60 * 60_000);
    expect(jobsOf(test, list.id)).toHaveLength(1);
    expect(openJob(test, list.id)).toMatchObject({ status: 'pending' });
  });
});
