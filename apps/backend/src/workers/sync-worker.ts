import type { AppContext } from '../app/context.js';
import { TelegramMessageSyncService } from '../services/telegram-message-sync-service.js';
import { classifyTelegramError, TelegramApiError } from '../services/telegram-api.js';

/** Finished sync jobs are kept for a day before being pruned. */
const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000;
const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Background worker of the SQLite outbox. Processes jobs strictly one at a time: bun:sqlite is
 * synchronous, so database steps never interleave; only the awaited Telegram calls yield.
 *
 * A Telegram failure never rolls back an already saved todo change — the change stays in the
 * database and the job is retried.
 */
export class SyncWorker {
  private readonly sync: TelegramMessageSyncService;
  private running = false;
  private stopRequested = false;
  /** Ends the current sleep early; null while the loop is not sleeping. */
  private wake: (() => void) | null = null;
  private loopPromise: Promise<void> | null = null;
  private lastMaintenanceAt = 0;

  constructor(
    private readonly ctx: AppContext,
    private readonly options: { pollMs?: number } = {},
  ) {
    this.sync = new TelegramMessageSyncService(ctx);
  }

  private get pollMs(): number {
    return this.options.pollMs ?? 1000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopRequested = false;

    const recovered = this.sync.recoverStaleJobs();
    if (recovered > 0) {
      this.ctx.logger.info('Recovered sync jobs interrupted by a restart', { count: recovered });
    }
    this.loopPromise = this.loop();
  }

  /** Asks the loop to look for work immediately (called after every content change). */
  kick(): void {
    this.wake?.();
  }

  /** Stops the loop and waits for the job that is currently being processed. */
  async stop(): Promise<void> {
    this.stopRequested = true;
    this.running = false;
    this.kick();
    await this.loopPromise;
    this.loopPromise = null;
  }

  /**
   * Processes every due job once. Also the entry point of tests: without `start()` it drains
   * the queue and returns.
   */
  async runOnce(): Promise<number> {
    let processed = 0;
    for (let job = this.sync.claimDueJob(); job; job = this.sync.claimDueJob()) {
      try {
        await this.sync.processJob(job);
      } catch (error) {
        const telegramError =
          error instanceof TelegramApiError ? error : classifyTelegramError(error, 'processJob');
        this.ctx.logger.warn('Sync job postponed', {
          jobId: job.id,
          todoListId: job.todoListId,
          reason: telegramError.message,
        });
        this.sync.reschedule(job, telegramError);
      }
      processed += 1;
      // Graceful shutdown: finish the job at hand, leave the rest for the next start.
      if (this.stopRequested) break;
    }
    return processed;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        if ((await this.runOnce()) > 0) continue;
      } catch (error) {
        this.ctx.logger.error('Sync worker iteration failed', { error });
      }
      if (!this.running) break;
      await this.maintenance();
      await this.waitForWork();
    }
  }

  private async maintenance(): Promise<void> {
    const now = this.ctx.now().getTime();
    if (now - this.lastMaintenanceAt < MAINTENANCE_INTERVAL_MS) return;
    this.lastMaintenanceAt = now;
    try {
      this.sync.pruneFinishedJobs(PRUNE_AFTER_MS);
    } catch (error) {
      this.ctx.logger.warn('Sync job pruning failed', { error });
    }
  }

  /** Sleeps until kicked, until the next job is due, or until the periodic poll. */
  private waitForWork(): Promise<void> {
    // The stop signal may have arrived while the previous awaits were settling.
    if (!this.running) return Promise.resolve();

    const nextAt = this.sync.nextPendingAt();
    const untilDue = nextAt
      ? Math.max(0, nextAt.getTime() - this.ctx.now().getTime())
      : this.pollMs;
    const waitMs = Math.min(untilDue, this.pollMs);
    if (waitMs <= 0) return Promise.resolve();

    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(finish, waitMs);
      // Keep the timer from keeping the process alive on shutdown.
      (timer as { unref?: () => void }).unref?.();
      this.wake = finish;
    });
  }
}
