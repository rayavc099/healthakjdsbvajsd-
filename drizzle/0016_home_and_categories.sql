CREATE TABLE `home_banners` (
	`id` text PRIMARY KEY NOT NULL,
	`title_fa` text NOT NULL,
	`subtitle_fa` text,
	`image_key` text,
	`link_target` text,
	`status` text NOT NULL DEFAULT 'draft',
	`sort_order` integer NOT NULL DEFAULT 0,
	`updated_by_admin_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `content_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_fa` text NOT NULL,
	`description_fa` text,
	`sort_order` integer NOT NULL DEFAULT 0,
	`is_active` integer NOT NULL DEFAULT true,
	`updated_by_admin_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_categories_key_unique` ON `content_categories`(`key`);
