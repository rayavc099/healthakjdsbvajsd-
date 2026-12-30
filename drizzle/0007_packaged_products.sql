CREATE TABLE `packaged_products` (
	`id` text PRIMARY KEY NOT NULL,
	`food_item_id` text NOT NULL,
	`barcode` text NOT NULL,
	`brand_fa` text,
	`product_name_fa` text,
	`package_size_g` real,
	`allergens_json` text,
	`source_id` text,
	`source_ref` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `food_sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `packaged_products_barcode_unique` ON `packaged_products` (`barcode`);--> statement-breakpoint
CREATE INDEX `packaged_products_food_idx` ON `packaged_products` (`food_item_id`);