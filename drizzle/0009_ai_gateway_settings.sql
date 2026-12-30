CREATE TABLE `ai_gateway_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`kill_switch_active` integer NOT NULL DEFAULT false,
	`text_model` text NOT NULL DEFAULT '',
	`image_model` text NOT NULL DEFAULT '',
	`provider` text NOT NULL DEFAULT '',
	`base_url` text NOT NULL DEFAULT '',
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `ai_gateway_settings` (`id`, `kill_switch_active`, `text_model`, `image_model`, `provider`, `base_url`, `updated_at`) VALUES ('global', false, '', '', '', '', CAST(strftime('%s', 'now') AS INTEGER) * 1000);
