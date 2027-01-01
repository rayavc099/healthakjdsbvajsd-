CREATE TABLE `photo_journal_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`image_mime` text NOT NULL,
	`image_bytes` blob NOT NULL,
	`image_byte_size` integer NOT NULL,
	`caption` text,
	`weight_kg` real,
	`date` text NOT NULL,
	`ai_training_consent` integer NOT NULL DEFAULT false,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `photo_journal_entries_user_date_idx` ON `photo_journal_entries` (`user_id`, `date`);--> statement-breakpoint
CREATE INDEX `photo_journal_entries_user_idx` ON `photo_journal_entries` (`user_id`);
