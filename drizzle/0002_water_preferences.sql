CREATE TABLE `user_water_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`goal_ml` integer,
	`glass_ml` integer DEFAULT 250 NOT NULL,
	`quick_amounts_json` text,
	`reminder_enabled` integer DEFAULT false NOT NULL,
	`reminder_start_hour` integer DEFAULT 8 NOT NULL,
	`reminder_end_hour` integer DEFAULT 22 NOT NULL,
	`reminder_interval_minutes` integer DEFAULT 120 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_water_preferences_user_id_unique` ON `user_water_preferences` (`user_id`);