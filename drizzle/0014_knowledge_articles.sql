CREATE TABLE `knowledge_articles` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title_fa` text NOT NULL,
	`summary_fa` text NOT NULL,
	`category` text NOT NULL,
	`body_fa` text NOT NULL,
	`read_minutes` integer NOT NULL,
	`sort_order` integer NOT NULL DEFAULT (0),
	`status` text NOT NULL DEFAULT ('published'),
	`version` text NOT NULL DEFAULT ('v1'),
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_articles_slug_unique` ON `knowledge_articles` (`slug`);--> statement-breakpoint
CREATE INDEX `knowledge_articles_category_idx` ON `knowledge_articles` (`category`);
