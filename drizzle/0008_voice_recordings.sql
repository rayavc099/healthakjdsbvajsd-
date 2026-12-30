CREATE TABLE `voice_recordings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`meal_id` text,
	`mime_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`content` blob NOT NULL,
	`transcript` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`meal_id`) REFERENCES `meal_logs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `voice_recordings_user_idx` ON `voice_recordings` (`user_id`);--> statement-breakpoint
CREATE INDEX `voice_recordings_meal_idx` ON `voice_recordings` (`meal_id`);
