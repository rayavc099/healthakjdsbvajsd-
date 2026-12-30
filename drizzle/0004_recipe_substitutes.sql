CREATE TABLE `recipe_substitutes` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`ingredient_name_fa` text NOT NULL,
	`food_item_id` text,
	`name_fa` text NOT NULL,
	`amount_grams` real,
	`note_fa` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_substitutes_recipe_idx` ON `recipe_substitutes` (`recipe_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `recipe_substitutes_food_idx` ON `recipe_substitutes` (`food_item_id`);