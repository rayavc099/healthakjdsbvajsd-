/**
 * Reference-data seed: food sources, admin roles/permissions, subscription
 * plans, and the food database v1 (P1-T03; src/data/food-seed*.ts).
 * Run AFTER db:migrate. Usage: npm run db:migrate && npm run db:seed
 * Idempotent: stable ids + upserts, safe to re-run after data corrections.
 */
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES, SOURCES, PLANS } from "./seed-data";
import { foodSeedStats } from "./food-seed";
import { FOOD_SEED_VERSION } from "./food-seed.types";
import { RECIPE_SEED_VERSION } from "./recipe-seed-data";
import { seedFoods as seedFoodRows } from "./food-seed-runner";
import { seedRecipes as seedRecipeRows } from "./recipe-seed-runner";
import { seedPackagedProducts as seedPackagedProductRows } from "./packaged-product-seed-runner";
import { recipeSeedStats } from "./recipe-seed";
import { RECIPE_SEED } from "./recipe-seed-data";
import { seedExercises as seedExerciseRows } from "./exercise-seed-runner";
import { seedExerciseStats } from "./exercise-seed.types";
import { EXERCISE_SEED_VERSION } from "./exercise-seed.types";
import { KNOWLEDGE_SEED_VERSION } from "./knowledge-seed-data";
import { seedKnowledgeArticles } from "./knowledge-seed-runner";

const dbPath = process.env.DATABASE_PATH ?? "./data/app.db";
const sqlite = new Database(dbPath);
sqlite.pragma("foreign_keys = ON");
const db = drizzle(sqlite, { schema });

async function main() {
  for (const s of SOURCES) {
    await db.insert(schema.foodSources).values(s).onConflictDoNothing();
  }
  for (const p of PERMISSIONS) {
    await db.insert(schema.adminPermissions).values(p).onConflictDoNothing();
  }
  for (const r of ROLES) {
    await db.insert(schema.adminRoles).values(r).onConflictDoNothing();
  }
  const roleKeyToId = new Map<string, string>(ROLES.map((r) => [r.key, r.id]));
  const permKeyToId = new Map<string, string>(PERMISSIONS.map((p) => [p.key, p.id]));
  for (const [roleKey, permKeys] of Object.entries(ROLE_PERMISSIONS)) {
    for (const permKey of permKeys) {
      await db
        .insert(schema.adminRolePermissions)
        .values({ roleId: roleKeyToId.get(roleKey)!, permissionId: permKeyToId.get(permKey)! })
        .onConflictDoNothing();
    }
  }
  for (const plan of PLANS) {
    await db.insert(schema.subscriptionPlans).values(plan).onConflictDoNothing();
  }
  const foods = await seedFoodRows(db);
  const packaged = await seedPackagedProductRows(db);
  const recipes = await seedRecipeRows(db);
  const exStats = await seedExerciseRows(db);
  const kStats = await seedKnowledgeArticles(db);
  const stats = foodSeedStats();
  const rStats = recipeSeedStats(RECIPE_SEED);
  console.log(
    `[seed] sources=${SOURCES.length} permissions=${PERMISSIONS.length} roles=${ROLES.length} plans=${PLANS.length} applied -> ${dbPath}\n` +
      `[seed] foods=${stats.total} (iranian=${stats.iranian}, verified=${stats.verified}, estimated=${stats.estimated}) nutrients=${foods.nutrientCount} portions=${foods.portionCount} aliases=${foods.aliasCount} version="${FOOD_SEED_VERSION}"\n` +
      `[seed] packaged=${packaged.productCount} (foods=${packaged.foodCount}, nutrients=${packaged.nutrientCount})\n` +
      `[seed] knowledge=${kStats.total} articles version="${KNOWLEDGE_SEED_VERSION}"\n` +
      `[seed] recipes=${rStats.total} (iranian=${rStats.iranian}, vegetarian=${rStats.vegetarian}, vegan=${rStats.vegan}, highProtein=${rStats.highProtein}) ingredients=${recipes.ingredientCount} substitutes=${recipes.substituteCount} steps=${recipes.stepCount} version="${RECIPE_SEED_VERSION}"\n` +
      `[seed] exercises=${exStats.total} version="${EXERCISE_SEED_VERSION}"`
  );
}

main()
  .then(() => sqlite.close())
  .catch((e) => {
    console.error(e);
    sqlite.close();
    process.exit(1);
  });
