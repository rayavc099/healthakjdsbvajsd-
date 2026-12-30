CREATE TABLE `user_food_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`food_item_id` text NOT NULL,
	`unit` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_food_preferences_unique` ON `user_food_preferences` (`user_id`,`food_item_id`);--> statement-breakpoint
ALTER TABLE `food_aliases` ADD `search_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `food_aliases_search_idx` ON `food_aliases` (`search_key`);--> statement-breakpoint
ALTER TABLE `food_items` ADD `search_key` text DEFAULT '' NOT NULL;