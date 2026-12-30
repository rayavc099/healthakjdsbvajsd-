CREATE TABLE `meal_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`meal_id` text,
	`mime_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`content` blob NOT NULL,
	`dish_name_fa` text,
	`recipe_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`meal_id`) REFERENCES `meal_logs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `meal_photos_user_idx` ON `meal_photos` (`user_id`);--> statement-breakpoint
CREATE INDEX `meal_photos_meal_idx` ON `meal_photos` (`meal_id`);