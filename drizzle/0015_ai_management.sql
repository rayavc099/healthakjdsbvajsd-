CREATE TABLE `ai_providers` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_fa` text NOT NULL,
	`name_en` text,
	`base_url` text NOT NULL,
	`needs_api_key` integer NOT NULL DEFAULT true,
	`is_active` integer NOT NULL DEFAULT true,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_providers_key_unique` ON `ai_providers` (`key`);--> statement-breakpoint
CREATE TABLE `ai_models` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`model_key` text NOT NULL,
	`label_fa` text NOT NULL,
	`kind` text NOT NULL,
	`cost_per_million_tokens_micro_usd` integer NOT NULL DEFAULT 0,
	`is_active` integer NOT NULL DEFAULT true,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `ai_providers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_models_provider_key_unique` ON `ai_models` (`provider_id`, `model_key`);--> statement-breakpoint
CREATE TABLE `ai_api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`label_fa` text NOT NULL,
	`masked_key` text NOT NULL,
	`key_hash` text NOT NULL,
	`is_active` integer NOT NULL DEFAULT true,
	`created_by` text NOT NULL,
	`rotated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `ai_providers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ai_plan_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_key` text NOT NULL,
	`daily_cost_cap_micro_usd` integer NOT NULL DEFAULT 0,
	`monthly_cost_cap_micro_usd` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_plan_limits_plan_key_unique` ON `ai_plan_limits` (`plan_key`);--> statement-breakpoint
CREATE TABLE `ai_feature_switches` (
	`id` text PRIMARY KEY NOT NULL,
	`feature` text NOT NULL,
	`enabled` integer NOT NULL DEFAULT true,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_feature_switches_feature_unique` ON `ai_feature_switches` (`feature`);
