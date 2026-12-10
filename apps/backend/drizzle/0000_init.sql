CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`color` text NOT NULL,
	`icon` text,
	`position` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `projects_team_id_idx` ON `projects` (`team_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `sync_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`todo_list_id` text NOT NULL,
	`target_version` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`available_at` integer NOT NULL,
	`locked_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`todo_list_id`) REFERENCES `todo_lists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sync_jobs_status_available_idx` ON `sync_jobs` (`status`,`available_at`);--> statement-breakpoint
CREATE INDEX `sync_jobs_todo_list_id_idx` ON `sync_jobs` (`todo_list_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sync_jobs_open_list_idx` ON `sync_jobs` (`todo_list_id`) WHERE "sync_jobs"."status" IN ('pending', 'running');--> statement-breakpoint
CREATE TABLE `team_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_encrypted` text NOT NULL,
	`created_by` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_invitations_token_hash_unique` ON `team_invitations` (`token_hash`);--> statement-breakpoint
CREATE INDEX `team_invitations_team_id_idx` ON `team_invitations` (`team_id`);--> statement-breakpoint
CREATE TABLE `team_members` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`joined_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_members_team_user_idx` ON `team_members` (`team_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `team_members_user_id_idx` ON `team_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_id` text NOT NULL,
	`is_personal` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `teams_owner_id_idx` ON `teams` (`owner_id`);--> statement-breakpoint
CREATE TABLE `telegram_publications` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`todo_list_id` text NOT NULL,
	`inline_message_id` text,
	`chat_id` integer,
	`message_id` integer,
	`last_synced_version` integer,
	`last_message_hash` text,
	`status` text DEFAULT 'active' NOT NULL,
	`last_error` text,
	`last_synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `todo_list_shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`todo_list_id`) REFERENCES `todo_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "telegram_publications_target_check" CHECK("telegram_publications"."inline_message_id" IS NOT NULL OR ("telegram_publications"."chat_id" IS NOT NULL AND "telegram_publications"."message_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_publications_inline_msg_idx` ON `telegram_publications` (`inline_message_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_publications_chat_msg_idx` ON `telegram_publications` (`chat_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `telegram_publications_todo_list_id_idx` ON `telegram_publications` (`todo_list_id`);--> statement-breakpoint
CREATE INDEX `telegram_publications_share_id_idx` ON `telegram_publications` (`share_id`);--> statement-breakpoint
CREATE TABLE `telegram_share_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`result_id` text NOT NULL,
	`prepared_message_id` text,
	`created_by` text NOT NULL,
	`status` text DEFAULT 'prepared' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `todo_list_shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_share_attempts_result_id_unique` ON `telegram_share_attempts` (`result_id`);--> statement-breakpoint
CREATE INDEX `telegram_share_attempts_share_id_idx` ON `telegram_share_attempts` (`share_id`);--> statement-breakpoint
CREATE TABLE `todo_items` (
	`id` text PRIMARY KEY NOT NULL,
	`todo_list_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'default' NOT NULL,
	`position` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`todo_list_id`) REFERENCES `todo_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `todo_items_todo_list_id_idx` ON `todo_items` (`todo_list_id`);--> statement-breakpoint
CREATE TABLE `todo_list_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`todo_list_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_encrypted` text NOT NULL,
	`created_by` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`todo_list_id`) REFERENCES `todo_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `todo_list_shares_token_hash_unique` ON `todo_list_shares` (`token_hash`);--> statement-breakpoint
CREATE INDEX `todo_list_shares_todo_list_id_idx` ON `todo_list_shares` (`todo_list_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `todo_list_shares_active_idx` ON `todo_list_shares` (`todo_list_id`) WHERE "todo_list_shares"."revoked_at" IS NULL;--> statement-breakpoint
CREATE TABLE `todo_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`position` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `todo_lists_project_id_idx` ON `todo_lists` (`project_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`telegram_id` integer NOT NULL,
	`username` text,
	`first_name` text NOT NULL,
	`last_name` text,
	`photo_url` text,
	`language_code` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_active_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_telegram_id_unique` ON `users` (`telegram_id`);