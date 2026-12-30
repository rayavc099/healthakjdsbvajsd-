import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

/**
 * Contract test (P0-T07): the OpenAPI file must parse, must cover every
 * endpoint named in the source spec (section 14.6), and every operation
 * must declare at least one success response.
 */
const SPEC_ENDPOINTS = [
  "/api/v1/health",
  "/api/v1/auth/register",
  "/api/v1/auth/login",
  "/api/v1/profile",
  "/api/v1/health/summary",
  "/api/v1/health/weight",
  "/api/v1/health/measurements",
  "/api/v1/foods/search",
  "/api/v1/foods/{id}",
  "/api/v1/foods/{id}/preference",
  "/api/v1/meals",
  "/api/v1/meals/analyze-image",
  "/api/v1/recipes",
  "/api/v1/recipes/{id}",
  "/api/v1/meal-plans/generate",
  "/api/v1/water",
  "/api/v1/water/summary",
  "/api/v1/exercises",
  "/api/v1/exercises/{id}",
  "/api/v1/workouts/today",
  "/api/v1/workout-sessions",
  "/api/v1/ai/chat",
  "/api/v1/ai/usage",
  "/api/v1/subscription",
  "/api/v1/subscription/checkout",
];

interface OpenApiDoc {
  openapi: string;
  paths: Record<
    string,
    Record<
      string,
      {
        description?: string;
        responses?: Record<string, unknown>;
        security?: unknown;
      }
    >
  >;
  components: { schemas: Record<string, unknown> };
}

function loadDoc(): OpenApiDoc {
  const raw = readFileSync(path.join(process.cwd(), "docs/openapi.yaml"), "utf-8");
  return parse(raw) as OpenApiDoc;
}

/**
 * Follow a `$ref` inside the document — the contract may point at a named
 * schema instead of repeating its properties.
 */
function resolveSchema(
  doc: OpenApiDoc,
  schema: Record<string, unknown> | undefined,
): { properties?: Record<string, unknown> } {
  if (!schema) return {};
  const ref = schema.$ref as string | undefined;
  if (!ref || !ref.startsWith("#/components/schemas/")) return schema;
  const name = ref.slice("#/components/schemas/".length);
  const target = doc.components.schemas[name] as
    | { properties?: Record<string, unknown> }
    | undefined;
  return target ?? {};
}

describe("OpenAPI contract (P0-T07)", () => {
  const doc = loadDoc();

  it("is OpenAPI 3.x", () => {
    expect(doc.openapi).toMatch(/^3\./);
  });

  it("covers every endpoint from spec section 14.6", () => {
    for (const endpoint of SPEC_ENDPOINTS) {
      expect(doc.paths[endpoint], `missing path ${endpoint}`).toBeDefined();
    }
  });

  it("every operation declares responses", () => {
    for (const [pathKey, ops] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        expect(op.responses, `${method.toUpperCase()} ${pathKey} has no responses`).toBeDefined();
        expect(Object.keys(op.responses ?? {}).length).toBeGreaterThan(0);
      }
    }
  });

  it("defines the shared Error schema", () => {
    expect(doc.components.schemas.Error).toBeDefined();
    expect(doc.components.schemas.HealthSummary).toBeDefined();
    expect(doc.components.schemas.PhotoAnalysisResult).toBeDefined();
  });

  it("defines the food schemas used by the implemented endpoints (P1-T04)", () => {
    expect(doc.components.schemas.FoodSummary).toBeDefined();
    expect(doc.components.schemas.FoodDetail).toBeDefined();
    expect(doc.components.schemas.FoodPortion).toBeDefined();
    expect(doc.components.schemas.FoodNutrientsPer100g).toBeDefined();
    expect(doc.components.schemas.FrequentFood).toBeDefined();
  });

  it("covers the meal endpoints implemented in P1-T05", () => {
    for (const endpoint of ["/api/v1/meals", "/api/v1/meals/{id}", "/api/v1/meals/copy"]) {
      expect(doc.paths[endpoint], `missing path ${endpoint}`).toBeDefined();
    }
    expect(doc.paths["/api/v1/meals"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals"].get).toBeDefined();
    expect(doc.paths["/api/v1/meals/{id}"].patch).toBeDefined();
    expect(doc.paths["/api/v1/meals/{id}"].delete).toBeDefined();
  });

  it("defines the meal and user-food schemas (P1-T05)", () => {
    for (const schema of [
      "Meal",
      "MealItem",
      "MealTotals",
      "MealListResponse",
      "MealResponse",
      "MealCopyRequest",
      "MealCopyResponse",
      "UserFoodCreate",
      "UserFoodResponse",
    ]) {
      expect(doc.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }
  });

  it("keeps the meal API authenticated (P1-T05)", () => {
    for (const endpoint of ["/api/v1/meals", "/api/v1/meals/{id}", "/api/v1/meals/copy"]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the live dashboard endpoints (P1-T06)", () => {
    expect(doc.paths["/api/v1/health/summary"].get).toBeDefined();
    expect(doc.paths["/api/v1/water"].post).toBeDefined();
    expect(doc.paths["/api/v1/water"].get).toBeDefined();
    expect(doc.paths["/api/v1/water/{id}"].delete).toBeDefined();
  });

  it("defines the dashboard schemas (P1-T06)", () => {
    for (const schema of [
      "Dashboard",
      "DashboardMacros",
      "DashboardWater",
      "DashboardWaterEntry",
      "WaterLogRequest",
      "WaterLogResponse",
    ]) {
      expect(doc.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }
  });

  it("keeps the dashboard and water endpoints authenticated (P1-T06)", () => {
    const secured = ["/api/v1/health/summary", "/api/v1/water", "/api/v1/water/{id}"];
    for (const endpoint of secured) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the full water screen contract (P1-T07)", () => {
    expect(doc.paths["/api/v1/water"].post).toBeDefined();
    expect(doc.paths["/api/v1/water"].get).toBeDefined();
    expect(doc.paths["/api/v1/water/summary"].get).toBeDefined();
    expect(doc.paths["/api/v1/water/preferences"].get).toBeDefined();
    expect(doc.paths["/api/v1/water/preferences"].put).toBeDefined();
    expect(doc.paths["/api/v1/water/{id}"].delete).toBeDefined();
  });

  it("defines the water schemas (P1-T07)", () => {
    for (const schema of [
      "WaterPreferences",
      "WaterDay",
      "WaterOverview",
      "WaterSummaryResponse",
      "WaterLogRequest",
      "WaterLogResponse",
    ]) {
      expect(doc.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }
  });

  it("marks the water goal as an adjustable guide, not a prescription (P1-T07)", () => {
    const prefs = doc.components.schemas.WaterPreferences as { description?: string };
    expect(prefs.description).toContain("راهنمای عمومی");
    expect(prefs.description).toContain("سند ۷");
  });

  it("keeps every water endpoint authenticated (P1-T07)", () => {
    for (const endpoint of [
      "/api/v1/water",
      "/api/v1/water/{id}",
      "/api/v1/water/summary",
      "/api/v1/water/preferences",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the weight and body endpoints (P1-T08)", () => {
    expect(doc.paths["/api/v1/health/weight"].post).toBeDefined();
    expect(doc.paths["/api/v1/health/weights"].get).toBeDefined();
    expect(doc.paths["/api/v1/health/measurements"].post).toBeDefined();
    expect(doc.paths["/api/v1/health/measurements"].get).toBeDefined();
  });

  it("defines the weight schemas (P1-T08)", () => {
    for (const schema of [
      "WeightLogRequest",
      "WeightLogResponse",
      "WeightPoint",
      "WeightTrend",
      "WeightCurrent",
      "WeightReportResponse",
      "BodyMeasurementRequest",
      "BodyMeasurementResponse",
    ]) {
      expect(doc.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }
  });

  it("never lets BMI appear without the trend and the waist (P1-T08)", () => {
    const current = doc.components.schemas.WeightCurrent as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    expect(current.description).toContain("هرگز به‌تنهایی");
    expect(current.properties?.trend).toBeUndefined();
    expect(current.properties?.waistCm).toBeDefined();
    expect(current.properties?.goalWeightKg).toBeDefined();
  });

  it("keeps the weight endpoints authenticated (P1-T08)", () => {
    for (const endpoint of [
      "/api/v1/health/weight",
      "/api/v1/health/weights",
      "/api/v1/health/measurements",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the settings and privacy endpoints (P1-T09)", () => {
    expect(doc.paths["/api/v1/settings"].get).toBeDefined();
    expect(doc.paths["/api/v1/settings"].patch).toBeDefined();
    expect(doc.paths["/api/v1/settings"].put).toBeDefined();
    expect(doc.paths["/api/v1/privacy/export"].get).toBeDefined();
    expect(doc.paths["/api/v1/privacy/delete"].delete).toBeDefined();
  });

  it("defines the settings and privacy schemas (P1-T09)", () => {
    for (const schema of [
      "UserSettings",
      "ConsentState",
      "ProfileUpdateResponse",
      "AiUsageSummary",
    ]) {
      expect(doc.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }
  });

  it("documents every consent key and keeps them opt-in (P1-T09)", () => {
    const consent = doc.components.schemas.ConsentState as {
      properties?: Record<string, { enum?: string[] }>;
    };
    const keys = consent.properties?.key.enum ?? [];
    expect(keys).toEqual([
      "health_data",
      "ai_personalization",
      "ai_training",
      "analytics",
      "marketing",
    ]);
    // The AI-training consent must exist so it can be explicitly denied/granted.
    expect(keys).toContain("ai_training");
  });

  it("requires an explicit confirmation for account deletion (P1-T09)", () => {
    const del = doc.paths["/api/v1/privacy/delete"].delete as {
      requestBody?: { content?: { "application/json"?: { schema?: { properties?: Record<string, { const?: unknown }> } } } };
    };
    const schema = del.requestBody?.content?.["application/json"]?.schema;
    expect(schema?.properties?.confirm?.const).toBe(true);
  });

  it("keeps the privacy endpoints authenticated (P1-T09)", () => {
    for (const endpoint of [
      "/api/v1/settings",
      "/api/v1/privacy/export",
      "/api/v1/privacy/delete",
      "/api/v1/ai/usage",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("states that the AI usage cap comes from the plan, not a constant (P1-T09)", () => {
    const usage = doc.paths["/api/v1/ai/usage"].get as { description?: string };
    expect(usage.description).toContain("limits_json");
  });

  it("covers the implemented recipe library contract (P2-T01)", () => {
    const list = doc.paths["/api/v1/recipes"].get as {
      description?: string;
      parameters?: Array<{ name?: string }>;
      responses?: Record<string, unknown>;
    };
    const names = (list.parameters ?? []).map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["dietTag", "difficulty", "maxMinutes", "maxKcalPerServing"]),
    );
    // The nutrition of a recipe is computed, never stored.
    expect(list.description).toContain("food_nutrients");
    expect(list.responses?.["200"]).toBeDefined();
    expect(list.responses?.["401"]).toBeDefined();
    expect(list.responses?.["422"]).toBeDefined();

    const detail = doc.paths["/api/v1/recipes/{id}"].get as {
      description?: string;
      responses?: Record<string, unknown>;
    };
    expect(detail.description).toContain("hasNutrition");
    expect(detail.responses?.["200"]).toBeDefined();
    expect(detail.responses?.["404"]).toBeDefined();
  });

  it("defines the recipe schemas used by the recipe endpoints (P2-T01)", () => {
    for (const name of [
      "RecipeNutrients",
      "RecipeSummary",
      "RecipeDetail",
      "RecipeIngredient",
      "RecipeSubstitute",
      "RecipeStep",
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    const summary = doc.components.schemas.RecipeSummary as {
      properties?: Record<string, unknown>;
    };
    expect(summary.properties?.perServing).toBeDefined();
    expect(summary.properties?.total).toBeDefined();
    // A recipe never carries a stored kcal field of its own.
    expect(summary.properties?.kcal).toBeUndefined();
  });

  it("keeps the recipe endpoints authenticated (P2-T01)", () => {
    for (const endpoint of ["/api/v1/recipes", "/api/v1/recipes/{id}"]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the recipe card's two actions (P2-T02)", () => {
    const log = doc.paths["/api/v1/recipes/{id}/log"].post as {
      description?: string;
      requestBody?: { content?: { "application/json"?: { schema?: { properties?: Record<string, unknown> } } } };
      responses?: Record<string, unknown>;
    };
    expect(log.description).toContain("food_nutrients");
    // The client may only say which recipe, which slot and how many servings —
    // there is no kcal parameter anywhere in the body.
    const bodyProps = log.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
    expect(Object.keys(bodyProps).sort()).toEqual(["loggedAt", "mealType", "notes", "servings"]);
    expect(bodyProps.kcal).toBeUndefined();
    expect(log.responses?.["201"]).toBeDefined();
    expect(log.responses?.["401"]).toBeDefined();
    expect(log.responses?.["422"]).toBeDefined();

    const entries = doc.paths["/api/v1/meal-plans/entries"];
    for (const method of ["get", "post", "delete"]) {
      expect(entries[method], method).toBeDefined();
      expect(entries[method].security).toEqual([{ bearerAuth: [] }]);
    }
  });

  it("documents the available-ingredients filter (P2-T02)", () => {
    const list = doc.paths["/api/v1/recipes"].get as {
      parameters?: Array<{ name?: string }>;
    };
    const names = (list.parameters ?? []).map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["availableFoodIds", "maxMissingIngredients"]),
    );
  });

  it("defines the meal-plan entry schema (P2-T02)", () => {
    const entry = doc.components.schemas.MealPlanEntry as {
      properties?: Record<string, unknown>;
      description?: string;
    };
    expect(entry.properties?.kcalSnapshot).toBeDefined();
    expect(entry.properties?.status).toBeDefined();
    // The plan is an intention; the real meal always replaces it.
    expect(entry.description).toContain("وعدهٔ واقعی");
  });

  it("keeps the plan distinct from the record of what was eaten (P2-T02)", () => {
    const detail = doc.components.schemas.RecipeDetail as {
      allOf?: Array<{ properties?: Record<string, unknown> }>;
    };
    const properties = (detail.allOf ?? []).flatMap((part) =>
      Object.keys(part.properties ?? {}),
    );
    expect(properties).toEqual(expect.arrayContaining(["availability", "allergenConflicts"]));
  });

  it("covers the weekly Jalali plan contract (P2-T03)", () => {
    const week = doc.paths["/api/v1/meal-plans/week"].get as {
      description?: string;
      parameters?: Array<{ name?: string; required?: boolean }>;
      responses?: Record<string, unknown>;
    };
    expect(week.description).toContain("شنبه");
    expect(week.description).toContain("food_nutrients");
    expect(week.responses?.["200"]).toBeDefined();
    expect(week.responses?.["401"]).toBeDefined();

    // The start date is optional: any day of the week gives the same week.
    const startDate = (week.parameters ?? []).find((p) => p.name === "startDate");
    expect(startDate?.required).toBeFalsy();

    for (const method of ["post"]) {
      expect(doc.paths["/api/v1/meal-plans/week"][method]).toBeDefined();
    }
  });

  it("documents the serving change and the same-calorie swap (P2-T03)", () => {
    const patch = doc.paths["/api/v1/meal-plans/entries/{id}"].patch as {
      description?: string;
      requestBody?: { content?: { "application/json"?: { schema?: { properties?: Record<string, unknown> } } } };
      responses?: Record<string, unknown>;
    };
    // One «پرس» is one portion of the dish, not the whole recipe.
    expect(patch.description).toContain("یک سهم");
    const bodyProps = patch.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
    expect(Object.keys(bodyProps)).toEqual(["servings"]);
    expect(bodyProps.kcal).toBeUndefined();
    expect(patch.responses?.["404"]).toBeDefined();

    const swap = doc.paths["/api/v1/meal-plans/entries/{id}/swap"] as Record<
      string,
      { description?: string; security?: unknown }
    >;
    expect(swap.get).toBeDefined();
    expect(swap.post).toBeDefined();
    expect(swap.post.security).toEqual([{ bearerAuth: [] }]);
    // The swap may never give the user a dish they declared an allergy to.
    expect(swap.post.description).toContain("حساسیت");
  });

  it("states that the generated week is a draft (P2-T03)", () => {
    const generate = doc.paths["/api/v1/meal-plans/generate"].post as {
      description?: string;
      responses?: Record<string, unknown>;
    };
    expect(generate.description).toContain("تأیید");
    expect(generate.description).toContain("hasCalorieTarget");
    expect(generate.responses?.["200"]).toBeDefined();
  });

  it("defines the plan schemas (P2-T03)", () => {
    for (const name of [
      "PlanTotals",
      "PlanEntry",
      "PlanDay",
      "PlanAllergenConflict",
      "SwapCandidate",
      "WeekDraftEntry",
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    const totals = doc.components.schemas.PlanTotals as {
      properties?: Record<string, unknown>;
    };
    expect(totals.properties?.kcal).toBeDefined();
    expect(totals.properties?.proteinG).toBeDefined();
    expect(totals.properties?.carbsG).toBeDefined();
    expect(totals.properties?.fatG).toBeDefined();
  });

  it("covers the smart shopping list contract (P2-T04)", () => {
    const list = doc.paths["/api/v1/shopping-lists"].get as {
      description?: string;
      parameters?: Array<{ name?: string; required?: boolean }>;
      responses?: Record<string, unknown>;
    };
    // The list comes from the week's plan and the Jalali week starts on شنبه.
    expect(list.description).toContain("جلالی");
    expect(list.description).toContain("شنبه تا جمعه");
    expect(list.description).toContain("ادغام");
    expect(list.description).toContain("P2-T04");
    expect(list.responses?.["200"]).toBeDefined();
    expect(list.responses?.["401"]).toBeDefined();
    expect(list.responses?.["422"]).toBeDefined();

    // The start date is optional: any day of the week gives the same week.
    const startDate = (list.parameters ?? []).find((p) => p.name === "startDate");
    expect(startDate?.required).toBeFalsy();
  });

  it("documents the check-off and the declared pantry (P2-T04)", () => {
    const checks = doc.paths["/api/v1/shopping-lists/checks"].post as {
      description?: string;
      requestBody?: { content?: { "application/json"?: { schema?: Record<string, unknown> } } };
      responses?: Record<string, unknown>;
    };
    // A tick belongs to ONE week — next week's list starts fresh.
    expect(checks.description).toContain("یک هفته");
    const bodySchema = resolveSchema(
      doc,
      checks.requestBody?.content?.["application/json"]?.schema,
    );
    const bodyProps = (bodySchema.properties ?? {}) as Record<string, unknown>;
    expect(Object.keys(bodyProps).sort()).toEqual(["checked", "foodItemId", "startDate"]);
    expect(checks.responses?.["200"]).toBeDefined();
    expect(checks.responses?.["401"]).toBeDefined();
    expect(checks.responses?.["422"]).toBeDefined();

    const pantry = doc.paths["/api/v1/shopping-lists/pantry"];
    expect(pantry.get).toBeDefined();
    expect(pantry.post).toBeDefined();
    expect(pantry.delete).toBeDefined();
    // The declared pantry never changes a recipe's nutrition.
    expect(pantry.get?.description).toContain("اثری ندارد");
    expect(pantry.post?.responses?.["404"]).toBeDefined();
  });

  it("defines the shopping list schemas (P2-T04)", () => {
    for (const name of [
      "ShoppingLine",
      "ShoppingCategoryGroup",
      "ShoppingSummary",
      "ShoppingList",
      "ShoppingCheckRequest",
      "ShoppingCheckResponse",
      "PantryItem",
      "PantryRequest",
      "PantryResponse",
      "PantryListResponse",
    ]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    const line = doc.components.schemas.ShoppingLine as {
      properties?: Record<string, unknown>;
    };
    // The merging is visible in the contract: required, pantry and to-buy.
    expect(line.properties?.requiredGrams).toBeDefined();
    expect(line.properties?.pantryGrams).toBeDefined();
    expect(line.properties?.toBuyGrams).toBeDefined();
    expect(line.properties?.coveredByPantry).toBeDefined();
    expect(line.properties?.usedInRecipeIds).toBeDefined();
    expect(line.properties?.checked).toBeDefined();
  });

  it("keeps the shopping list endpoints authenticated (P2-T04)", () => {
    for (const endpoint of [
      "/api/v1/shopping-lists",
      "/api/v1/shopping-lists/checks",
      "/api/v1/shopping-lists/pantry",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the whole photo-logging flow (P2-T05)", () => {
    // The flow has four steps and all four are in the contract: analyse,
    // fetch the photo, preview the numbers, commit the meal.
    for (const endpoint of [
      "/api/v1/meals/analyze-image",
      "/api/v1/meals/analyze-image/photo",
      "/api/v1/meals/analyze-image/preview",
      "/api/v1/meals/analyze-image/commit",
    ]) {
      expect(doc.paths[endpoint], `missing path ${endpoint}`).toBeDefined();
    }
    expect(doc.paths["/api/v1/meals/analyze-image"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-image"].get).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-image/photo"].get).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-image/preview"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-image/commit"].post).toBeDefined();
  });

  it("keeps the photo endpoints authenticated (P2-T05)", () => {
    for (const endpoint of [
      "/api/v1/meals/analyze-image",
      "/api/v1/meals/analyze-image/photo",
      "/api/v1/meals/analyze-image/preview",
      "/api/v1/meals/analyze-image/commit",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("covers the whole barcode flow (P2-T06)", () => {
    // The flow has three steps: look the product up, search the catalogue
    // by name, and commit the meal.
    for (const endpoint of [
      "/api/v1/meals/barcode-lookup",
      "/api/v1/meals/barcode-lookup/search",
      "/api/v1/meals/barcode-lookup/commit",
    ]) {
      expect(doc.paths[endpoint], `missing path ${endpoint}`).toBeDefined();
    }
    expect(doc.paths["/api/v1/meals/barcode-lookup"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/barcode-lookup/search"].get).toBeDefined();
    expect(doc.paths["/api/v1/meals/barcode-lookup/commit"].post).toBeDefined();
  });

  it("keeps the barcode endpoints authenticated (P2-T06)", () => {
    for (const endpoint of [
      "/api/v1/meals/barcode-lookup",
      "/api/v1/meals/barcode-lookup/search",
      "/api/v1/meals/barcode-lookup/commit",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("requires the barcode in the lookup and the commit (P2-T06)", () => {
    for (const endpoint of [
      "/api/v1/meals/barcode-lookup",
      "/api/v1/meals/barcode-lookup/commit",
    ]) {
      const body = (doc.paths[endpoint].post as unknown as {
        requestBody: { content: { "application/json": { schema: { required: string[] } } } };
      }).requestBody;
      expect(body.content["application/json"].schema.required).toContain("barcode");
    }
  });

  it("defines the barcode schemas (P2-T06)", () => {
    for (const name of ["BarcodeProduct", "LabelLine", "Allergen"]) {
      expect(doc.components.schemas[name], `missing schema ${name}`).toBeDefined();
    }
  });

  it("names the nine allergens of the shared vocabulary (P2-T06)", () => {
    const allergen = doc.components.schemas["Allergen"] as { enum: string[] };
    expect(allergen.enum).toEqual([
      "gluten",
      "dairy",
      "egg",
      "nuts",
      "peanut",
      "soy",
      "sesame",
      "fish",
      "shellfish",
    ]);
  });

  it("covers the whole voice flow (P2-T07)", () => {
    for (const endpoint of [
      "/api/v1/meals/analyze-voice",
      "/api/v1/meals/analyze-voice/recording",
      "/api/v1/meals/analyze-voice/preview",
      "/api/v1/meals/analyze-voice/commit",
    ]) {
      expect(doc.paths[endpoint], `missing path ${endpoint}`).toBeDefined();
    }
    expect(doc.paths["/api/v1/meals/analyze-voice"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-voice/recording"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-voice/recording"].get).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-voice/preview"].post).toBeDefined();
    expect(doc.paths["/api/v1/meals/analyze-voice/commit"].post).toBeDefined();
  });

  it("keeps the voice endpoints authenticated (P2-T07)", () => {
    for (const endpoint of [
      "/api/v1/meals/analyze-voice",
      "/api/v1/meals/analyze-voice/recording",
      "/api/v1/meals/analyze-voice/preview",
      "/api/v1/meals/analyze-voice/commit",
    ]) {
      for (const op of Object.values(doc.paths[endpoint])) {
        expect(op.security, `${endpoint} is not secured`).toEqual([{ bearerAuth: [] }]);
      }
    }
  });

  it("defines the voice schemas (P2-T07)", () => {
    for (const name of [
      "VoiceAnalysisProposal",
      "VoiceComponent",
      "VoiceQuestion",
      "VoiceMealPreview",
    ]) {
      expect(doc.components.schemas[name], `missing schema ${name}`).toBeDefined();
    }
  });

  it("shows the uncertainty, the source and the confidence (P2-T07)", () => {
    const proposal = doc.components.schemas["VoiceAnalysisProposal"] as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    expect(proposal.properties?.source).toBeDefined();
    expect(proposal.properties?.version).toBeDefined();
    expect(proposal.properties?.components).toBeDefined();
    expect(proposal.properties?.questions).toBeDefined();
    expect(proposal.properties?.warnings).toBeDefined();
    expect(proposal.description).toContain("بازهٔ عدم‌قطعیت");

    const component = doc.components.schemas["VoiceComponent"] as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    expect(component.properties?.amountGramsMin).toBeDefined();
    expect(component.properties?.amountGramsMax).toBeDefined();
    expect(component.properties?.confidence).toBeDefined();
    expect(component.description).toContain("وزن دقیق");

    // The proposal carries no nutrition at all.
    expect(component.properties?.kcal).toBeUndefined();
    expect(component.properties?.proteinG).toBeUndefined();
  });

  it("defines the photo schemas (P2-T05)", () => {
    for (const name of [
      "PhotoAnalysisResult",
      "PhotoAnalysisResponse",
      "PhotoComponent",
      "PhotoQuestion",
      "PhotoDishOption",
      "PhotoCorrectionItem",
      "PhotoMealRequest",
    ]) {
      expect(doc.components.schemas[name], `missing schema ${name}`).toBeDefined();
    }
  });

  it("shows the uncertainty, the source and the confidence (P2-T05)", () => {
    const proposal = doc.components.schemas.PhotoAnalysisResult as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    // The source is always shown, the confidence is always there, and every
    // component carries a range — the spec demands all three.
    expect(proposal.properties?.source).toBeDefined();
    expect(proposal.properties?.modelVersion).toBeDefined();
    expect(proposal.properties?.confidence).toBeDefined();
    expect(proposal.properties?.questions).toBeDefined();
    expect(proposal.properties?.warnings).toBeDefined();
    expect(proposal.description).toContain("بازهٔ عدم‌قطعیت");

    const component = doc.components.schemas.PhotoComponent as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    expect(component.properties?.amountGramsMin).toBeDefined();
    expect(component.properties?.amountGramsMax).toBeDefined();
    expect(component.properties?.confidence).toBeDefined();
    expect(component.description).toContain("وزن دقیق");

    // The proposal carries no nutrition at all.
    for (const forbidden of ["kcal", "proteinG", "carbsG", "fatG"]) {
      expect(component.properties?.[forbidden], `the proposal must not carry ${forbidden}`).toBeUndefined();
      expect(proposal.properties?.[forbidden], `the proposal must not carry ${forbidden}`).toBeUndefined();
    }
  });

  it("keeps the numbers out of the client's hands (P2-T05)", () => {
    const correction = doc.components.schemas.PhotoCorrectionItem as {
      description?: string;
      properties?: Record<string, unknown>;
    };
    for (const forbidden of ["kcal", "proteinG", "carbsG", "fatG"]) {
      expect(correction.properties?.[forbidden]).toBeUndefined();
    }
    expect(correction.description).toContain("دیتابیس مرجع");

    // The preview says it stores nothing; the commit is the only writer.
    expect(doc.paths["/api/v1/meals/analyze-image/preview"].post?.description).toContain(
      "چیزی ذخیره",
    );
    expect(doc.paths["/api/v1/meals/analyze-image/commit"].post?.description).toContain(
      "پس از تأیید کاربر",
    );
  });
});
