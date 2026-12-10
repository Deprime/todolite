import { and, eq, sql } from 'drizzle-orm';

import type { AppContext } from '../app/context.js';
import { syncJobs, telegramPublications, todoLists } from '../db/schema.js';
import { newId } from '../utils/crypto.js';

/**
 * SQLite-backed outbox. A content change and its sync job are written in the same
 * transaction, so a change can never be saved without Telegram messages being scheduled.
 *
 * At most one open (pending/running) job exists per list thanks to the partial unique index
 * `sync_jobs_open_list_idx`: repeated changes are debounced into the same job and the job's
 * target version always points at the newest list version.
 *
 * Lists without an active publication have nothing to update, so no job is created for them.
 * The worker is woken only when a job row is actually written.
 */
export function enqueueSyncJob(ctx: AppContext, todoListId: string, targetVersion: number): void {
  const hasAudience = ctx.db
    .select({ id: telegramPublications.id })
    .from(telegramPublications)
    .where(
      and(
        eq(telegramPublications.todoListId, todoListId),
        eq(telegramPublications.status, 'active'),
      ),
    )
    .limit(1)
    .get();
  if (!hasAudience) return;

  const now = ctx.now();
  const availableAt = new Date(now.getTime() + ctx.config.syncDebounceMs);

  ctx.db
    .insert(syncJobs)
    .values({
      id: newId(),
      todoListId,
      targetVersion,
      status: 'pending',
      availableAt,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: syncJobs.todoListId,
      targetWhere: sql`${syncJobs.status} IN ('pending', 'running')`,
      set: { targetVersion, availableAt, updatedAt: now },
    })
    .run();

  // Safe inside a transaction: bun:sqlite is synchronous, so the worker resumes only after the
  // surrounding transaction has committed, and the job is not due before the debounce anyway.
  ctx.wakeSyncWorker();
}

/** Bumps the list version and schedules a sync; for changes made outside the list's items. */
export function bumpListVersion(ctx: AppContext, todoListId: string, currentVersion: number): void {
  const now = ctx.now();
  ctx.db
    .update(todoLists)
    .set({ version: currentVersion + 1, updatedAt: now })
    .where(eq(todoLists.id, todoListId))
    .run();
  enqueueSyncJob(ctx, todoListId, currentVersion + 1);
}
