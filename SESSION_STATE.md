# Session State

## Current Position

- Branch: `arena/23c873a3-healthakjdsbvajsd` (platform status `active`), cwd `/home/user/healthakjdsbvajsd-`.
- **P1-T08 is complete, committed, pushed, remote-verified** at `f77045bc208c434f491dbed15d263fad442d5c14`.
- **P1-T09 is complete, committed, pushed, remote-verified** at `dcdc84928d17c61198c6e3d2c53d534cccdde240`.
- **P1-T10 is complete, committed, pushed, and remote-verified** at `05b63e2a1b100ef63b892b6263c6d0de35504417`.
- **The whole P1 phase (T01–T10) is now closed.**
- **P2-T01 is complete, committed and pushed** at `bfcc8a8` (recipe model, 40-recipe seed, licensed photos, read APIs). It opens **P2 — تغذیه هوشمند**.
- **The WebP photo migration is complete, committed and pushed** at `dbd64f7` — all 40 recipe photos are WebP (1000×1000, q72), the folder went from 8260 KB to 4172 KB (49% smaller), and no JPEG/PNG copy is left behind.
- **P2-T02 is complete, committed and pushed** at `79adbd8` (recipe library screen, recipe card screen, allergen-conflict warning, «ثبت به‌عنوان وعده», «افزودن به برنامه»).
- **P2-T03 is complete, committed, pushed, remote-verified** at `e9257ef` (the weekly Jalali meal plan: seven Saturday→Friday days, per-day calorie/macro totals against the stored goal, serving-count change, same-calorie swap, week-wide allergy check, and a deterministic unsaved draft that only the user can confirm).
- **P2-T04 is complete, committed, pushed, remote-verified** at `f0cab18` (the smart shopping list: built from the week's plan, one merged line per food, Persian shop-walking categories, the user's declared pantry subtracted, and a per-week purchase check-off). Next task: **P2-T05** (ثبت با تصویر — the full client-side photo logging flow with a deterministic simulator until P4).

## Task (standing)

- Standing instruction: «ادامه بده همه چیز هم باید در گیت هاب باشه ها دقیق و کامل» — continue autonomously task-by-task; each completed item must be documented, committed, pushed, and remote-verified.
- Every completed item must be present in GitHub; do not leave completed work only in the workspace.
- Work must be accurate and complete: tests, documentation/status synchronization, and verification.
- Sequential writes for a given file; parallel same-file edits previously raced and lost updates.
- Do not run production build and dev server concurrently against the same `.next` directory.
- AI must never fabricate scientific/nutrition values; calculations and nutrition data come from the engine/reference DB.
- Preserve privacy separation: reference foods are global; user-created foods are private.
- Raw and cooked foods remain separate items; unit conversions are per-food, never global.
- Prefer internet-sourced imagery over generated imagery when a relevant, verifiably licensed photo exists; reject copyrighted blog photos and generic images that do not show the named dish; record author, license and source URL persistently. Image generation is capped at 10 images per turn and is a fallback only.

## GitHub HEADs

- P1-T04: `852625e0547f39963766f578e7f53e3599f3f629`
- P1-T05: `3793d4dde2019497b11741594f6258afcb5f9019`
- P1-T06: `c74b6e1f0a2bb71dcea5289a2c5ff62e4317ee26`
- P1-T07: `fa460164ad9f6ed7f4818d9c399fb85a94e1f855`
- P1-T08: `f77045bc208c434f491dbed15d263fad442d5c14`
- P1-T09: `dcdc84928d17c61198c6e3d2c53d534cccdde240`
- P1-T10: `05b63e2a1b100ef63b892b6263c6d0de35504417`  ← **closes phase P1**
- P2-T01: `bfcc8a8`  ← **opens phase P2**
- P2-T01 session-state sync: `de1633c`
- WebP photo migration: `dbd64f7`
- P2-T02: `79adbd8`
- P2-T03: `e9257ef`
- P2-T04: `f0cab18`

## P1-T08 (complete)

- Weight logging/history, body measurements, inclusive covered-day confidence, Persian goal text, honest insufficient-data messaging.
- True **seven-calendar-day moving average** requiring ≥3 points per comparison window; weekly change = latest 7-day average minus average ending exactly 7 calendar days earlier.
- `dailyWeights` keeps the latest weigh-in per day regardless of input order.
- BMI always accompanied by screening note, trend, waist, waist-to-height ratio, and goal weight.
- `/reports` Persian screen with SVG trend chart, weight/waist forms, confidence, goal, BMI, and guidance.
- 35 focused tests (22 domain + 13 integration); full suite 188 at that point; production build 37/37 pages.

## P1-T09 (complete)

- New tables `user_settings` (weight_unit kg/lb, volume_unit ml/l) and `user_consents` (consent_key, granted, policy_version, granted_at, revoked_at); migration `drizzle/0003_user_settings_consents.sql` + journal + snapshot.
- `src/lib/privacy.ts` — pure rules: unit validation, exact kg↔lb / ml↔l constants, consent catalog, `evaluateConsentChange`, `summarizeAiUsage`, `formatMicroUsd`.
- `src/server/settings-service.ts` — get/set settings (partial merge), get/set consents, `hasConsent`, AI usage summary, `exportUserData`, `deleteAccount` (hard purge in FK-safe order + user anonymization).
- Routes: `GET/PATCH/PUT /api/v1/settings`, `GET /api/v1/ai/usage`, `GET /api/v1/privacy/export`, `DELETE /api/v1/privacy/delete` (requires `confirm: true`).
- `PATCH /api/v1/profile` now also edits the goal, creating a NEW goal row with a fresh engine snapshot and superseding the old one (spec 14.5). `validateProfileUpdate` / `validateGoalUpdate` added to `src/lib/profile.ts`.
- Consent policy: optional consents (ai_personalization, ai_training, analytics, marketing) DENIED by default; `health_data` is required and cannot be revoked (422 + "delete the account" guidance).
- AI daily cap is read from the plan's `limits_json`, never hard-coded.
- `/settings` Persian screen (units, consent switches, AI usage, data export, account delete, profile/goal forms) + dashboard link + middleware protection.
- Tests: 16 domain (`src/lib/privacy.test.ts`) + 19 integration (`src/server/settings-service.test.ts`) + 6 new contract assertions = 41 new; **full suite 229/229 across 17 files**; production build **42/42 pages**.
- Live E2E verified: defaults metric, optional consents denied, partial unit update preserves the other field, invalid unit → 422, revoke health_data → 422, consent grant timestamps, goal change supersedes + recomputes (1291 → 2039 kcal), export JSON with all sections, delete without confirm → 422, unauthenticated → 401 on all four endpoints, `/settings` unauthenticated → 307 to login, authenticated `/settings` → 200 with all Persian sections, deletion purges every health row with `foreign_key_check` = 0 and the session becomes invalid.

## Bugs Found and Fixed

- `eq(column, null)` never matches in SQL → use `isNull` (P1-T08).
- Weekly change originally split the sample in half → replaced by two seven-day calendar windows (P1-T08).
- `dailyWeights` kept the wrong same-day measurement → now compares `measuredAt` timestamps (P1-T08).
- **Settings partial update reset the other unit**: the merge used `??` on a value that is never nullish, so an unspecified field fell back to the default. Fixed by keying the merge off which fields the client actually sent. Regression test added (P1-T09).
- Corrupted JSX `className={styles.usageLabel">` in `SettingsClient.tsx` broke the parse; found with `npx esbuild` after `tsc` gave confusing downstream errors. **Use `npx --no-install esbuild <file> --outfile=/dev/null` to pinpoint TSX parse errors quickly.**

## Validation Commands

- `npm run typecheck` — clean.
- `npm test` — 445/445 across 28 files.
- `npm run build` — 52/52 pages.
- `DATABASE_PATH=/tmp/x.db npm run db:migrate && npm run db:seed` — clean; `PRAGMA foreign_key_check` empty.
- Live E2E: `DATABASE_PATH=/tmp/live.db AUTH_SECRET=... npm run dev`, then curl with a cookie jar.
- `npm run images:attribution` — re-renders `public/recipes/ATTRIBUTION.md` from `src/data/recipe-image-credits.ts`.

## P1-T10 (complete, pushed, remote-verified)

- `scripts/e2e-core-flow.mjs` — live HTTP end-to-end test with a cookie jar (run it with `npm run test:e2e -- --base-url http://localhost:3000 --db ./data/app.db`). It **independently derives** the expected BMR/TDEE/goal/grams/kcal/macros from the raw reference DB rows and the published formulas, so the app's number is never the reference for its own check.
- **40/40 live checks pass** — both against the dev server and against the production build (`next start`). Production correctly refuses requests without `AUTH_SECRET`.
- `src/server/core-flow.test.ts` — 7 deterministic stages on a real SQLite DB (reference row + its own portions, engine goal, meal nutrition, water, dashboard ring, snapshot immutability).
- `src/lib/mobile.test.ts` — 10 mobile-preview guard-rail tests (RTL + `device-width` viewport, no fixed width / min-width that overflows a 360 px phone, column-stacked dashboard, wrapping ring row).
- **Fixes found by this task:** the water card and `/water` page rendered `3200` as `۳۲۰۰` while the calorie ring used `۲٬۱۷۲` — both now use `formatFaNumber` (Persian thousands separator).
- **DoD of the P1 phase, measured:** 4 user actions to the first meal, 0.2 s server round-trip, and the dashboard number matches the hand calculation exactly.
- Verified fixture values: age 35 · BMR 1723.75 · TDEE 2671.8125 · goal 2171.8125 · عدس‌پلو 1 «پرس» = 280 g / 414.4 kcal / 14.56 P / 72.8 C / 6.16 F · water 250 ml · remaining 1757.4125 · ring 0.19080836858614636.
- Full suite after this task: **246/246 across 19 files**; typecheck clean; production build 42/42 pages.

## P2-T01 (complete, pushed)

- **Recipe domain** — `src/lib/recipe.ts` (closed vocabularies for diet/allergen/difficulty, meta + ingredient validation, nutrition delegation, library filters, missing-ingredient and allergen-conflict rules) and `src/lib/recipe.test.ts` (27 domain tests).
- **Seed** — `src/data/recipe-seed-data.ts` (40 recipes), `src/data/recipe-seed.types.ts` (`defineRecipe`, DB id = `recipe_<slug>`), `src/data/recipe-seed.ts` (validator + `recipeSeedStats`), `src/data/recipe-seed-runner.ts` (idempotent recipe/ingredient/step/substitute seeding, stores no nutrition), `src/data/recipe-seed.test.ts` (19 tests). Stats: **40 recipes · 235 ingredients · 42 substitutes · 106 steps**; 27 vegetarian, 12 vegan, 19 high-protein.
- **Service + APIs** — `src/server/recipe-service.ts` (`listRecipes` / `getRecipe`, nutrition read live from `food_nutrients`) + `src/server/recipe-service.test.ts` (19 real-SQLite integration tests); `src/app/api/v1/recipes/route.ts` and `src/app/api/v1/recipes/[id]/route.ts` (authenticated; filters `dietTag`, `difficulty`, `maxMinutes`, `maxKcalPerServing`).
- **Migration** — `drizzle/0004_recipe_substitutes.sql` + `drizzle/meta/0004_snapshot.json` + journal; new table `recipe_substitutes`.
- **Photos** — `public/recipes/` holds **40 images** (12 generated for the project + 28 freely licensed Wikimedia Commons photographs, each reviewed against the dish it shows). `src/data/recipe-image-credits.ts` is the manifest (author, license, license URL, source URL, modification note); `public/recipes/ATTRIBUTION.md` is rendered from it by `scripts/build-recipe-attribution.ts`; four seed tests enforce that every referenced image is covered.
- **Verified by hand** — `recipe_adasi`: total **1375.95 kcal**, per serving **343.9875 kcal**, protein **16.845 g** — equal to the raw reference-row sum.
- **Docs** — `docs/05_DATA_MODEL.md` (recipe section), `docs/06_API_CONTRACT.md` (P2-T01 endpoint tables), `docs/openapi.yaml` (recipe filters + `RecipeSummary`/`RecipeDetail`/`RecipeNutrients`/`RecipeIngredient`/`RecipeSubstitute`/`RecipeStep` schemas + 3 new contract tests), `docs/MASTER_PLAN.md` and `docs/STATUS.md`.
- **Validation** — **314/314 tests across 22 files**; typecheck clean; production build **43/43 pages**; live E2E **58/58** on both the dev server and the production build (18 new live checks for the recipe library).
- **Pre-existing bug fixed:** the P1-T07 water test depended on the wall clock and broke after midnight — it is now anchored to a fixed reference date.

## P2-T02 (complete)

- **Library screen** — `src/app/recipes/page.tsx` (server component; every filter is a URL parameter so the page works without client JS and can be shared) + `src/app/recipes/RecipeFilters.tsx` (client) + `src/app/recipes/recipes.module.css`.
  - Filters: diet tag, difficulty, max total minutes, max kcal per serving, and «مواد موجود» (`availableFoodIds` + `maxMissingIngredients`).
  - `src/server/recipe-service.ts` gained `listRecipeIngredientFoods()` — the 54 distinct reference foods that actually appear as recipe ingredients.
- **Recipe card** — `src/app/recipes/[id]/page.tsx` + `RecipeActions.tsx` (client) + `AvailabilityPanel.tsx` (client): photo, per-serving and total nutrition, macros, times, difficulty, servings, diet chips, allergen chips, numbered steps with per-step minutes, ingredients, substitutes, and the «مواد موجود شما» tick list.
- **Allergen conflicts** — `src/lib/recipe.ts` gained `matchUserAllergens()`: maps the user's free-text Persian allergy entries onto the 9-allergen recipe vocabulary by WHOLE WORD (not substring), so «ترشیجات» is not sesame. `src/server/profile-service.ts` gained `getUserAllergies()`. `src/lib/recipe-allergy.test.ts` has 8 tests.
- **«ثبت به‌عنوان وعده»** — `src/server/recipe-service.ts` gained `logRecipeAsMeal()`; route `src/app/api/v1/recipes/[id]/log/route.ts`. The client sends only the recipe id, the meal slot and the serving count — **there is no kcal parameter**, so a number can never be forged. Grams come from the recipe; the kcal comes from `food_nutrients` through the normal meal pipeline, so the logged meal's kcal equals the card's kcal exactly (عدسی 1375.95 for 1 serving, 2751.9 for 2).
- **«افزودن به برنامه»** — `src/server/meal-plan-service.ts` (new) + `src/app/api/v1/meal-plans/entries/route.ts` (GET/POST/DELETE). The plan is an INTENTION: a logged real meal never marks a plan row as eaten (`status` stays `planned`). `kcalSnapshot` is only a convenience copy for rendering; the recipe's own nutrition is still computed from the reference DB.
- **Tests** — `src/server/recipe-actions.test.ts` (16 real-SQLite integration tests) + `src/lib/recipe-allergy.test.ts` (8) + 4 new OpenAPI contract assertions. Full suite **344/344 across 24 files**; typecheck clean; production build **45/45 pages**; live E2E **96/96** on the production build.
- **Docs** — `docs/05_DATA_MODEL.md` (meal-plan section + WebP note), `docs/06_API_CONTRACT.md` (P2-T02 endpoint tables and rules), `docs/openapi.yaml` (`/api/v1/recipes/{id}/log`, `MealPlanEntry` schema, `availableFoodIds`/`maxMissingIngredients` parameters), `docs/MASTER_PLAN.md`, `docs/STATUS.md`.

## P2-T03 (complete)

- **Pure domain** — `src/lib/meal-plan.ts`: the Jalali week (Saturday → Friday) with `jalaliWeekStartIso` / `jalaliWeekDates` / `weekdayNameFa`, the day and week totals, the same-calorie swap (`findSwapCandidates`), the week-wide allergy check (`planAllergenConflicts`), the deterministic draft builder (`buildWeekDraft`), and `slotAlreadyEaten`. `src/lib/meal-plan.test.ts` has 31 tests.
- **Service** — `src/server/meal-plan-service.ts` gained `getWeekPlan`, `updatePlanEntryServings`, `getSwapCandidates`, `swapPlanEntry`, `generateWeekDraft` and `saveWeekDraft`. `src/server/meal-plan-service.test.ts` has 24 real-SQLite integration tests.
- **APIs** — `GET|POST /api/v1/meal-plans/week`, `PATCH /api/v1/meal-plans/entries/{id}`, `GET|POST /api/v1/meal-plans/entries/{id}/swap`, `POST /api/v1/meal-plans/generate`.
- **UI** — `src/app/plans/page.tsx` + `PlanWeek.tsx` + `plans.module.css`: the seven Jalali days, the day totals with the remaining energy against the goal, the per-entry serving selector, the swap panel, the draft panel with its confirm button, and the week's allergy warnings. Linked from `/nutrition`.
- **The daily target** comes from the versioned `user_goals` snapshot — the same source the dashboard uses — so the plan and the dashboard can never show two different goals. With no goal, `targetKcal` stays null and nothing is invented.
- **The week's totals** are computed from the LIVE nutrition of each recipe, never from the stored snapshot.
- **The swap** offers recipes within ±10% of the same per-serving kcal and never one of the user's declared allergens; an explicit swap to an allergenic recipe is refused with 422.
- **The draft** is deterministic (the same inputs give the same week), is never saved on its own, and fills the three main slots (breakfast, lunch, dinner) of all seven days.
- **A real bug was found and fixed**: a «پرس» (portion) was being counted as the WHOLE dish — logging one portion of عدسی recorded 1375.95 kcal instead of 343.99. The recipe's ingredients are now divided by the recipe's own serving count. This affects `logRecipeAsMeal`, the plan snapshots, and the draft builder; a regression test was added and the E2E expectations were corrected.
- **Docs** — `docs/05_DATA_MODEL.md` (weekly-plan section), `docs/06_API_CONTRACT.md` (P2-T03 endpoint tables and rules), `docs/openapi.yaml` (the four new paths, six new schemas), `docs/MASTER_PLAN.md`, `docs/STATUS.md`.
- **Validation** — **404/404 tests across 26 files**; typecheck clean; production build **48/48 pages**; live E2E **133/133** on both the production build and the dev server.

## P2-T04 (complete)

- **Pure domain** — `src/lib/shopping-list.ts`: the merging (one line per food, grams added up), the Persian category vocabulary and the shop-walking order (`SHOPPING_CATEGORIES` · `SHOPPING_CATEGORY_FA` · `SHOPPING_CATEGORY_ORDER` · `toShoppingCategory`), the pantry subtraction (`toBuyGrams = max(0, required − pantry)`), the check state, `groupByCategory`, `summarizeShoppingList` and `formatShoppingAmount` (grams under a kilogram, kilograms above). `src/lib/shopping-list.test.ts` has 19 tests.
- **Storage** — two PRIVATE tables in `src/data/schema.ts` + migration `drizzle/0005_shopping_list_and_pantry.sql`: `user_pantry_items` (unique per `(user_id, food_item_id)`) and `shopping_list_checks` (unique per `(user_id, start_date, food_item_id)`, indexed on `(user_id, start_date)`). Neither touches the global reference food database.
- **Service** — `src/server/shopping-list-service.ts`: `getShoppingList` (builds the list from the week's plan entries, scaling each recipe's grams by the planned servings, merging by food, subtracting the pantry, applying the week's ticks), `getPantry` / `setPantryItem` / `removePantryItem`, and `toggleShoppingCheck` (scoped to the Jalali week's Saturday). `src/server/shopping-list-service.test.ts` has 18 real-SQLite integration tests.
- **APIs** — `GET /api/v1/shopping-lists?startDate=`, `POST /api/v1/shopping-lists/checks`, `GET|POST|DELETE /api/v1/shopping-lists/pantry`.
- **UI** — `src/app/shopping-list/page.tsx` + `ShoppingListClient.tsx` + `PantryPanel.tsx` + `shopping-list.module.css`: the grouped list with the Persian categories, the tick-off, the pantry editor, the empty state pointing at `/plans`, and links from `/plans` and `/nutrition`.
- **The tick belongs to ONE week** — because the list is built from that week's plan, next week's list starts fresh.
- **The declared pantry is the user's own private note** — it never enters the reference food database and never changes any recipe's nutrition; it only subtracts from the list. A line the pantry fully covers stays visible and is marked `coveredByPantry`, because a hidden line makes the list look incomplete.
- **Bugs found and fixed**: `usedInRecipeIds` stored the food id instead of the recipe ids; the summary card double-counted the ticks (`toBuyCount` already excludes them); the per-ingredient category lookup was an N+1 query (now one `IN` query per week); `getRecipe` reloads the WHOLE recipe library, so calling it per plan entry turned a 21-entry week into dozens of full-library loads — the week now loads the library once (a regression test counts the queries and fails if the count grows with the plan).
- **Docs** — `docs/05_DATA_MODEL.md` (shopping-list section), `docs/06_API_CONTRACT.md` (P2-T04 endpoint tables and rules), `docs/openapi.yaml` (the three new paths, ten new schemas, and the placeholder `/api/v1/meal-plans/shopping-list` replaced by the real paths), `docs/MASTER_PLAN.md`, `docs/STATUS.md`.
- **Validation** — **445/445 tests across 28 files**; typecheck clean; production build **52/52 pages**; live E2E **162/162** on both the production build and the dev server (29 new live checks, including the hand-calculated merged grams and the unauthenticated 401s).

## Workspace Map (P1-T09 additions)
- `src/lib/privacy.ts` — privacy/settings domain rules (pure).
- `src/lib/privacy.test.ts` — 16 domain tests.
- `src/server/settings-service.ts` — settings, consents, AI usage, export, account deletion.
- `src/server/settings-service.test.ts` — 19 real-SQLite integration tests.
- `src/app/api/v1/settings/route.ts`, `src/app/api/v1/ai/usage/route.ts`, `src/app/api/v1/privacy/export/route.ts`, `src/app/api/v1/privacy/delete/route.ts`.
- `src/app/settings/page.tsx`, `src/app/settings/SettingsClient.tsx`, `src/app/settings/settings.module.css`.
- `drizzle/0003_user_settings_consents.sql`, `drizzle/meta/0003_snapshot.json`.
- `docs/openapi.yaml` — 71 paths (Privacy tag added), new schemas UserSettings / ConsentState / ProfileUpdateResponse / AiUsageSummary.
- `docs/MASTER_PLAN.md`, `docs/STATUS.md`, `docs/05_DATA_MODEL.md`, `docs/06_API_CONTRACT.md` — all synchronized through P1-T09.

## Workspace Map (P2-T04 additions)
- `src/lib/shopping-list.ts` — the pure shopping-list domain (merge, categories, pantry subtraction, groups, summary, Persian amount format).
- `src/lib/shopping-list.test.ts` — 19 domain tests.
- `src/server/shopping-list-service.ts` — builds the week's list from the plan; pantry CRUD; week-scoped check-offs.
- `src/server/shopping-list-service.test.ts` — 17 real-SQLite integration tests.
- `src/app/api/v1/shopping-lists/route.ts`, `.../checks/route.ts`, `.../pantry/route.ts` — the three P2-T04 endpoints.
- `src/app/shopping-list/page.tsx`, `ShoppingListClient.tsx`, `PantryPanel.tsx`, `shopping-list.module.css` — the shopping-list screen.
- `drizzle/0005_shopping_list_and_pantry.sql` — the two private tables.
- `docs/openapi.yaml` — the three shopping-list paths and ten new schemas; `docs/05_DATA_MODEL.md`, `docs/06_API_CONTRACT.md`, `docs/MASTER_PLAN.md`, `docs/STATUS.md` synchronized through P2-T04.

## External Sources

- Dribbble reference research influenced the minimal wellness visual direction; findings preserved in `docs/02_DRIBBBLE_RESEARCH.md`.

## Known Dead Ends

- Prisma binary download failed — do not retry Prisma.
- Hand-written Jalali arithmetic was inaccurate — use the verified Intl-oracle implementation.
- Parallel edits to `STATUS.md` raced — keep writes to each file sequential.
- P1-T05 initially failed with `FOREIGN KEY constraint failed` — seed sources/users before reference foods.
- OpenAPI parsing once failed at an unquoted colon-containing description — quote descriptions.
- P1-T07 reminder test emitted Latin digits — apply `toFaDigits`.
- P1-T07 partial preference updates reset omitted fields — stored-value merging with regression coverage.
- Playwright/browser binaries remain unavailable; UI validation uses authenticated live HTTP and server-rendered HTML.
- Direct downloads from Wikimedia/Wikipedia/Brave-CDN/Unsplash/Pexels/jsDelivr/GitHub-raw fail with TLS/ECONNRESET issues — use `web_search` for metadata and the `image_search` tool for the binary; do not retry the direct-download route.
- `fetch_page` on Commons/Wikipedia file pages returns HTTP 500 — `web_search` is the working metadata route.
- `image-search/` filenames are generated from the query, so repeated queries can reuse a path — always verify the current file before promoting it.
- `Frittata-2.png` was rejected for the omelette slot: its base `Frittata.jpg` is CC BY-NC 3.0/GFDL while the derivative declares GFDL 1.2 only. `File:Omelette de verduras.jpg` (Pequeño mar, CC BY-SA 4.0) replaced it.
- Substring allergy matching (`value.includes(synonym)`) mis-matched «ترشیجات» as sesame and missed «خامه» as dairy — replaced with whole-word matching over normalized tokens.
- The `/api/v1/meals` list response uses the key `meals`, not `items`.
- `MealView` exposes `totals.kcal`, not `totalKcal`; the meal-items table is `meal_log_items` (`mealLogId`), not `meal_items`.
- `jsonError` returns `{ code, messageFa, details, requestId }` — the client must read `messageFa`, not `error.messageFa`.
- `src/app/recipes/[id]/` must import the shared stylesheet as `../recipes.module.css`.
- A «پرس» is one PORTION of a dish (the recipe's own serving size), not the whole recipe — `recipe.perServing.kcal`, and the grams are `ingredient.amountGrams / recipe.servings`.
- The shopping-list API lives at `/api/v1/shopping-lists` (not `/api/v1/meal-plans/shopping-list`, which was only an OpenAPI placeholder and has been removed).
- The recipe ids are `recipe_<slug>` — عدس‌پلو is `recipe_adas_polo_recipe`, NOT `recipe_adas_polo`.
- `recipe_ingredients` has no `ingredient_name_fa` column — the ingredient's Persian name is `recipe_ingredients.name_fa`.
- Drizzle's `and(eq(col, value), asc(col))` inside `where()` produces invalid SQL on better-sqlite3 — use `.orderBy(asc(col))` instead.
- `shopping_list_checks.user_id` has a foreign key to `users` — a tick for a user that does not exist fails with `FOREIGN KEY constraint failed`.
