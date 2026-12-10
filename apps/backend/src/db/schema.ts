import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { LOCALES, TEAM_ROLES, TODO_STATUSES } from '@todolite/shared';

/**
 * SQLite schema. Conventions:
 *  - UUID primary keys (TEXT), UTC timestamps as INTEGER milliseconds,
 *  - every foreign key is indexed, WAL mode and PRAGMA foreign_keys are enabled by the client.
 */

const uuid = (name: string) => text(name).primaryKey();
const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull();
const nullableTimestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const users = sqliteTable('users', {
  id: uuid('id'),
  // Telegram ids have at most 52 significant bits: always a safe integer.
  telegramId: integer('telegram_id').notNull().unique(),
  username: text('username'),
  firstName: text('first_name').notNull(),
  lastName: text('last_name'),
  photoUrl: text('photo_url'),
  languageCode: text('language_code'),
  // Interface language chosen in the settings; null — not chosen. Unlike language_code, it is
  // the user's own decision and is never overwritten by a Telegram login.
  locale: text('locale', { enum: LOCALES }),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
  lastActiveAt: timestamp('last_active_at'),
});

export const teams = sqliteTable(
  'teams',
  {
    id: uuid('id'),
    name: text('name').notNull(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** The personal workspace created automatically on first login. */
    isPersonal: integer('is_personal', { mode: 'boolean' }).notNull().default(false),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
    /**
     * Teams, projects and lists are soft-deleted: their rows are needed to update previously
     * published Telegram messages until the corresponding sync jobs complete.
     */
    deletedAt: nullableTimestamp('deleted_at'),
  },
  (t) => [index('teams_owner_id_idx').on(t.ownerId)],
);

export const teamMembers = sqliteTable(
  'team_members',
  {
    id: uuid('id'),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: TEAM_ROLES }).notNull(),
    joinedAt: timestamp('joined_at'),
  },
  (t) => [
    uniqueIndex('team_members_team_user_idx').on(t.teamId, t.userId),
    index('team_members_user_id_idx').on(t.userId),
  ],
);

export const teamInvitations = sqliteTable(
  'team_invitations',
  {
    id: uuid('id'),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** AES-256-GCM of the token: the owner can copy the link again later. */
    tokenEncrypted: text('token_encrypted').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at'),
    revokedAt: nullableTimestamp('revoked_at'),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('team_invitations_team_id_idx').on(t.teamId)],
);

export const projects = sqliteTable(
  'projects',
  {
    id: uuid('id'),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    color: text('color').notNull(),
    icon: text('icon'),
    position: integer('position').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
    deletedAt: nullableTimestamp('deleted_at'),
  },
  (t) => [index('projects_team_id_idx').on(t.teamId)],
);

export const todoLists = sqliteTable(
  'todo_lists',
  {
    id: uuid('id'),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    position: integer('position').notNull(),
    /** Optimistic-concurrency version: incremented on every content change. */
    version: integer('version').notNull().default(1),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
    deletedAt: nullableTimestamp('deleted_at'),
  },
  (t) => [index('todo_lists_project_id_idx').on(t.projectId)],
);

export const todoItems = sqliteTable(
  'todo_items',
  {
    id: uuid('id'),
    todoListId: text('todo_list_id')
      .notNull()
      .references(() => todoLists.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    status: text('status', { enum: TODO_STATUSES }).notNull().default('default'),
    position: integer('position').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
    /** Set when the status becomes `done`, reset to NULL when it leaves `done`. */
    completedAt: nullableTimestamp('completed_at'),
  },
  (t) => [index('todo_items_todo_list_id_idx').on(t.todoListId)],
);

export const todoListShares = sqliteTable(
  'todo_list_shares',
  {
    id: uuid('id'),
    todoListId: text('todo_list_id')
      .notNull()
      .references(() => todoLists.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    tokenEncrypted: text('token_encrypted').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    revokedAt: nullableTimestamp('revoked_at'),
    createdAt: timestamp('created_at'),
  },
  (t) => [
    index('todo_list_shares_todo_list_id_idx').on(t.todoListId),
    // One active public link per list.
    uniqueIndex('todo_list_shares_active_idx')
      .on(t.todoListId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const SHARE_ATTEMPT_STATUSES = ['prepared', 'consumed', 'expired'] as const;
export type ShareAttemptStatus = (typeof SHARE_ATTEMPT_STATUSES)[number];

/** A prepared inline message (or inline-query reference) that may become a publication. */
export const telegramShareAttempts = sqliteTable(
  'telegram_share_attempts',
  {
    id: uuid('id'),
    shareId: text('share_id')
      .notNull()
      .references(() => todoListShares.id, { onDelete: 'cascade' }),
    /** InlineQueryResult id: chosen_inline_result and callback_data refer to it. */
    resultId: text('result_id').notNull().unique(),
    preparedMessageId: text('prepared_message_id'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: SHARE_ATTEMPT_STATUSES }).notNull().default('prepared'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at'),
  },
  (t) => [index('telegram_share_attempts_share_id_idx').on(t.shareId)],
);

export const PUBLICATION_STATUSES = ['active', 'inactive', 'closed'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

/** One published instance of a todo list message that the bot can edit. */
export const telegramPublications = sqliteTable(
  'telegram_publications',
  {
    id: uuid('id'),
    shareId: text('share_id')
      .notNull()
      .references(() => todoListShares.id, { onDelete: 'cascade' }),
    todoListId: text('todo_list_id')
      .notNull()
      .references(() => todoLists.id, { onDelete: 'cascade' }),
    /** Identifier of a message sent via inline mode. */
    inlineMessageId: text('inline_message_id'),
    /** Identifier of a message sent by the bot directly. */
    chatId: integer('chat_id'),
    messageId: integer('message_id'),
    lastSyncedVersion: integer('last_synced_version'),
    lastMessageHash: text('last_message_hash'),
    /**
     * active   — editable, kept in sync;
     * inactive — Telegram refused permanently (message deleted, bot blocked, …);
     * closed   — the final "deleted / access revoked" notice was delivered.
     */
    status: text('status', { enum: PUBLICATION_STATUSES }).notNull().default('active'),
    lastError: text('last_error'),
    lastSyncedAt: nullableTimestamp('last_synced_at'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [
    uniqueIndex('telegram_publications_inline_msg_idx').on(t.inlineMessageId),
    uniqueIndex('telegram_publications_chat_msg_idx').on(t.chatId, t.messageId),
    index('telegram_publications_todo_list_id_idx').on(t.todoListId),
    index('telegram_publications_share_id_idx').on(t.shareId),
    check(
      'telegram_publications_target_check',
      sql`${t.inlineMessageId} IS NOT NULL OR (${t.chatId} IS NOT NULL AND ${t.messageId} IS NOT NULL)`,
    ),
  ],
);

export const SYNC_JOB_STATUSES = ['pending', 'running', 'done', 'failed'] as const;
export type SyncJobStatus = (typeof SYNC_JOB_STATUSES)[number];

/** SQLite-backed outbox of Telegram message sync jobs. */
export const syncJobs = sqliteTable(
  'sync_jobs',
  {
    id: uuid('id'),
    todoListId: text('todo_list_id')
      .notNull()
      .references(() => todoLists.id, { onDelete: 'cascade' }),
    targetVersion: integer('target_version').notNull(),
    status: text('status', { enum: SYNC_JOB_STATUSES }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    availableAt: timestamp('available_at'),
    lockedAt: nullableTimestamp('locked_at'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
  },
  (t) => [
    index('sync_jobs_status_available_idx').on(t.status, t.availableAt),
    index('sync_jobs_todo_list_id_idx').on(t.todoListId),
    // At most one open job per list: no two syncs of the same list (and its messages) overlap.
    uniqueIndex('sync_jobs_open_list_idx')
      .on(t.todoListId)
      .where(sql`${t.status} IN ('pending', 'running')`),
  ],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: uuid('id'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 of the cookie value: the open token exists only in the user's cookie. */
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at'),
    expiresAt: timestamp('expires_at'),
    lastSeenAt: timestamp('last_seen_at'),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type TeamRow = typeof teams.$inferSelect;
export type TeamMemberRow = typeof teamMembers.$inferSelect;
export type TeamInvitationRow = typeof teamInvitations.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type TodoListRow = typeof todoLists.$inferSelect;
export type TodoItemRow = typeof todoItems.$inferSelect;
export type TodoListShareRow = typeof todoListShares.$inferSelect;
export type TelegramShareAttemptRow = typeof telegramShareAttempts.$inferSelect;
export type TelegramPublicationRow = typeof telegramPublications.$inferSelect;
export type SyncJobRow = typeof syncJobs.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
