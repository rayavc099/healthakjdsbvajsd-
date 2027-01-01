CREATE TABLE `habits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`preset_key` text,
	`schedule_json` text NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
	`color` text,
	`active` integer NOT NULL DEFAULT 1,
	`sort_order` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `habits_user_title_unique` ON `habits` (`user_id`,`title`);
--> statement-breakpoint
CREATE INDEX `habits_user_active_idx` ON `habits` (`user_id`,`active`);
--> statement-breakpoint
CREATE TABLE `habit_completions` (
	`id` text PRIMARY KEY NOT NULL,
	`habit_id` text NOT NULL,
	`user_id` text NOT NULL,
	`completed_date` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `habit_completions_habit_day_unique` ON `habit_completions` (`habit_id`,`completed_date`);
--> statement-breakpoint
CREATE INDEX `habit_completions_user_date_idx` ON `habit_completions` (`user_id`,`completed_date`);
