import { and, eq } from 'drizzle-orm';
import type { InlineKeyboardMarkup, InlineQueryResultArticle } from 'grammy/types';
import { uuidSchema } from '@todolite/shared';

import type { AppContext } from '../app/context.js';
import { MESSAGES } from '../config/messages.js';
import { withTransaction } from '../db/client.js';
import {
  projects,
  teams,
  telegramPublications,
  telegramShareAttempts,
  todoListShares,
  todoLists,
  type ProjectRow,
  type TeamRow,
  type TelegramPublicationRow,
  type TelegramShareAttemptRow,
  type TodoListRow,
} from '../db/schema.js';
import { decryptToken, newId } from '../utils/crypto.js';
import { findUserById } from '../modules/users/user.service.js';
import { loadListItems } from '../modules/todo-lists/todo-list.service.js';
import { buildListUrl } from './links.js';
import { enqueueSyncJob } from './sync-queue.js';
import {
  CONNECT_CALLBACK_PREFIX,
  TelegramMessageFormatter,
  type ListMessageInput,
} from './telegram-message-formatter.js';

export type RegistrationOutcome =
  /** The message was linked to the list for the first time. */
  | 'registered'
  /** The message was linked before and had been deactivated; it is synced again. */
  | 'reactivated'
  /** The message is already linked and being kept in sync. */
  | 'already_registered'
  /** The button or result does not belong to a usable publication attempt. */
  | 'invalid'
  /** Known attempt, but Telegram supplied no message identifier to register it by. */
  | 'unavailable';

/** Where a published message instance lives. */
export type MessageTarget = { inlineMessageId: string } | { chatId: number; messageId: number };

/** Message of one published instance, rendered from the current state of the list. */
export interface PublicationMessage {
  text: string;
  replyMarkup: InlineKeyboardMarkup | undefined;
  /** True for the terminal "deleted" / "access closed" notices. */
  isClosing: boolean;
}

interface ListState {
  list: TodoListRow;
  project: ProjectRow;
  team: TeamRow;
}

/** A share attempt resolved into the list message it must produce. */
interface AttemptContext {
  resultId: string;
  input: ListMessageInput;
}

function findAttempt(
  ctx: AppContext,
  by: { attemptId: string } | { resultId: string },
): TelegramShareAttemptRow | null {
  const condition =
    'attemptId' in by
      ? eq(telegramShareAttempts.id, by.attemptId)
      : eq(telegramShareAttempts.resultId, by.resultId);
  return ctx.db.select().from(telegramShareAttempts).where(condition).get() ?? null;
}

function findPublication(ctx: AppContext, target: MessageTarget): TelegramPublicationRow | null {
  const condition =
    'inlineMessageId' in target
      ? eq(telegramPublications.inlineMessageId, target.inlineMessageId)
      : and(
          eq(telegramPublications.chatId, target.chatId),
          eq(telegramPublications.messageId, target.messageId),
        );
  return ctx.db.select().from(telegramPublications).where(condition).get() ?? null;
}

/** Null as soon as the list, its project or its team was deleted. */
function loadListState(ctx: AppContext, listId: string): ListState | null {
  const list = ctx.db.select().from(todoLists).where(eq(todoLists.id, listId)).get();
  if (!list || list.deletedAt) return null;
  const project = ctx.db.select().from(projects).where(eq(projects.id, list.projectId)).get();
  if (!project || project.deletedAt) return null;
  const team = ctx.db.select().from(teams).where(eq(teams.id, project.teamId)).get();
  if (!team || team.deletedAt) return null;
  return { list, project, team };
}

function toMessageInput(
  ctx: AppContext,
  state: ListState,
  url: string,
  connectResultId?: string,
): ListMessageInput {
  return {
    listTitle: state.list.title,
    projectTitle: state.project.name,
    items: loadListItems(ctx, state.list.id).map((item) => ({
      title: item.title,
      status: item.status,
    })),
    url,
    connectResultId,
  };
}

/**
 * Message of one published instance. A registered message carries only the «Посмотреть»
 * button: the «Подключить обновления» button has done its job and is removed.
 */
export function buildPublicationMessage(
  ctx: AppContext,
  publication: TelegramPublicationRow,
): PublicationMessage {
  const formatter = new TelegramMessageFormatter();
  const state = loadListState(ctx, publication.todoListId);
  if (!state) return { ...formatter.formatDeleted(), isClosing: true };

  const share = ctx.db
    .select()
    .from(todoListShares)
    .where(eq(todoListShares.id, publication.shareId))
    .get();
  if (!share || share.revokedAt) return { ...formatter.formatAccessRevoked(), isClosing: true };

  const token = decryptToken(share.tokenEncrypted, ctx.config.sessionSecret);
  if (!token) {
    // SESSION_SECRET was rotated: the text stays in sync, the link button cannot be re-created.
    ctx.logger.warn('Share token is not decryptable; updating the message without the link', {
      publicationId: publication.id,
    });
    return {
      text: formatter.formatList(toMessageInput(ctx, state, '')).text,
      replyMarkup: undefined,
      isClosing: false,
    };
  }

  return {
    ...formatter.formatList(toMessageInput(ctx, state, buildListUrl(ctx, token))),
    isClosing: false,
  };
}

/**
 * Resolves a share attempt into the inline result it must produce. Null when the attempt is
 * unknown, expired, requested by another user, or the list is no longer publishable.
 */
function loadAttemptContext(
  ctx: AppContext,
  attempt: TelegramShareAttemptRow | null,
  fromTelegramId: number,
): AttemptContext | null {
  if (!attempt) return null;
  if (attempt.status !== 'prepared' || attempt.expiresAt.getTime() <= ctx.now().getTime())
    return null;

  // Only the user who pressed «Поделиться» may turn the attempt into a message.
  const owner = findUserById(ctx, attempt.createdBy);
  if (!owner || owner.telegramId !== fromTelegramId) return null;

  const share = ctx.db
    .select()
    .from(todoListShares)
    .where(eq(todoListShares.id, attempt.shareId))
    .get();
  if (!share || share.revokedAt) return null;

  const token = decryptToken(share.tokenEncrypted, ctx.config.sessionSecret);
  if (!token) return null;

  const state = loadListState(ctx, share.todoListId);
  if (!state) return null;

  return {
    resultId: attempt.resultId,
    input: toMessageInput(ctx, state, buildListUrl(ctx, token), attempt.resultId),
  };
}

/**
 * Registration of published list messages. Registering an instance never changes any
 * permissions: it only tells the sync worker which message must be kept up to date.
 */
export class TelegramPublicationService {
  private readonly formatter = new TelegramMessageFormatter();

  constructor(private readonly ctx: AppContext) {}

  /** inline_query received after Telegram.WebApp.switchInlineQuery('share_<attemptId>'). */
  async handleInlineQuery(params: {
    inlineQueryId: string;
    query: string;
    fromTelegramId: number;
  }): Promise<void> {
    if (!this.ctx.telegram) return;

    const query = params.query.trim();
    const rawId = query.startsWith(MESSAGES.share.inlineQueryPrefix)
      ? query.slice(MESSAGES.share.inlineQueryPrefix.length).trim()
      : '';
    const attempt = uuidSchema.safeParse(rawId).success
      ? findAttempt(this.ctx, { attemptId: rawId })
      : null;
    const context = loadAttemptContext(this.ctx, attempt, params.fromTelegramId);

    const results: InlineQueryResultArticle[] = context
      ? [this.formatter.toInlineResult(context.resultId, context.input)]
      : [];
    await this.ctx.telegram.answerInlineQuery({ inlineQueryId: params.inlineQueryId, results });
  }

  /** chosen_inline_result: the preferred way to learn inline_message_id — not guaranteed. */
  registerChosenResult(params: {
    resultId: string;
    fromTelegramId: number;
    inlineMessageId?: string;
  }): RegistrationOutcome {
    const attempt = findAttempt(this.ctx, { resultId: params.resultId });
    const owner = attempt ? findUserById(this.ctx, attempt.createdBy) : null;
    // Only the user who pressed «Поделиться» can register the result of their attempt.
    if (!attempt || !owner || owner.telegramId !== params.fromTelegramId) return 'invalid';
    if (!params.inlineMessageId) return 'unavailable';

    return this.registerPublication(attempt, { inlineMessageId: params.inlineMessageId });
  }

  /** callback_query of the «Подключить обновления» button: the fallback registration path. */
  registerByCallback(params: {
    data: string;
    inlineMessageId?: string;
    chatId?: number;
    messageId?: number;
  }): RegistrationOutcome {
    if (!params.data.startsWith(CONNECT_CALLBACK_PREFIX)) return 'invalid';
    const attempt = findAttempt(this.ctx, {
      resultId: params.data.slice(CONNECT_CALLBACK_PREFIX.length),
    });
    if (!attempt) return 'invalid';

    if (params.inlineMessageId) {
      return this.registerPublication(attempt, { inlineMessageId: params.inlineMessageId });
    }
    if (params.chatId !== undefined && params.messageId !== undefined) {
      return this.registerPublication(attempt, {
        chatId: params.chatId,
        messageId: params.messageId,
      });
    }
    return 'unavailable';
  }

  /** Idempotent thanks to the unique indexes on inline_message_id and (chat_id, message_id). */
  private registerPublication(
    attempt: TelegramShareAttemptRow,
    target: MessageTarget,
  ): RegistrationOutcome {
    const outcome = withTransaction(this.ctx.client, () => {
      const share = this.ctx.db
        .select()
        .from(todoListShares)
        .where(eq(todoListShares.id, attempt.shareId))
        .get();
      if (!share) return 'invalid' as const;

      const now = this.ctx.now();
      const existing = findPublication(this.ctx, target);
      if (existing) {
        // A message belongs to exactly one publication: never re-link it to another share.
        if (existing.shareId !== share.id) return 'invalid' as const;
        if (existing.status === 'active') return 'already_registered' as const;

        this.ctx.db
          .update(telegramPublications)
          .set({ status: 'active', lastError: null, updatedAt: now })
          .where(eq(telegramPublications.id, existing.id))
          .run();
        this.scheduleSync(share.todoListId);
        return 'reactivated' as const;
      }

      this.ctx.db
        .insert(telegramPublications)
        .values({
          id: newId(),
          shareId: share.id,
          todoListId: share.todoListId,
          ...target,
          lastSyncedVersion: null,
          lastMessageHash: null,
          status: 'active',
          lastError: null,
          lastSyncedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      this.scheduleSync(share.todoListId);
      return 'registered' as const;
    });

    return outcome;
  }

  /** Brings the message to the current state (and removes the «Подключить обновления» button). */
  private scheduleSync(todoListId: string): void {
    const list = this.ctx.db
      .select({ version: todoLists.version })
      .from(todoLists)
      .where(eq(todoLists.id, todoListId))
      .get();
    if (list) enqueueSyncJob(this.ctx, todoListId, list.version);
  }
}
