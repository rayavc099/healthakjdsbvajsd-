CREATE TABLE `shopping_list_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`start_date` text NOT NULL,
	`food_item_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shopping_list_check_unique` ON `shopping_list_checks` (`user_id`,`start_date`,`food_item_id`);--> statement-breakpoint
CREATE INDEX `shopping_list_check_user_week_idx` ON `shopping_list_checks` (`user_id`,`start_date`);--> statement-breakpoint
CREATE TABLE `user_pantry_items` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`food_item_id` text NOT NULL,
	`amount_grams` real DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_pantry_user_food_unique` ON `user_pantry_items` (`user_id`,`food_item_id`);--> statement-breakpoint
CREATE INDEX `user_pantry_user_idx` ON `user_pantry_items` (`user_id`);