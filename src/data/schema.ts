/**
 * Database schema — source of truth for the data layer (P0-T06).
 *
 * Maps spec section 14.4 (27 core tables) + clearly-marked auxiliary tables
 * needed by later phases (plans catalog, habits, notifications, OTP, i18n CMS).
 * Dialect today: SQLite (dev/preview). Designed to migrate to PostgreSQL:
 * only standard column types are used; flexible lists are TEXT (serialized)
 * instead of arrays/Json so the same model works on Postgres unchanged.
 *
 * Conventions (spec 14.5):
 * - Every weighted value carries an explicit unit in its column name (…Kg, …Cm, …G, …Ml).
 * - Timestamps are stored UTC (integer ms); the user's timezone lives on `users`.
 * - Nutrition data always carries source + source version (food_nutrients/food_items).
 * - User-created foods are separated from reference foods (food_items.ownerUserId).
 * - Health data, public data and payment data are separate tables
 *   (user_profiles/body_measurements vs payments) with role-gated access in code.
 * - Account deletion is soft (users.deletedAt) + hard-purge job defined in P1/P8.
 */
import { blob, integer, real, sqliteTable, text, uniqueIndex, index, primaryKey } from "drizzle-orm/sqlite-core";

const id = () => text("id").primaryKey();
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());
const updatedAt = () => integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

/* ------------------------------------------------------------------ users */

export const users = sqliteTable("users", {
  id: id(),
  phone: text("phone").unique(), // E.164 e.g. +98912… (OTP login, Iran-first)
  email: text("email").unique(),
  passwordHash: text("password_hash"), // only for email login; OTP users may have null
  displayName: text("display_name"),
  timezone: text("timezone").notNull().default("Asia/Tehran"),
  locale: text("locale").notNull().default("fa"),
  status: text("status").notNull().default("active"), // active | suspended | deleted
  suspendedReason: text("suspended_reason"),
  deletionRequestedAt: integer("deletion_requested_at", { mode: "timestamp_ms" }),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  lastActiveAt: integer("last_active_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const otpChallenges = sqliteTable("otp_challenges", {
  id: id(),
  phone: text("phone").notNull(),
  codeHash: text("code_hash").notNull(), // never store the plain code
  purpose: text("purpose").notNull().default("login"), // login | register
  attempts: integer("attempts").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  consumedAt: integer("consumed_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [index("otp_phone_created_idx").on(t.phone, t.createdAt)]);

/** Sensitive health profile (spec 4.1). Access: owner + authorized roles only, audited. */
export const userProfiles = sqliteTable("user_profiles", {
  id: id(),
  userId: text("user_id").notNull().unique().references(() => users.id),
  sexForFormula: text("sex_for_formula").notNull(), // male | female
  birthDate: text("birth_date").notNull(), // YYYY-MM-DD as entered (Jalali-aware UI converts)
  heightCm: real("height_cm").notNull(),
  currentWeightKg: real("current_weight_kg"),
  waistCm: real("waist_cm"),
  hipCm: real("hip_cm"),
  neckCm: real("neck_cm"),
  bodyFatPercent: real("body_fat_percent"), // only with a credible measurement
  activityLevel: text("activity_level").notNull(), // sedentary|light|moderate|active|very_active
  dietaryRestrictionsJson: text("dietary_restrictions_json"), // serialized string[]
  allergiesJson: text("allergies_json"),
  foodPreferencesJson: text("food_preferences_json"),
  /** Self-declared medical notes, only with explicit consent. Sensitive. */
  medicalConditionsNote: text("medical_conditions_note"),
  fluidRestrictionMl: integer("fluid_restriction_ml"), // if user declares a fluid limit, water goal is manual
  consentHealthDataAt: integer("consent_health_data_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Goal history: a new row per change (traceable, spec 14.5), never silent overwrite. */
export const userGoals = sqliteTable("user_goals", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  goalType: text("goal_type").notNull(), // lose | maintain | gain | muscle
  targetWeightKg: real("target_weight_kg"),
  activityLevel: text("activity_level").notNull(),
  sessionsPerWeek: integer("sessions_per_week"),
  /** Engine snapshot at creation time (reproducibility of past advice). */
  estimatedBmr: real("estimated_bmr"),
  estimatedTdee: real("estimated_tdee"),
  goalKcal: real("goal_kcal"),
  formulaVersion: text("formula_version").notNull().default("v1"),
  effectiveFrom: integer("effective_from", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  supersededAt: integer("superseded_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [index("user_goals_user_effective_idx").on(t.userId, t.effectiveFrom)]);

export const bodyMeasurements = sqliteTable("body_measurements", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  measuredAt: integer("measured_at", { mode: "timestamp_ms" }).notNull(),
  waistCm: real("waist_cm"),
  hipCm: real("hip_cm"),
  neckCm: real("neck_cm"),
  chestCm: real("chest_cm"),
  armCm: real("arm_cm"),
  thighCm: real("thigh_cm"),
  calfCm: real("calf_cm"),
  bodyFatPercent: real("body_fat_percent"),
  notes: text("notes"),
  createdAt: createdAt(),
}, (t) => [index("body_measurements_user_time_idx").on(t.userId, t.measuredAt)]);

export const weightLogs = sqliteTable("weight_logs", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  weightKg: real("weight_kg").notNull(),
  measuredAt: integer("measured_at", { mode: "timestamp_ms" }).notNull(),
  source: text("source").notNull().default("manual"), // manual | device | healthkit | healthconnect
  externalId: text("external_id"),
  createdAt: createdAt(),
}, (t) => [
  index("weight_logs_user_time_idx").on(t.userId, t.measuredAt),
  uniqueIndex("weight_logs_external_unique").on(t.source, t.externalId),
]);

/* ------------------------------------------------------------------- food */

export const foodSources = sqliteTable("food_sources", {
  id: id(),
  key: text("key").notNull().unique(), // usda | openfoodfacts | internal_ir | user
  nameFa: text("name_fa").notNull(),
  nameEn: text("name_en"),
  license: text("license"), // e.g. CC0 for USDA reference data
  attributionRequired: integer("attribution_required", { mode: "boolean" }).notNull().default(false),
  homepageUrl: text("homepage_url"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
});

export const foodItems = sqliteTable("food_items", {
  id: id(),
  nameFa: text("name_fa").notNull(),
  nameEn: text("name_en"),
  /** Compact normalized name for Persian search (ZWNJ/space insensitive). */
  searchKey: text("search_key").notNull().default(""),
  imageUrl: text("image_url"),
  category: text("category").notNull(), // grain | meat | dairy | legume | vegetable | fruit | nut | oil | drink | prepared | restaurant | iranian | packaged | supplement
  preparationMethod: text("preparation_method").notNull().default("raw"), // raw | cooked | fried | grilled | baked | boiled …
  /** null = reference food; set = user's private/custom food (spec 14.5 separation). */
  ownerUserId: text("owner_user_id").references(() => users.id),
  visibility: text("visibility").notNull().default("reference"), // reference | user_private
  verificationStatus: text("verification_status").notNull().default("estimated"), // verified | estimated | user_created
  verifiedBy: text("verified_by"), // admin user id / role key of the verifier
  sourceId: text("source_id").references(() => foodSources.id),
  sourceRef: text("source_ref"), // external id (e.g. USDA FDC id / barcode)
  sourceVersion: text("source_version"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("food_items_category_idx").on(t.category),
  index("food_items_owner_idx").on(t.ownerUserId),
  index("food_items_name_fa_idx").on(t.nameFa),
]);

export const foodAliases = sqliteTable("food_aliases", {
  id: id(),
  foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull(), // trimmed, ZWNJ-normalized (fa search)
  /** Compact key (no spaces) for fast LIKE matching; see faSearchKey(). */
  searchKey: text("search_key").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("food_aliases_unique").on(t.foodItemId, t.normalizedAlias),
  index("food_aliases_normalized_idx").on(t.normalizedAlias),
  index("food_aliases_search_idx").on(t.searchKey),
]);

/** One row per nutrient per food. Basis is ALWAYS per 100 g (spec 5.3). */
export const foodNutrients = sqliteTable("food_nutrients", {
  id: id(),
  foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
  nutrientKey: text("nutrient_key").notNull(), // energy_kcal | protein_g | carbs_g | fat_g | fiber_g | sugar_g | saturated_fat_g | sodium_mg | potassium_mg | calcium_mg | iron_mg | vitamin_c_mg | vitamin_d_mcg | vitamin_b12_mcg | folate_mcg …
  amountPer100g: real("amount_per_100g").notNull(),
  unit: text("unit").notNull(),
  sourceId: text("source_id").references(() => foodSources.id),
  sourceVersion: text("source_version"),
  confidence: text("confidence").notNull().default("medium"), // high | medium | low
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("food_nutrients_food_key_unique").on(t.foodItemId, t.nutrientKey)]);

/** Grams-per-unit definitions per food (spec 5.4). Density is per-food, never global. */
export const foodPortions = sqliteTable("food_portions", {
  id: id(),
  foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
  unit: text("unit").notNull(), // cup | tbsp | tsp | ml | piece | slice | palm | scoop | serving
  labelFa: text("label_fa").notNull(), // لیوان | قاشق غذاخوری | …
  gramsPerUnit: real("grams_per_unit"), // null when the unit is volume-only for this food
  mlPerUnit: real("ml_per_unit"),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("food_portions_food_unit_unique").on(t.foodItemId, t.unit)]);

/**
 * User's chosen unit for a food (P1-T04: «واحد انتخابی کاربر»).
 * The unit MUST be one of the food's own portions — units are per-food
 * (spec 5.4), so the API validates it against food_portions before saving.
 */
export const userFoodPreferences = sqliteTable("user_food_preferences", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
  unit: text("unit").notNull(), // cup | tbsp | tsp | ml | piece | slice | palm | scoop | serving | g
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("user_food_preferences_unique").on(t.userId, t.foodItemId),
]);

/**
 * A packaged product and its barcode (P2-T06 — «بارکد»).
 *
 * The nutrition itself lives in `food_items` + `food_nutrients` (per 100 g)
 * and `food_portions` (the food's own units) — a product row never carries
 * a number of its own, so the label can never drift from the reference
 * database.
 *
 * The ALLERGENS live here, on the product, because the label is the
 * product's: two bars of chocolate can share one nutrition row and still
 * declare different allergens. The keys come from the SHARED vocabulary in
 * `src/lib/allergens.ts` — the same nine the recipes use — so a product
 * and a recipe warn with the same word.
 *
 * A product may have more than one barcode (EAN-13 and UPC-A of the same
 * product), so the barcode is unique but the food item is not.
 */
export const packagedProducts = sqliteTable(
  "packaged_products",
  {
    id: id(),
    /** The food this product is — its nutrients and portions are the label's. */
    foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
    /** The digits only — no spaces, no country prefix. */
    barcode: text("barcode").notNull(),
    /** The brand on the pack, in Persian. */
    brandFa: text("brand_fa"),
    /** The product's own name on the pack (may differ from the food's name). */
    productNameFa: text("product_name_fa"),
    /** The whole package's weight in grams — the «یک بسته» amount. */
    packageSizeG: real("package_size_g"),
    /**
     * The allergens the product's own label declares —
     * ["gluten","dairy",…]. Empty means the label declared none; it never
     * means the product is safe.
     */
    allergensJson: text("allergens_json"),
    /** Where the product came from — Open Food Facts, or our own team. */
    sourceId: text("source_id").references(() => foodSources.id),
    /** The source's own id for this product (the OFF product id). */
    sourceRef: text("source_ref"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("packaged_products_barcode_unique").on(t.barcode),
    index("packaged_products_food_idx").on(t.foodItemId),
  ],
);

export const mealLogs = sqliteTable("meal_logs", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  mealType: text("meal_type").notNull(), // breakfast|morning_snack|lunch|afternoon_snack|dinner|other
  loggedAt: integer("logged_at", { mode: "timestamp_ms" }).notNull(),
  source: text("source").notNull().default("manual"), // manual|photo|barcode|voice|recipe|restaurant|ai
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("meal_logs_user_time_idx").on(t.userId, t.loggedAt)]);

/** Snapshot columns freeze the computed values at log time (food edits never rewrite history). */
export const mealLogItems = sqliteTable("meal_log_items", {
  id: id(),
  mealLogId: text("meal_log_id").notNull().references(() => mealLogs.id),
  foodItemId: text("food_item_id").references(() => foodItems.id),
  customNameFa: text("custom_name_fa"), // when no reference food matches
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull().default("g"),
  amountGrams: real("amount_grams").notNull(),
  kcalSnapshot: real("kcal_snapshot").notNull(),
  proteinGSnapshot: real("protein_g_snapshot").notNull().default(0),
  carbsGSnapshot: real("carbs_g_snapshot").notNull().default(0),
  fatGSnapshot: real("fat_g_snapshot").notNull().default(0),
  fiberGSnapshot: real("fiber_g_snapshot").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("meal_log_items_meal_idx").on(t.mealLogId)]);

/**
 * The user's own food photos (P2-T05 — «ثبت با تصویر»).
 *
 * The photo is PRIVATE to its owner: it is health data about what the user
 * eats, so it never leaves the user's account and it is purged with the
 * account. The bytes live in the database so the transaction covers the
 * upload, the analysis and the logged meal together.
 *
 * `mealId` is null while the photo is still just an analysis; it is set when
 * the user confirms and the meal is logged.
 */
export const mealPhotos = sqliteTable(
  "meal_photos",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    /** The logged meal — null while the photo is only an analysis. */
    mealId: text("meal_id").references(() => mealLogs.id),
    /** image/jpeg | image/png | image/webp */
    mimeType: text("mime_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    /** The image bytes. */
    content: blob("content", { mode: "buffer" }).notNull(),
    /** The dish the user said the photo shows — the simulator's input. */
    dishNameFa: text("dish_name_fa"),
    /** The recipe the user picked, when they picked one. */
    recipeId: text("recipe_id").references(() => recipes.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("meal_photos_user_idx").on(t.userId),
    index("meal_photos_meal_idx").on(t.mealId),
  ],
);

/**
 * The user's own voice recordings (P2-T07 — «ثبت صوتی»).
 *
 * The recording is PRIVATE to its owner: it is health data about what the
 * user eats, so it never leaves the user's account and it is purged with
 * the account. The bytes live in the database so the transaction covers the
 * upload, the analysis and the logged meal together.
 *
 * `mealId` is null while the recording is only an analysis; it is set when
 * the user confirms and the meal is logged. `transcript` holds the spoken
 * text (or the deterministic simulator's readback) so the confirm screen
 * can show exactly what the app understood.
 */
export const voiceRecordings = sqliteTable(
  "voice_recordings",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    /** The logged meal — null while the recording is only an analysis. */
    mealId: text("meal_id").references(() => mealLogs.id),
    /** audio/webm | audio/ogg | audio/mp4 */
    mimeType: text("mime_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    /** The audio bytes. */
    content: blob("content", { mode: "buffer" }).notNull(),
    /** The transcript the app understood — what was said, in Persian. */
    transcript: text("transcript"),
    createdAt: createdAt(),
  },
  (t) => [
    index("voice_recordings_user_idx").on(t.userId),
    index("voice_recordings_meal_idx").on(t.mealId),
  ],
);

/* ------------------------------------------------------------ recipes */

export const recipes = sqliteTable("recipes", {
  id: id(),
  titleFa: text("title_fa").notNull(),
  titleEn: text("title_en"),
  descriptionFa: text("description_fa"),
  imageUrl: text("image_url"),
  prepMinutes: integer("prep_minutes"),
  cookMinutes: integer("cook_minutes"),
  difficulty: text("difficulty"), // easy | medium | hard
  servings: integer("servings").notNull(),
  dietTagsJson: text("diet_tags_json"), // vegetarian | gluten_free | …
  allergensJson: text("allergens_json"),
  /** Only set when we have trustworthy cost data; otherwise null (spec 6.1). */
  costEstimateToman: integer("cost_estimate_toman"),
  status: text("status").notNull().default("draft"), // draft | published | archived
  sourceKind: text("source_kind").notNull().default("editorial"), // editorial | user | ai_assisted
  createdByUserId: text("created_by_user_id").references(() => users.id),
  verifiedBy: text("verified_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const recipeIngredients = sqliteTable("recipe_ingredients", {
  id: id(),
  recipeId: text("recipe_id").notNull().references(() => recipes.id),
  foodItemId: text("food_item_id").references(() => foodItems.id), // null until mapped to reference food
  ingredientNameFa: text("ingredient_name_fa").notNull(),
  amountGrams: real("amount_grams"),
  quantity: real("quantity"),
  unit: text("unit"),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("recipe_ingredients_recipe_idx").on(t.recipeId, t.sortOrder)]);

export const recipeSteps = sqliteTable("recipe_steps", {
  id: id(),
  recipeId: text("recipe_id").notNull().references(() => recipes.id),
  stepOrder: integer("step_order").notNull(),
  titleFa: text("title_fa"),
  bodyFa: text("body_fa").notNull(),
  imageUrl: text("image_url"),
  durationMinutes: integer("duration_minutes"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("recipe_steps_recipe_order_unique").on(t.recipeId, t.stepOrder)]);

/**
 * P2-T01 — ingredient substitutes (spec 6.1 "جایگزین مواد").
 * The substitute points at a reference food when one exists, so the plan
 * engine (P2-T03) can swap it in and recompute nutrition from the database
 * instead of trusting a stored number. `nameFa` is the fallback for a
 * free-text suggestion that has no reference food yet.
 */
export const recipeSubstitutes = sqliteTable("recipe_substitutes", {
  id: id(),
  recipeId: text("recipe_id").notNull().references(() => recipes.id),
  /** The ingredient being replaced, in Persian. */
  ingredientNameFa: text("ingredient_name_fa").notNull(),
  /** The reference food to use instead (nullable for a free-text suggestion). */
  foodItemId: text("food_item_id").references(() => foodItems.id),
  nameFa: text("name_fa").notNull(),
  amountGrams: real("amount_grams"),
  noteFa: text("note_fa"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  index("recipe_substitutes_recipe_idx").on(t.recipeId, t.sortOrder),
  index("recipe_substitutes_food_idx").on(t.foodItemId),
]);

/** Auxiliary: planned meals (spec 6.3). plannedDate is YYYY-MM-DD in the user's local (Jalali-facing) calendar. */
export const mealPlanEntries = sqliteTable("meal_plan_entries", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  plannedDate: text("planned_date").notNull(), // YYYY-MM-DD
  mealType: text("meal_type").notNull(),
  recipeId: text("recipe_id").references(() => recipes.id),
  foodItemId: text("food_item_id").references(() => foodItems.id),
  servings: real("servings").notNull().default(1),
  kcalSnapshot: real("kcal_snapshot"),
  status: text("status").notNull().default("planned"), // planned | eaten | replaced | skipped
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("meal_plan_user_date_idx").on(t.userId, t.plannedDate)]);

/* ----------------------------------------------------------------- water */

export const waterLogs = sqliteTable("water_logs", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  amountMl: integer("amount_ml").notNull(),
  beverageType: text("beverage_type").notNull().default("water"), // water|tea|coffee|juice|other (separate accounting)
  loggedAt: integer("logged_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("water_logs_user_time_idx").on(t.userId, t.loggedAt)]);

/* ---------------------------------------------------------------- sport */

export const exercises = sqliteTable("exercises", {
  id: id(),
  nameFa: text("name_fa").notNull(),
  nameEn: text("name_en"),
  descriptionFa: text("description_fa"),
  category: text("category").notNull(), // strength|cardio|yoga|flexibility|pilates|functional|bodyweight
  primaryMuscle: text("primary_muscle").notNull(),
  assistingMusclesJson: text("assisting_muscles_json"),
  difficulty: text("difficulty").notNull(), // beginner|intermediate|advanced
  equipmentJson: text("equipment_json"), // bodyweight|dumbbell|band|barbell…
  locationType: text("location_type").notNull().default("both"), // home|gym|both
  instructionsFa: text("instructions_fa"),
  breathingFa: text("breathing_fa"),
  commonMistakesFa: text("common_mistakes_fa"),
  precautionsFa: text("precautions_fa"),
  status: text("status").notNull().default("draft"), // draft|published|archived
  verifiedBy: text("verified_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const exerciseMedia = sqliteTable("exercise_media", {
  id: id(),
  exerciseId: text("exercise_id").notNull().references(() => exercises.id),
  mediaType: text("media_type").notNull(), // image|animation|video
  url: text("url").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  mimeType: text("mime_type"),
  durationSeconds: integer("duration_seconds"),
  /** Mandatory licensing record (spec 8.3): source + license of every media asset. */
  licenseNote: text("license_note").notNull(),
  licenseSource: text("license_source"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("exercise_media_exercise_idx").on(t.exerciseId, t.sortOrder)]);

export const workoutPlans = sqliteTable("workout_plans", {
  id: id(),
  userId: text("user_id").references(() => users.id), // null = template
  titleFa: text("title_fa").notNull(),
  goalType: text("goal_type"),
  level: text("level"),
  isTemplate: integer("is_template", { mode: "boolean" }).notNull().default(false),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Auxiliary: which exercise on which weekday inside a plan (spec 8.4 weekly split). */
export const workoutPlanExercises = sqliteTable("workout_plan_exercises", {
  id: id(),
  workoutPlanId: text("workout_plan_id").notNull().references(() => workoutPlans.id),
  exerciseId: text("exercise_id").notNull().references(() => exercises.id),
  weekDayCode: text("week_day_code").notNull(), // sat|sun|mon|tue|wed|thu|fri (Iran week starts Saturday)
  sessionLabelFa: text("session_label_fa"),
  targetSets: integer("target_sets"),
  targetReps: integer("target_reps"),
  targetWeightKg: real("target_weight_kg"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("workout_plan_exercises_plan_day_idx").on(t.workoutPlanId, t.weekDayCode)]);

export const workoutSessions = sqliteTable("workout_sessions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  workoutPlanId: text("workout_plan_id").references(() => workoutPlans.id),
  titleFa: text("title_fa"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  perceivedExertion: integer("perceived_exertion"), // RPE 1..10
  discomfortNote: text("discomfort_note"),
  completed: integer("completed", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("workout_sessions_user_time_idx").on(t.userId, t.startedAt)]);

export const workoutSets = sqliteTable("workout_sets", {
  id: id(),
  workoutSessionId: text("workout_session_id").notNull().references(() => workoutSessions.id),
  exerciseId: text("exercise_id").notNull().references(() => exercises.id),
  setOrder: integer("set_order").notNull(),
  targetReps: integer("target_reps"),
  targetWeightKg: real("target_weight_kg"),
  actualReps: integer("actual_reps"),
  actualWeightKg: real("actual_weight_kg"),
  restSeconds: integer("rest_seconds"),
  performedAt: integer("performed_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("workout_sets_session_exercise_order_unique").on(t.workoutSessionId, t.exerciseId, t.setOrder)]);

/* -------------------------------------------------------------------- AI */

export const aiConversations = sqliteTable("ai_conversations", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  title: text("title"),
  provider: text("provider"),
  model: text("model"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("ai_conversations_user_idx").on(t.userId, t.updatedAt)]);

/** Auxiliary: individual messages (cards/tool payloads in contentJson as serialized JSON text). */
export const aiMessages = sqliteTable("ai_messages", {
  id: id(),
  conversationId: text("conversation_id").notNull().references(() => aiConversations.id),
  role: text("role").notNull(), // user|assistant|tool|system
  contentText: text("content_text"),
  contentJson: text("content_json"),
  createdAt: createdAt(),
}, (t) => [index("ai_messages_conversation_idx").on(t.conversationId, t.createdAt)]);

/**
 * P4-T05 — the user's allowed AI memory (spec 9): favourite foods,
 * frequent meals, preferences, the current plan, the goal, feedback,
 * usual meal times and adherence. Every row belongs to one user and is
 * always viewable / editable / deletable BY that user — the memory never
 * leaves the owner and never shapes an answer the user did not consent to.
 */
export const aiMemoryEntries = sqliteTable("ai_memory_entries", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  /** favorite_food | frequent_meal | preference | goal | feedback | meal_time | adherence */
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  /** Free-form Persian content (note, amount, reason…). */
  content: text("content"),
  /** Where the entry came from: manual (user-entered) or derived. */
  source: text("source").notNull().default("manual"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("ai_memory_user_idx").on(t.userId, t.kind),
]);

export const aiUsageLogs = sqliteTable("ai_usage_logs", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  conversationId: text("conversation_id").references(() => aiConversations.id),
  feature: text("feature").notNull(), // chat|photo_analysis|meal_plan|workout_plan|voice_parse
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  /** Cost in micro-USD (1e-6) to avoid floats for money. */
  costMicroUsd: integer("cost_micro_usd").notNull().default(0),
  latencyMs: integer("latency_ms"),
  status: text("status").notNull(), // success|error|blocked_limit|blocked_kill_switch
  errorCode: text("error_code"),
  requestId: text("request_id").unique(),
  createdAt: createdAt(),
}, (t) => [
  index("ai_usage_user_time_idx").on(t.userId, t.createdAt),
  index("ai_usage_status_idx").on(t.status),
]);

/**
 * P4-T01 — the AI Gateway's singleton configuration row (id = "global").
 *
 * Holds everything the admin panel may tune WITHOUT ever storing the API
 * key: the kill switch, the text/image model names, and the provider
 * display name / base URL. The provider API key itself lives ONLY in server
 * env (AI_PROVIDER_API_KEY / AI_FALLBACK_API_KEY) — see Master Plan rule 7.
 * The key vault UI lands in P6-T05; this table is its backing store.
 */
export const aiGatewaySettings = sqliteTable("ai_gateway_settings", {
  id: text("id").primaryKey(),
  killSwitchActive: integer("kill_switch_active", { mode: "boolean" }).notNull().default(false),
  textModel: text("text_model").notNull().default(""),
  imageModel: text("image_model").notNull().default(""),
  provider: text("provider").notNull().default(""),
  baseUrl: text("base_url").notNull().default(""),
  updatedAt: updatedAt(),
});

/**
 * P4-T02 — a write-tool draft awaiting the user's explicit confirmation.
 *
 * Executing a write tool (log_food, log_water, create_meal_plan) NEVER
 * writes anything: it only stores this row. The actual meal / water log /
 * plan entries are written by the confirm endpoint, which re-checks
 * ownership, expiry and the draft's referents before executing.
 */
export const aiPendingActions = sqliteTable("ai_pending_actions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  toolId: text("tool_id").notNull(), // log_food | log_water | create_meal_plan
  argsJson: text("args_json").notNull(),
  status: text("status").notNull().default("pending"), // pending|confirmed|rejected|expired|failed
  resultJson: text("result_json"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("ai_pending_actions_user_idx").on(t.userId, t.createdAt),
  index("ai_pending_actions_status_idx").on(t.status),
]);


/* --------------------------------------------------------- AI management */

/**
 * P6-T05 — Provider catalog for the AI Gateway (spec 13, AI management).
 *
 * Admin-managed: the provider the gateway is bound to, its base URL and
 * whether it needs an API key. The key itself NEVER lives here — it lives
 * in the ai_api_keys vault, server-side only.
 */
export const aiProviders = sqliteTable("ai_providers", {
  id: id(),
  key: text("key").notNull().unique(), // openai | azure_openai | gemini | …
  nameFa: text("name_fa").notNull(),
  nameEn: text("name_en"),
  baseUrl: text("base_url").notNull(),
  needsApiKey: integer("needs_api_key", { mode: "boolean" }).notNull().default(true),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * P6-T05 — the model catalog per provider.
 *
 * Cost is per 1M tokens in micro-USD (1e-6) so money never floats. A model
 * is either text or image; the admin picks the active text/image model of
 * a provider in the gateway settings.
 */
export const aiModels = sqliteTable("ai_models", {
  id: id(),
  providerId: text("provider_id").notNull().references(() => aiProviders.id),
  modelKey: text("model_key").notNull(), // e.g. gpt-4o-mini
  labelFa: text("label_fa").notNull(),
  kind: text("kind").notNull(), // text | image
  costPerMillionTokensMicroUsd: integer("cost_per_million_tokens_micro_usd").notNull().default(0),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("ai_models_provider_key_unique").on(t.providerId, t.modelKey)]);

/**
 * P6-T05 — the API Key Vault (server-side, never returned in plaintext).
 *
 * The secret is stored masked in the DB (first 4 + "…" + last 4) with a
 * hash of the full key for verification. The plaintext key is accepted on
 * create/rotate, used once to verify, and NEVER persisted or returned.
 * Admins see only the masked form; the UI never renders the secret.
 */
export const aiApiKeys = sqliteTable("ai_api_keys", {
  id: id(),
  providerId: text("provider_id").notNull().references(() => aiProviders.id),
  labelFa: text("label_fa").notNull(),
  maskedKey: text("masked_key").notNull(), // e.g. sk-…cdef
  keyHash: text("key_hash").notNull(), // sha-256 of the full secret
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by").notNull(),
  rotatedAt: integer("rotated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  createdAt: createdAt(),
});

/**
 * P6-T05 — per-plan AI spend caps in micro-USD (spec 13).
 *
 * The gateway enforces these caps per user per period; when a plan's cap is
 * exhausted, calls are blocked with status `blocked_limit`.
 */
export const aiPlanLimits = sqliteTable("ai_plan_limits", {
  id: id(),
  planKey: text("plan_key").notNull().unique(), // plan_free | plan_premium | plan_pro
  dailyCostCapMicroUsd: integer("daily_cost_cap_micro_usd").notNull().default(0),
  monthlyCostCapMicroUsd: integer("monthly_cost_cap_micro_usd").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * P6-T05 — feature-level kill switches (in addition to the global one in
 * ai_gateway_settings). Each row toggles one AI feature (chat,
 * photo_analysis, meal_plan, workout_plan, voice_parse).
 */
export const aiFeatureSwitches = sqliteTable("ai_feature_switches", {
  id: id(),
  feature: text("feature").notNull().unique(), // chat | photo_analysis | meal_plan | workout_plan | voice_parse
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------- subscription/pay */


export const subscriptionPlans = sqliteTable("subscription_plans", {
  id: id(),
  key: text("key").notNull().unique(), // free|premium|pro
  nameFa: text("name_fa").notNull(),
  /** null = not priced yet (pricing decided at Gate G3). Amounts in Toman (IRT). */
  priceMonthlyToman: integer("price_monthly_toman"),
  priceYearlyToman: integer("price_yearly_toman"),
  /** Serialized limits object, admin-editable (spec 12): photo/day, ai/day, etc. */
  limitsJson: text("limits_json").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const subscriptions = sqliteTable("subscriptions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  planId: text("plan_id").notNull().references(() => subscriptionPlans.id),
  status: text("status").notNull().default("trialing"), // trialing|active|past_due|cancelled|expired
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  currentPeriodStart: integer("current_period_start", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  currentPeriodEnd: integer("current_period_end", { mode: "timestamp_ms" }).notNull(),
  cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" }).notNull().default(false),
  providerSubscriptionId: text("provider_subscription_id"),
  manualGranted: integer("manual_granted", { mode: "boolean" }).notNull().default(false),
  grantedByAdminId: text("granted_by_admin_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("subscriptions_user_idx").on(t.userId, t.currentPeriodEnd)]);

/** Payments are stored WITHOUT any health data (spec 14.5 separation). */
export const payments = sqliteTable("payments", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  subscriptionId: text("subscription_id").references(() => subscriptions.id),
  gateway: text("gateway").notNull(), // zarinpal|zibal|bazaar|manual
  gatewayRefCode: text("gateway_ref_code").unique(),
  amountToman: integer("amount_toman").notNull(),
  status: text("status").notNull().default("pending"), // pending|paid|failed|refunded
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  /** Sanitized gateway callback payload (serialized). Never card PAN data. */
  receiptJson: text("receipt_json"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("payments_user_time_idx").on(t.userId, t.createdAt)]);

/* ------------------------------------------------------------------ admin */

export const adminRoles = sqliteTable("admin_roles", {
  id: id(),
  key: text("key").notNull().unique(), // super_admin|admin|support|nutrition_editor|fitness_editor|finance_manager|ai_manager|analyst|security_auditor
  nameFa: text("name_fa").notNull(),
  description: text("description"),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
});

export const adminPermissions = sqliteTable("admin_permissions", {
  id: id(),
  key: text("key").notNull().unique(), // e.g. foods.edit, ai.keys.manage
  description: text("description"),
  createdAt: createdAt(),
});

export const adminRolePermissions = sqliteTable("admin_role_permissions", {
  roleId: text("role_id").notNull().references(() => adminRoles.id),
  permissionId: text("permission_id").notNull().references(() => adminPermissions.id),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]);

export const userAdminRoles = sqliteTable("user_admin_roles", {
  userId: text("user_id").notNull().references(() => users.id),
  roleId: text("role_id").notNull().references(() => adminRoles.id),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.roleId] })]);

export const auditLogs = sqliteTable("audit_logs", {
  id: id(),
  actorUserId: text("actor_user_id").references(() => users.id),
  actorRoleKey: text("actor_role_key"),
  action: text("action").notNull(), // e.g. food.verify, user.suspend, ai.kill_switch
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  ipHash: text("ip_hash"), // hashed IP only
  createdAt: createdAt(),
}, (t) => [
  index("audit_logs_actor_time_idx").on(t.actorUserId, t.createdAt),
  index("audit_logs_entity_idx").on(t.entityType, t.entityId),
]);

/* ------------------------------------------------- auxiliary (later phases) */

export const notifications = sqliteTable("notifications", {
  id: id(),
  userId: text("user_id").references(() => users.id), // null = broadcast by audience rule
  audience: text("audience").notNull().default("all"), // all|plan|activity|manual_users
  audienceJson: text("audience_json"),
  titleFa: text("title_fa").notNull(),
  bodyFa: text("body_fa").notNull(),
  channel: text("channel").notNull().default("inapp"), // inapp|push|sms
  scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
  sentAt: integer("sent_at", { mode: "timestamp_ms" }),
  status: text("status").notNull().default("draft"), // draft|scheduled|sent|failed
  createdByAdminId: text("created_by_admin_id"),
  createdAt: createdAt(),
});

export const userHabits = sqliteTable("user_habits", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  titleFa: text("title_fa").notNull(),
  iconKey: text("icon_key"),
  targetPerWeek: integer("target_per_week"),
  kind: text("kind").notNull().default("custom"), // water|walk|sleep|fruit_veg|log_meal|workout|stretch|custom
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
});

export const habitLogs = sqliteTable("habit_logs", {
  id: id(),
  habitId: text("habit_id").notNull().references(() => userHabits.id),
  userId: text("user_id").notNull().references(() => users.id),
  loggedDate: text("logged_date").notNull(), // YYYY-MM-DD (user-local)
  done: integer("done", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("habit_logs_habit_date_unique").on(t.habitId, t.loggedDate)]);

export const contentPages = sqliteTable("content_pages", {
  id: id(),
  key: text("key").notNull().unique(), // e.g. faq_*, guide_*, privacy, terms
  slug: text("slug").notNull().unique(),
  titleFa: text("title_fa").notNull(),
  bodyMdFa: text("body_md_fa"),
  status: text("status").notNull().default("draft"), // draft|published
  sortOrder: integer("sort_order").notNull().default(0),
  updatedByAdminId: text("updated_by_admin_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * P6-T06 — home page banners + hero/home text blocks (spec 13).
 *
 * Banners carry an image (file key), title, subtitle and deep-link target;
 * home text blocks are simple editable copy shown on the home screen. Both
 * are draft/published like content_pages.
 */
export const homeBanners = sqliteTable("home_banners", {
  id: id(),
  titleFa: text("title_fa").notNull(),
  subtitleFa: text("subtitle_fa"),
  imageKey: text("image_key"), // stored media key (never a URL in DB)
  linkTarget: text("link_target"), // internal route or null
  status: text("status").notNull().default("draft"), // draft|published
  sortOrder: integer("sort_order").notNull().default(0),
  updatedByAdminId: text("updated_by_admin_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * P6-T06 — content categories (FAQ / guide / landing sections).
 *
 * Used to group content_pages (faq_*, guide_*) and home banners; the
 * home screen and the knowledge section render categories in sortOrder.
 */
export const contentCategories = sqliteTable("content_categories", {
  id: id(),
  key: text("key").notNull().unique(), // faq | guide | banner
  nameFa: text("name_fa").notNull(),
  descriptionFa: text("description_fa"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  updatedByAdminId: text("updated_by_admin_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------ type exports */

/**
 * Water preferences (P1-T07).
 * The goal is a GENERAL ADJUSTABLE GUIDE, never a medical prescription
 * (spec 7): when `goalMl` is null the engine estimate is used, and the UI
 * always shows the disclaimer.
 */
export const userWaterPreferences = sqliteTable("user_water_preferences", {
  id: id(),
  userId: text("user_id").notNull().unique().references(() => users.id),
  /** null = use the engine estimate (weight + activity). */
  goalMl: integer("goal_ml"),
  /** The user's own glass size, used by the one-tap button. */
  glassMl: integer("glass_ml").notNull().default(250),
  /** Quick amounts offered next to the one-tap button. */
  quickAmountsJson: text("quick_amounts_json"), // serialized number[] in ml
  /** In-app reminder (no push/background worker in the MVP). */
  reminderEnabled: integer("reminder_enabled", { mode: "boolean" }).notNull().default(false),
  /** Local hours (0–23) in the user's timezone. */
  reminderStartHour: integer("reminder_start_hour").notNull().default(8),
  reminderEndHour: integer("reminder_end_hour").notNull().default(22),
  reminderIntervalMinutes: integer("reminder_interval_minutes").notNull().default(120),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * User settings (P1-T09): display/unit preferences.
 *
 * IMPORTANT: this table holds only BODY/USER unit preferences (weight and
 * volume). Food portion conversions are NEVER global — they stay per-food in
 * `food_portions` (spec 5.4). Weight/volume unit conversion is an exact
 * physical constant and lives in the health engine (`units.ts`).
 */
export const userSettings = sqliteTable("user_settings", {
  id: id(),
  userId: text("user_id").notNull().unique().references(() => users.id),
  /** Body weight display unit. Iran default is metric: kg. */
  weightUnit: text("weight_unit").notNull().default("kg"), // kg | lb
  /** Liquid volume display unit (water). Iran default is metric: ml. */
  volumeUnit: text("volume_unit").notNull().default("ml"), // ml | l
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Consent records (P1-T09, spec 15 «مدیریت رضایت»).
 *
 * Every consent is an explicit, revocable, timestamped record — never an
 * implicit flag. `health_data` is required for the core service; the
 * optional ones (AI personalization, AI training, analytics, marketing)
 * default to DENIED: the spec explicitly forbids using a user's data to
 * train AI without explicit consent (spec 11).
 */
export const userConsents = sqliteTable("user_consents", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id),
  /** health_data | ai_personalization | ai_training | analytics | marketing */
  consentKey: text("consent_key").notNull(),
  granted: integer("granted", { mode: "boolean" }).notNull().default(false),
  /** Consent text version the user agreed to. */
  policyVersion: text("policy_version").notNull().default("v1"),
  grantedAt: integer("granted_at", { mode: "timestamp_ms" }),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("user_consents_user_key_unique").on(t.userId, t.consentKey),
  index("user_consents_user_idx").on(t.userId),
]);

/**
 * Body-progress photo journal entries (P5-T03).
 *
 * Photos are stored privately and locked: nothing but the owner (with the
 * account password re-verified) or an explicit user action can expose or
 * delete them. Every entry records, separately and explicitly, whether the
 * user allowed this photo to be used for AI training — the default is
 * always "not used" (false).
 */
export const photoJournalEntries = sqliteTable(
  "photo_journal_entries",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    /** Body-progress photo bytes (jpeg/png/webp). Stored encrypted-at-rest style: only the app's upload path writes it. */
    imageMime: text("image_mime").notNull(),
    imageBytes: blob("image_bytes", { mode: "buffer" }).notNull(),
    imageByteSize: integer("image_byte_size").notNull(),
    /** Optional caption the user wrote (Persian), max 120 chars. */
    caption: text("caption"),
    /** Weight recorded together with the photo, when the user adds one. */
    weightKg: real("weight_kg"),
    date: text("date").notNull(),
    /**
     * Separate explicit consent for AI training — default "no use".
     * Only ever true when the user explicitly opts in AND the account-level
     * ai_training consent is granted.
     */
    aiTrainingConsent: integer("ai_training_consent", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("photo_journal_entries_user_date_idx").on(t.userId, t.date),
    index("photo_journal_entries_user_idx").on(t.userId),
  ],
);

/**
 * Personal knowledge center articles (P5-T04 — spec 11.9).
 *
 * Short Persian educational articles (calories, protein, fiber, BMR/TDEE,
 * water, exercise form). Reference content: seeded with stable slugs and
 * upserted, exactly like the food/exercise catalogues. Editing from the
 * admin panel lands in P6.
 */
export const knowledgeArticles = sqliteTable(
  "knowledge_articles",
  {
    id: id(),
    /** Stable slug — the seed key and the lookup key. */
    slug: text("slug").notNull().unique(),
    titleFa: text("title_fa").notNull(),
    summaryFa: text("summary_fa").notNull(),
    /** calories | protein | fiber | bmr_tdee | water | exercise_form */
    category: text("category").notNull(),
    /** Plain text; paragraphs separated by blank lines. */
    bodyFa: text("body_fa").notNull(),
    readMinutes: integer("read_minutes").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    status: text("status").notNull().default("published"),
    /** Content version — bumped when the seed corrects an article. */
    version: text("version").notNull().default("v1"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("knowledge_articles_category_idx").on(t.category),
  ],
);

/**
 * The pantry the user declares (P2-T04 — «موجودی اعلامی کاربر»).
 *
 * The shopping list subtracts what the user says they already have. This is
 * the user's OWN note about their kitchen: it is private to them and never
 * touches the global reference food database. `food_item_id` points at a
 * reference food (or at the user's own food); the amount is in grams.
 */
export const userPantryItems = sqliteTable(
  "user_pantry_items",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    /** The reference food (or the user's own food) the user has at home. */
    foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
    /** How many grams the user says they have. */
    amountGrams: real("amount_grams").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("user_pantry_user_food_unique").on(t.userId, t.foodItemId),
    index("user_pantry_user_idx").on(t.userId),
  ],
);

/**
 * The shopping-list check-offs (P2-T04 — «تیک خرید»).
 *
 * A check belongs to ONE shopping list, i.e. one week: the list is built
 * from the plan of that week, so the ticks belong to it too. The row is
 * removed when the user unticks the item — there is no "bought at" history
 * to keep, because the plan itself is not a record (spec 6.3).
 */
export const shoppingListChecks = sqliteTable(
  "shopping_list_checks",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    /** The Saturday of the shopping list's week. */
    startDate: text("start_date").notNull(),
    /** The reference food the user ticked off. */
    foodItemId: text("food_item_id").notNull().references(() => foodItems.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("shopping_list_check_unique").on(t.userId, t.startDate, t.foodItemId),
    index("shopping_list_check_user_week_idx").on(t.userId, t.startDate),
  ],
);

/* ----------------------------------------------------------------- habits */

/**
 * The user's habits (P5-T01, spec 11.4). Habits come from a fixed preset
 * catalog or are fully user-defined; the schedule is a set of weekday
 * indices 0..6 (0 = Saturday … 6 = Friday, see weekdayIndex in meal-plan).
 */
export const habits = sqliteTable(
  "habits",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    title: text("title").notNull(),
    description: text("description"),
    /** Preset catalog key when created from a preset; null for custom. */
    presetKey: text("preset_key"),
    /** Serialized weekday indices 0..6, e.g. "[0,1,2,3,4]". */
    scheduleJson: text("schedule_json").notNull().default("[0,1,2,3,4,5,6]"),
    color: text("color"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("habits_user_title_unique").on(t.userId, t.title),
    index("habits_user_active_idx").on(t.userId, t.active),
  ],
);

/**
 * One check-off per habit per calendar day (unique). Dates are YYYY-MM-DD;
 * a re-check on the same day is an idempotent no-op, so the streak math
 * always has at most one row per (habit, day).
 */
export const habitCompletions = sqliteTable(
  "habit_completions",
  {
    id: id(),
    habitId: text("habit_id").notNull().references(() => habits.id),
    userId: text("user_id").notNull().references(() => users.id),
    completedDate: text("completed_date").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("habit_completions_habit_day_unique").on(t.habitId, t.completedDate),
    index("habit_completions_user_date_idx").on(t.userId, t.completedDate),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type FoodItemRow = typeof foodItems.$inferSelect;
export type MealLogRow = typeof mealLogs.$inferSelect;
