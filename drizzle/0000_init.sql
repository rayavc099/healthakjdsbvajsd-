CREATE TABLE `admin_permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`description` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_permissions_key_unique` ON `admin_permissions` (`key`);--> statement-breakpoint
CREATE TABLE `admin_role_permissions` (
	`role_id` text NOT NULL,
	`permission_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`role_id`, `permission_id`),
	FOREIGN KEY (`role_id`) REFERENCES `admin_roles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`permission_id`) REFERENCES `admin_permissions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `admin_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_fa` text NOT NULL,
	`description` text,
	`is_system` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_roles_key_unique` ON `admin_roles` (`key`);--> statement-breakpoint
CREATE TABLE `ai_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text,
	`provider` text,
	`model` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ai_conversations_user_idx` ON `ai_conversations` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `ai_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content_text` text,
	`content_json` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ai_messages_conversation_idx` ON `ai_messages` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ai_usage_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text,
	`feature` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`cost_micro_usd` integer DEFAULT 0 NOT NULL,
	`latency_ms` integer,
	`status` text NOT NULL,
	`error_code` text,
	`request_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_usage_logs_request_id_unique` ON `ai_usage_logs` (`request_id`);--> statement-breakpoint
CREATE INDEX `ai_usage_user_time_idx` ON `ai_usage_logs` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_usage_status_idx` ON `ai_usage_logs` (`status`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`actor_role_key` text,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`before_json` text,
	`after_json` text,
	`ip_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_logs_actor_time_idx` ON `audit_logs` (`actor_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `body_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`measured_at` integer NOT NULL,
	`waist_cm` real,
	`hip_cm` real,
	`neck_cm` real,
	`chest_cm` real,
	`arm_cm` real,
	`thigh_cm` real,
	`calf_cm` real,
	`body_fat_percent` real,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `body_measurements_user_time_idx` ON `body_measurements` (`user_id`,`measured_at`);--> statement-breakpoint
CREATE TABLE `content_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`slug` text NOT NULL,
	`title_fa` text NOT NULL,
	`body_md_fa` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`updated_by_admin_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_pages_key_unique` ON `content_pages` (`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `content_pages_slug_unique` ON `content_pages` (`slug`);--> statement-breakpoint
CREATE TABLE `exercise_media` (
	`id` text PRIMARY KEY NOT NULL,
	`exercise_id` text NOT NULL,
	`media_type` text NOT NULL,
	`url` text NOT NULL,
	`thumbnail_url` text,
	`mime_type` text,
	`duration_seconds` integer,
	`license_note` text NOT NULL,
	`license_source` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `exercise_media_exercise_idx` ON `exercise_media` (`exercise_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`name_fa` text NOT NULL,
	`name_en` text,
	`description_fa` text,
	`category` text NOT NULL,
	`primary_muscle` text NOT NULL,
	`assisting_muscles_json` text,
	`difficulty` text NOT NULL,
	`equipment_json` text,
	`location_type` text DEFAULT 'both' NOT NULL,
	`instructions_fa` text,
	`breathing_fa` text,
	`common_mistakes_fa` text,
	`precautions_fa` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`verified_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `food_aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`food_item_id` text NOT NULL,
	`alias` text NOT NULL,
	`normalized_alias` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `food_aliases_unique` ON `food_aliases` (`food_item_id`,`normalized_alias`);--> statement-breakpoint
CREATE INDEX `food_aliases_normalized_idx` ON `food_aliases` (`normalized_alias`);--> statement-breakpoint
CREATE TABLE `food_items` (
	`id` text PRIMARY KEY NOT NULL,
	`name_fa` text NOT NULL,
	`name_en` text,
	`image_url` text,
	`category` text NOT NULL,
	`preparation_method` text DEFAULT 'raw' NOT NULL,
	`owner_user_id` text,
	`visibility` text DEFAULT 'reference' NOT NULL,
	`verification_status` text DEFAULT 'estimated' NOT NULL,
	`verified_by` text,
	`source_id` text,
	`source_ref` text,
	`source_version` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `food_sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `food_items_category_idx` ON `food_items` (`category`);--> statement-breakpoint
CREATE INDEX `food_items_owner_idx` ON `food_items` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `food_items_name_fa_idx` ON `food_items` (`name_fa`);--> statement-breakpoint
CREATE TABLE `food_nutrients` (
	`id` text PRIMARY KEY NOT NULL,
	`food_item_id` text NOT NULL,
	`nutrient_key` text NOT NULL,
	`amount_per_100g` real NOT NULL,
	`unit` text NOT NULL,
	`source_id` text,
	`source_version` text,
	`confidence` text DEFAULT 'medium' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `food_sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `food_nutrients_food_key_unique` ON `food_nutrients` (`food_item_id`,`nutrient_key`);--> statement-breakpoint
CREATE TABLE `food_portions` (
	`id` text PRIMARY KEY NOT NULL,
	`food_item_id` text NOT NULL,
	`unit` text NOT NULL,
	`label_fa` text NOT NULL,
	`grams_per_unit` real,
	`ml_per_unit` real,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `food_portions_food_unit_unique` ON `food_portions` (`food_item_id`,`unit`);--> statement-breakpoint
CREATE TABLE `food_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_fa` text NOT NULL,
	`name_en` text,
	`license` text,
	`attribution_required` integer DEFAULT false NOT NULL,
	`homepage_url` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `food_sources_key_unique` ON `food_sources` (`key`);--> statement-breakpoint
CREATE TABLE `habit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`habit_id` text NOT NULL,
	`user_id` text NOT NULL,
	`logged_date` text NOT NULL,
	`done` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`habit_id`) REFERENCES `user_habits`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `habit_logs_habit_date_unique` ON `habit_logs` (`habit_id`,`logged_date`);--> statement-breakpoint
CREATE TABLE `meal_log_items` (
	`id` text PRIMARY KEY NOT NULL,
	`meal_log_id` text NOT NULL,
	`food_item_id` text,
	`custom_name_fa` text,
	`quantity` real NOT NULL,
	`unit` text DEFAULT 'g' NOT NULL,
	`amount_grams` real NOT NULL,
	`kcal_snapshot` real NOT NULL,
	`protein_g_snapshot` real DEFAULT 0 NOT NULL,
	`carbs_g_snapshot` real DEFAULT 0 NOT NULL,
	`fat_g_snapshot` real DEFAULT 0 NOT NULL,
	`fiber_g_snapshot` real DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`meal_log_id`) REFERENCES `meal_logs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `meal_log_items_meal_idx` ON `meal_log_items` (`meal_log_id`);--> statement-breakpoint
CREATE TABLE `meal_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`meal_type` text NOT NULL,
	`logged_at` integer NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `meal_logs_user_time_idx` ON `meal_logs` (`user_id`,`logged_at`);--> statement-breakpoint
CREATE TABLE `meal_plan_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`planned_date` text NOT NULL,
	`meal_type` text NOT NULL,
	`recipe_id` text,
	`food_item_id` text,
	`servings` real DEFAULT 1 NOT NULL,
	`kcal_snapshot` real,
	`status` text DEFAULT 'planned' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `meal_plan_user_date_idx` ON `meal_plan_entries` (`user_id`,`planned_date`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`audience` text DEFAULT 'all' NOT NULL,
	`audience_json` text,
	`title_fa` text NOT NULL,
	`body_fa` text NOT NULL,
	`channel` text DEFAULT 'inapp' NOT NULL,
	`scheduled_at` integer,
	`sent_at` integer,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by_admin_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `otp_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`phone` text NOT NULL,
	`code_hash` text NOT NULL,
	`purpose` text DEFAULT 'login' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `otp_phone_created_idx` ON `otp_challenges` (`phone`,`created_at`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subscription_id` text,
	`gateway` text NOT NULL,
	`gateway_ref_code` text,
	`amount_toman` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`paid_at` integer,
	`receipt_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_gateway_ref_code_unique` ON `payments` (`gateway_ref_code`);--> statement-breakpoint
CREATE INDEX `payments_user_time_idx` ON `payments` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `recipe_ingredients` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`food_item_id` text,
	`ingredient_name_fa` text NOT NULL,
	`amount_grams` real,
	`quantity` real,
	`unit` text,
	`notes` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`food_item_id`) REFERENCES `food_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_ingredients_recipe_idx` ON `recipe_ingredients` (`recipe_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `recipe_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`step_order` integer NOT NULL,
	`title_fa` text,
	`body_fa` text NOT NULL,
	`image_url` text,
	`duration_minutes` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_steps_recipe_order_unique` ON `recipe_steps` (`recipe_id`,`step_order`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`title_fa` text NOT NULL,
	`title_en` text,
	`description_fa` text,
	`image_url` text,
	`prep_minutes` integer,
	`cook_minutes` integer,
	`difficulty` text,
	`servings` integer NOT NULL,
	`diet_tags_json` text,
	`allergens_json` text,
	`cost_estimate_toman` integer,
	`status` text DEFAULT 'draft' NOT NULL,
	`source_kind` text DEFAULT 'editorial' NOT NULL,
	`created_by_user_id` text,
	`verified_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `subscription_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name_fa` text NOT NULL,
	`price_monthly_toman` integer,
	`price_yearly_toman` integer,
	`limits_json` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_plans_key_unique` ON `subscription_plans` (`key`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`status` text DEFAULT 'trialing' NOT NULL,
	`started_at` integer NOT NULL,
	`current_period_start` integer NOT NULL,
	`current_period_end` integer NOT NULL,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`provider_subscription_id` text,
	`manual_granted` integer DEFAULT false NOT NULL,
	`granted_by_admin_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `subscription_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `subscriptions_user_idx` ON `subscriptions` (`user_id`,`current_period_end`);--> statement-breakpoint
CREATE TABLE `user_admin_roles` (
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `role_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`role_id`) REFERENCES `admin_roles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `user_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`goal_type` text NOT NULL,
	`target_weight_kg` real,
	`activity_level` text NOT NULL,
	`sessions_per_week` integer,
	`estimated_bmr` real,
	`estimated_tdee` real,
	`goal_kcal` real,
	`formula_version` text DEFAULT 'v1' NOT NULL,
	`effective_from` integer NOT NULL,
	`superseded_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `user_goals_user_effective_idx` ON `user_goals` (`user_id`,`effective_from`);--> statement-breakpoint
CREATE TABLE `user_habits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title_fa` text NOT NULL,
	`icon_key` text,
	`target_per_week` integer,
	`kind` text DEFAULT 'custom' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `user_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`sex_for_formula` text NOT NULL,
	`birth_date` text NOT NULL,
	`height_cm` real NOT NULL,
	`current_weight_kg` real,
	`waist_cm` real,
	`hip_cm` real,
	`neck_cm` real,
	`body_fat_percent` real,
	`activity_level` text NOT NULL,
	`dietary_restrictions_json` text,
	`allergies_json` text,
	`food_preferences_json` text,
	`medical_conditions_note` text,
	`fluid_restriction_ml` integer,
	`consent_health_data_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_profiles_user_id_unique` ON `user_profiles` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`phone` text,
	`email` text,
	`password_hash` text,
	`display_name` text,
	`timezone` text DEFAULT 'Asia/Tehran' NOT NULL,
	`locale` text DEFAULT 'fa' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`suspended_reason` text,
	`deletion_requested_at` integer,
	`deleted_at` integer,
	`last_active_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_phone_unique` ON `users` (`phone`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `water_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`amount_ml` integer NOT NULL,
	`beverage_type` text DEFAULT 'water' NOT NULL,
	`logged_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `water_logs_user_time_idx` ON `water_logs` (`user_id`,`logged_at`);--> statement-breakpoint
CREATE TABLE `weight_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`weight_kg` real NOT NULL,
	`measured_at` integer NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `weight_logs_user_time_idx` ON `weight_logs` (`user_id`,`measured_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `weight_logs_external_unique` ON `weight_logs` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `workout_plan_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_plan_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`week_day_code` text NOT NULL,
	`session_label_fa` text,
	`target_sets` integer,
	`target_reps` integer,
	`target_weight_kg` real,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workout_plan_id`) REFERENCES `workout_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workout_plan_exercises_plan_day_idx` ON `workout_plan_exercises` (`workout_plan_id`,`week_day_code`);--> statement-breakpoint
CREATE TABLE `workout_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`title_fa` text NOT NULL,
	`goal_type` text,
	`level` text,
	`is_template` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `workout_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`workout_plan_id` text,
	`title_fa` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`perceived_exertion` integer,
	`discomfort_note` text,
	`completed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workout_plan_id`) REFERENCES `workout_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workout_sessions_user_time_idx` ON `workout_sessions` (`user_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `workout_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_session_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`set_order` integer NOT NULL,
	`target_reps` integer,
	`target_weight_kg` real,
	`actual_reps` integer,
	`actual_weight_kg` real,
	`rest_seconds` integer,
	`performed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workout_session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workout_sets_session_exercise_order_unique` ON `workout_sets` (`workout_session_id`,`exercise_id`,`set_order`);