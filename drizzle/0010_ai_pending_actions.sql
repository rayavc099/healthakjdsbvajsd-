CREATE TABLE `ai_pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`tool_id` text NOT NULL,
	`args_json` text NOT NULL,
	`status` text NOT NULL DEFAULT 'pending',
	`result_json` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ai_pending_actions_user_idx` ON `ai_pending_actions` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_pending_actions_status_idx` ON `ai_pending_actions` (`status`);
