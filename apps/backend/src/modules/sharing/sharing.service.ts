import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  SHARE_ATTEMPT_TTL_MS,
  computeProgress,
  progressFromCounts,
  type PrepareShareResponse,
  type ShareDto,
  type SharedListDto,
} from '@todolite/shared';

import type { AppContext, RequestUser } from '../../app/context.js';
import { MESSAGES } from '../../config/messages.js';
import { withTransaction } from '../../db/client.js';
import {
  projects,
  telegramPublications,
  telegramShareAttempts,
  todoListShares,
  todoLists,
  type TelegramShareAttemptRow,
  type TodoListShareRow,
} from '../../db/schema.js';
import { buildListUrl, requireLinkConfig } from '../../services/links.js';
import { TelegramApiError } from '../../services/telegram-api.js';
import {
  TelegramMessageFormatter,
  type ListMessageInput,
} from '../../services/telegram-message-formatter.js';
import { enqueueSyncJob } from '../../services/sync-queue.js';
import { decryptToken, encryptToken, generateToken, hashToken, newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { isTeamMember, requireListAccess, requireTeamOwner } from '../teams/access.js';
import { loadListItems } from '../todo-lists/todo-list.service.js';

function toShareDto(
  ctx: AppContext,
  row: TodoListShareRow,
  publicationsCount: number,
): ShareDto | null {
  const token = decryptToken(row.tokenEncrypted, ctx.config.sessionSecret);
  if (!token) return null;
  return {
    id: row.id,
    todoListId: row.todoListId,
    url: buildListUrl(ctx, token),
    createdAt: row.createdAt.toISOString(),
    publicationsCount,
  };
}

/** The list's active public link with its token, creating one when missing or unreadable. */
export function getOrCreateShare(
  ctx: AppContext,
  listId: string,
  userId: string,
): { row: TodoListShareRow; token: string } {
  const now = ctx.now();
  const existing = ctx.db
    .select()
    .from(todoListShares)
    .where(and(eq(todoListShares.todoListId, listId), isNull(todoListShares.revokedAt)))
    .get();

  if (existing) {
    const token = decryptToken(existing.tokenEncrypted, ctx.config.sessionSecret);
    if (token) return { row: existing, token };
    // SESSION_SECRET changed: the old link can no longer be re-created, issue a new one.
    ctx.db
      .update(todoListShares)
      .set({ revokedAt: now })
      .where(eq(todoListShares.id, existing.id))
      .run();
  }

  const token = generateToken();
  const row: TodoListShareRow = {
    id: newId(),
    todoListId: listId,
    tokenHash: hashToken(token),
    tokenEncrypted: encryptToken(token, ctx.config.sessionSecret),
    createdBy: userId,
    revokedAt: null,
    createdAt: now,
  };
  ctx.db.insert(todoListShares).values(row).run();
  return { row, token };
}

/** Active public links of the list (at most one) and how many messages use them. */
export function listShares(ctx: AppContext, userId: string, listId: string): ShareDto[] {
  requireListAccess(ctx, listId, userId);

  return ctx.db
    .select({ share: todoListShares, active: sql<number>`count(${telegramPublications.id})` })
    .from(todoListShares)
    .leftJoin(
      telegramPublications,
      and(
        eq(telegramPublications.shareId, todoListShares.id),
        eq(telegramPublications.status, 'active'),
      ),
    )
    .where(and(eq(todoListShares.todoListId, listId), isNull(todoListShares.revokedAt)))
    .all()
    .flatMap((row) => {
      const dto = toShareDto(ctx, row.share, Number(row.active));
      return dto ? [dto] : [];
    });
}

/**
 * Owner-only. The link stops working at once; published messages are replaced with an
 * "access closed" notice by the sync worker. Previously read or copied data cannot be recalled.
 */
export function revokeShare(ctx: AppContext, userId: string, shareId: string): void {
  withTransaction(ctx.client, () => {
    const share = ctx.db.select().from(todoListShares).where(eq(todoListShares.id, shareId)).get();
    if (!share || share.revokedAt) throw errors.notFound('Ссылка не найдена');

    const access = requireListAccess(ctx, share.todoListId, userId);
    requireTeamOwner(ctx, access.team.id, userId);

    ctx.db
      .update(todoListShares)
      .set({ revokedAt: ctx.now() })
      .where(eq(todoListShares.id, shareId))
      .run();
    enqueueSyncJob(ctx, share.todoListId, access.list.version);
  });
}

/**
 * Read-only view for anyone holding the link. The token alone grants access — Telegram chat
 * membership is never consulted. A viewer who is a team member gets `memberListId` so the
 * frontend opens the full list instead.
 */
export function getSharedList(
  ctx: AppContext,
  token: string,
  viewerId: string | null,
): SharedListDto {
  const row = ctx.db
    .select({ share: todoListShares, list: todoLists })
    .from(todoListShares)
    .innerJoin(todoLists, eq(todoLists.id, todoListShares.todoListId))
    .where(eq(todoListShares.tokenHash, hashToken(token)))
    .get();

  if (!row) throw errors.notFound('Ссылка недействительна');

  const closed = (mode: 'revoked' | 'deleted'): SharedListDto => ({
    mode,
    list: null,
    items: [],
    progress: progressFromCounts(0, 0),
    memberListId: null,
  });
  // Deleting a list revokes its link as well: "deleted" is the more accurate answer then.
  if (row.list.deletedAt) return closed('deleted');
  if (row.share.revokedAt) return closed('revoked');

  const project = ctx.db.select().from(projects).where(eq(projects.id, row.list.projectId)).get();
  if (!project || project.deletedAt) return closed('deleted');

  const items = loadListItems(ctx, row.list.id).map((item) => ({
    title: item.title,
    status: item.status,
  }));

  return {
    mode: 'active',
    list: { title: row.list.title, projectTitle: project.name },
    items,
    progress: computeProgress(items.map((item) => item.status)),
    memberListId:
      viewerId !== null && isTeamMember(ctx, project.teamId, viewerId) ? row.list.id : null,
  };
}

/**
 * Prepares a publication: makes sure the list has a public link, records a share attempt with
 * a unique result id and asks Telegram to store the message for Telegram.WebApp.shareMessage.
 *
 * When the prepared message is unavailable (older client, user unknown to the bot), the
 * response still contains everything needed for the fallback flow via
 * Telegram.WebApp.switchInlineQuery(fallbackQuery).
 */
export async function prepareShare(
  ctx: AppContext,
  user: RequestUser,
  listId: string,
): Promise<PrepareShareResponse> {
  if (!ctx.telegram) throw errors.telegramNotConfigured();
  requireLinkConfig(ctx);

  const prepared = withTransaction(ctx.client, () => {
    const access = requireListAccess(ctx, listId, user.id);
    const share = getOrCreateShare(ctx, listId, user.id);
    const now = ctx.now();

    const attempt: TelegramShareAttemptRow = {
      id: newId(),
      shareId: share.row.id,
      resultId: newId(),
      preparedMessageId: null,
      createdBy: user.id,
      status: 'prepared',
      expiresAt: new Date(now.getTime() + SHARE_ATTEMPT_TTL_MS),
      createdAt: now,
    };
    ctx.db.insert(telegramShareAttempts).values(attempt).run();

    const activePublications = ctx.db
      .select({ id: telegramPublications.id })
      .from(telegramPublications)
      .where(
        and(
          eq(telegramPublications.shareId, share.row.id),
          eq(telegramPublications.status, 'active'),
        ),
      )
      .all().length;

    const shareDto = toShareDto(ctx, share.row, activePublications);
    if (!shareDto) throw errors.internal('Не удалось создать ссылку на список');

    const input: ListMessageInput = {
      listTitle: access.list.title,
      projectTitle: access.project.name,
      items: loadListItems(ctx, listId).map((item) => ({ title: item.title, status: item.status })),
      url: shareDto.url,
      connectResultId: attempt.resultId,
    };

    return { attempt, shareDto, input };
  });

  let preparedMessageId: string | null = null;
  let preparedMessageExpiresAt: string | null = null;

  try {
    const result = new TelegramMessageFormatter().toInlineResult(
      prepared.attempt.resultId,
      prepared.input,
    );
    const saved = await ctx.telegram.savePreparedInlineMessage({
      userId: user.telegramId,
      result,
    });
    preparedMessageId = saved.id;
    preparedMessageExpiresAt = new Date(saved.expiration_date * 1000).toISOString();

    const expiresAt = new Date(
      Math.min(saved.expiration_date * 1000, prepared.attempt.expiresAt.getTime()),
    );
    ctx.db
      .update(telegramShareAttempts)
      .set({ preparedMessageId, expiresAt })
      .where(eq(telegramShareAttempts.id, prepared.attempt.id))
      .run();
  } catch (error) {
    if (error instanceof TelegramApiError && error.method === 'formatList') {
      throw errors.validationError('Сообщение слишком длинное для Telegram');
    }
    // Not fatal: the inline-query flow below does not need a prepared message.
    ctx.logger.warn('savePreparedInlineMessage failed, falling back to switchInlineQuery', {
      error,
      listId,
    });
  }

  return {
    share: prepared.shareDto,
    resultId: prepared.attempt.resultId,
    preparedMessageId,
    preparedMessageExpiresAt,
    fallbackQuery: `${MESSAGES.share.inlineQueryPrefix}${prepared.attempt.id}`,
  };
}
