import { getCurrentUser } from "@/server/auth";
import { listRecipes } from "@/server/recipe-service";
import { jsonError } from "@/server/http";
import { RECIPE_DIFFICULTIES, RECIPE_DIET_TAGS } from "@/lib/recipe";

/**
 * GET /api/v1/recipes
 * The recipe library (P2-T01, spec 6.1). Filters: diet tag, total minutes,
 * difficulty and max kcal per serving. Nutrition is computed on the server
 * from the reference food database — the client never sends or receives a
 * stored kcal for a recipe.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const dietTag = url.searchParams.get("dietTag");
  const difficulty = url.searchParams.get("difficulty");
  const maxMinutesRaw = url.searchParams.get("maxMinutes");
  const maxKcalRaw = url.searchParams.get("maxKcalPerServing");
  const availableRaw = url.searchParams.get("availableFoodIds");
  const maxMissingRaw = url.searchParams.get("maxMissingIngredients");

  if (dietTag && !RECIPE_DIET_TAGS.includes(dietTag as never)) {
    return jsonError("VALIDATION_ERROR", "برچسب رژیم معتبر نیست.", 422);
  }
  if (difficulty && !RECIPE_DIFFICULTIES.includes(difficulty as never)) {
    return jsonError("VALIDATION_ERROR", "سطح سختی معتبر نیست.", 422);
  }

  const maxMinutes = maxMinutesRaw == null ? null : Number(maxMinutesRaw);
  const maxKcalPerServing = maxKcalRaw == null ? null : Number(maxKcalRaw);
  if (maxMinutes != null && (!Number.isFinite(maxMinutes) || maxMinutes < 0)) {
    return jsonError("VALIDATION_ERROR", "حداکثر زمان باید عدد مثبت باشد.", 422);
  }
  if (maxKcalPerServing != null && (!Number.isFinite(maxKcalPerServing) || maxKcalPerServing < 0)) {
    return jsonError("VALIDATION_ERROR", "حداکثر کالری باید عدد مثبت باشد.", 422);
  }

  // «مواد موجود» — the foods the user says they have at home. Only reference
  // food ids are accepted; a private food of another user is never visible.
  const availableFoodIds = availableRaw
    ? availableRaw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    : null;
  const maxMissingIngredients = maxMissingRaw == null ? null : Number(maxMissingRaw);
  if (
    maxMissingIngredients != null &&
    (!Number.isFinite(maxMissingIngredients) || maxMissingIngredients < 0)
  ) {
    return jsonError("VALIDATION_ERROR", "تعداد مواد کم‌شده باید عدد مثبت باشد.", 422);
  }

  const recipes = await listRecipes({
    dietTag: dietTag || null,
    difficulty: difficulty || null,
    maxMinutes: maxMinutes ?? null,
    maxKcalPerServing: maxKcalPerServing ?? null,
    availableFoodIds,
    maxMissingIngredients,
  });

  return Response.json({ ok: true, count: recipes.length, items: recipes });
}
