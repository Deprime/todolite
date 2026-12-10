import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import type { AppContext } from '../app/context.js';
import { syncJobs, telegramPublications, todoLists } from '../db/schema.js';
import type { SyncJobRow, TelegramPublicationRow } from '../db/schema.js';
import { hashMessage } from '../utils/crypto.js';
import { enqueueSyncJob } from './sync-queue.js';
import { buildPublicationMessage, type MessageTarget } from './telegram-publication-service.js';
import { classifyTelegramError, TelegramApiError } from './telegram-api.js';

/** Retry policy of the outbox. */
export const SYNC_RETRY = {
  baseDelayMs: 2_000,
  maxDelayMs: 10 * 60_000,
  maxAttempts: 20,
} as const;

/**
 * A running job whose worker has not reported back for this long is considered abandoned
 * (crashed or frozen) and may be taken over by another worker.
 */
export const SYNC_JOB_LEASE_MS = 60_000;

function toTarget(publication: {
  inlineMessageId: string | null;
  chatId: number | null;
  messageId: number | null;
}): MessageTarget | null {
  if (publication.inlineMessageId) return { inlineMessageId: publication.inlineMessageId };
  if (publication.chatId !== null && publication.messageId !== null) {
    return { chatId: publication.chatId, messageId: publication.messageId };
  }
  return null;
}

/**
 * Updates every registered instance of a todo list message when the list changes.
 *
 * Guarantees:
 *  - at most one open job per list, and a job is processed by one worker at a time, so the same
 *    Telegram message is never edited concurrently;
 *  - a pass always renders the current state, and if a newer version arrives while Telegram
 *    calls are in flight the job runs again — an older state never overwrites a newer one;
 *  - messages whose text and keyboard did not change are skipped;
 *  - permanent errors deactivate the publication, temporary ones reschedule the job with
 *    exponential backoff (never below Telegram's retry_after).
 */
export class TelegramMessageSyncService {
  constructor(private readonly ctx: AppContext) {}

  /** At process start: jobs left `running` by the previous process become pending again. */
  recoverStaleJobs(): number {
    const now = this.ctx.now();
    return this.ctx.db
      .update(syncJobs)
      .set({ status: 'pending', lockedAt: null, updatedAt: now })
      .where(eq(syncJobs.status, 'running'))
      .returning({ id: syncJobs.id })
      .all().length;
  }

  /**
   * Atomically takes the next due job; null when there is nothing to do.
   * A running job whose lease has expired counts as due: its worker is gone.
   */
  claimDueJob(): SyncJobRow | null {
    const now = this.ctx.now();
    const abandonedBefore = now.getTime() - SYNC_JOB_LEASE_MS;
    return (
      this.ctx.db
        .update(syncJobs)
        .set({ status: 'running', lockedAt: now, updatedAt: now })
        .where(
          sql`${syncJobs.id} = (
                select ${syncJobs.id} from ${syncJobs}
                where (${syncJobs.status} = 'pending' and ${syncJobs.availableAt} <= ${now.getTime()})
                   or (${syncJobs.status} = 'running'
                       and coalesce(${syncJobs.lockedAt}, ${syncJobs.updatedAt}) <= ${abandonedBefore})
                order by ${syncJobs.availableAt}
                limit 1
              ) and ${syncJobs.status} in ('pending', 'running')`,
        )
        .returning()
        .get() ?? null
    );
  }

  /** Syncs the job's list; reruns itself when a newer version arrived during the Telegram calls. */
  async processJob(job: SyncJobRow): Promise<void> {
    let current = job;
    for (;;) {
      await this.syncList(current.todoListId, current.targetVersion, job.id);

      const latest = this.ctx.db.select().from(syncJobs).where(eq(syncJobs.id, job.id)).get();
      // Finished or taken over by another worker in the meantime: nothing left to do here.
      if (!latest || latest.status !== 'running') return;
      if (latest.targetVersion !== current.targetVersion) {
        current = latest;
        continue;
      }

      this.ctx.db
        .update(syncJobs)
        .set({ status: 'done', lockedAt: null, lastError: null, updatedAt: this.ctx.now() })
        .where(and(eq(syncJobs.id, job.id), eq(syncJobs.status, 'running')))
        .run();
      return;
    }
  }

  /** Temporary failure: backoff with exponential growth, respecting Telegram's retry_after. */
  reschedule(job: SyncJobRow, error: TelegramApiError): void {
    const now = this.ctx.now();
    const attempts = job.attempts + 1;
    const lastError = error.description ?? error.message;
    // Only while the job is still this worker's: a finished or taken-over job is left alone.
    const stillOurs = and(eq(syncJobs.id, job.id), eq(syncJobs.status, 'running'));

    if (attempts >= SYNC_RETRY.maxAttempts) {
      const abandoned =
        this.ctx.db
          .update(syncJobs)
          .set({ status: 'failed', attempts, lastError, updatedAt: now })
          .where(stillOurs)
          .returning({ id: syncJobs.id })
          .all().length > 0;
      if (abandoned) {
        this.ctx.logger.error('Sync job abandoned after the maximum number of attempts', {
          jobId: job.id,
          todoListId: job.todoListId,
          attempts,
          lastError,
        });
      }
      return;
    }

    const backoffMs = Math.min(SYNC_RETRY.baseDelayMs * 2 ** (attempts - 1), SYNC_RETRY.maxDelayMs);
    const delayMs = Math.max(backoffMs, (error.retryAfterSec ?? 0) * 1000);
    this.ctx.db
      .update(syncJobs)
      .set({
        status: 'pending',
        attempts,
        lastError,
        lockedAt: null,
        availableAt: new Date(now.getTime() + delayMs),
        updatedAt: now,
      })
      .where(stillOurs)
      .run();
  }

  /** Removes finished jobs older than the given age. */
  pruneFinishedJobs(olderThanMs: number): void {
    const threshold = this.ctx.now().getTime() - olderThanMs;
    this.ctx.db
      .delete(syncJobs)
      .where(
        and(
          inArray(syncJobs.status, ['done', 'failed']),
          sql`${syncJobs.updatedAt} < ${threshold}`,
        ),
      )
      .run();
  }

  /** Timestamp of the next pending job, or null when the queue is empty. */
  nextPendingAt(): Date | null {
    const next = this.ctx.db
      .select({ availableAt: syncJobs.availableAt })
      .from(syncJobs)
      .where(eq(syncJobs.status, 'pending'))
      .orderBy(asc(syncJobs.availableAt))
      .limit(1)
      .get();
    return next?.availableAt ?? null;
  }

  private async syncList(listId: string, targetVersion: number, jobId: string): Promise<void> {
    const publications = this.ctx.db
      .select()
      .from(telegramPublications)
      .where(
        and(eq(telegramPublications.todoListId, listId), eq(telegramPublications.status, 'active')),
      )
      .all();
    if (publications.length === 0) return;
    if (!this.ctx.telegram) {
      throw new TelegramApiError('temporary', 'editMessageText', 'Telegram is not configured');
    }

    let overtaken = false;
    for (const publication of publications) {
      // Never let an older pass overwrite the result of a newer one.
      if ((publication.lastSyncedVersion ?? 0) > targetVersion) continue;

      const target = toTarget(publication);
      if (!target) {
        this.mark(publication, 'inactive', 'publication has no message identifier');
        continue;
      }

      const message = buildPublicationMessage(this.ctx, publication);
      const hash = hashMessage(message.text, message.replyMarkup);
      let edited = false;

      if (publication.lastMessageHash !== hash) {
        try {
          await this.ctx.telegram.editMessageText(target, message.text, message.replyMarkup);
          edited = true;
        } catch (error) {
          const telegramError = classifyTelegramError(error, 'editMessageText');
          // "message is not modified": the message already has exactly this content.
          if (telegramError.kind === 'not_modified') {
            this.mark(
              publication,
              message.isClosing ? 'closed' : 'active',
              undefined,
              hash,
              targetVersion,
            );
            continue;
          }
          if (telegramError.kind === 'permanent') {
            // The message is gone or the bot lost access: stop touching it for good.
            this.mark(publication, 'inactive', telegramError.description);
            this.ctx.logger.warn('Publication deactivated', {
              publicationId: publication.id,
              reason: telegramError.description,
            });
            continue;
          }
          throw telegramError;
        }
      }

      const synced = this.mark(
        publication,
        message.isClosing ? 'closed' : 'active',
        undefined,
        hash,
        targetVersion,
      );
      if (!synced && edited) {
        // Another worker synced a newer version while our edit was in flight, and ours landed
        // last: the message may now show the older state. Forget the remembered content so the
        // next pass sends the current one again, and make sure such a pass happens.
        this.ctx.db
          .update(telegramPublications)
          .set({ lastMessageHash: null })
          .where(eq(telegramPublications.id, publication.id))
          .run();
        overtaken = true;
      }
      this.touch(jobId);
    }

    if (overtaken) {
      const list = this.ctx.db
        .select({ version: todoLists.version })
        .from(todoLists)
        .where(eq(todoLists.id, listId))
        .get();
      if (list) enqueueSyncJob(this.ctx, listId, list.version);
    }
  }

  /**
   * Records the outcome for a publication. The synced version only moves forward: when a newer
   * version was synced meanwhile this pass has been overtaken, nothing is written and false is
   * returned. A failed edit keeps the last successfully synced version and time.
   */
  private mark(
    publication: TelegramPublicationRow,
    status: 'active' | 'inactive' | 'closed',
    lastError?: string,
    messageHash?: string,
    syncedVersion: number = publication.lastSyncedVersion ?? 0,
  ): boolean {
    const now = this.ctx.now();
    return (
      this.ctx.db
        .update(telegramPublications)
        .set({
          status,
          lastSyncedVersion: syncedVersion,
          ...(messageHash ? { lastMessageHash: messageHash } : {}),
          lastError: lastError ?? null,
          lastSyncedAt: lastError ? undefined : now,
          updatedAt: now,
        })
        .where(
          and(
            eq(telegramPublications.id, publication.id),
            sql`coalesce(${telegramPublications.lastSyncedVersion}, 0) <= ${syncedVersion}`,
          ),
        )
        .returning({ id: telegramPublications.id })
        .all().length > 0
    );
  }

  /** Prolongs the job's lease after a Telegram call, however long that call took. */
  private touch(jobId: string): void {
    this.ctx.db
      .update(syncJobs)
      .set({ lockedAt: this.ctx.now() })
      .where(and(eq(syncJobs.id, jobId), eq(syncJobs.status, 'running')))
      .run();
  }
}
