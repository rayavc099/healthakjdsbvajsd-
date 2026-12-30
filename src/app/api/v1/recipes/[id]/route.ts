import { getCurrentUser } from "@/server/auth";
import { availability, getRecipe } from "@/server/recipe-service";
import { jsonError } from "@/server/http";
import { allergenConflicts, matchUserAllergens } from "@/lib/recipe";
import { getUserAllergies } from "@/server/profile-service";

/**
 * GET /api/v1/recipes/{id}
 * The recipe card (P2-T01, spec 6.1): ingredients, steps, substitutes, diet
 * tags and allergens, plus the nutrition of ONE serving computed from the
 * reference food database.
 *
 * When the client says which foods are on hand (`availableFoodIds`), the
 * card also reports what is missing; the card always reports which of the
 * recipe's allergens conflict with the user's own declared allergies.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { id } = await context.params;
  const recipe = await getRecipe(id);
  if (!recipe) return jsonError("NOT_FOUND", "رسپی پیدا نشد.", 404);

  // A recipe whose reference food is missing keeps zero nutrition rather than
  // inventing a number — the UI is told so it can say "نامشخص".
  const hasNutrition = recipe.total.kcal > 0;

  const url = new URL(request.url);
  const availableRaw = url.searchParams.get("availableFoodIds");
  const availableFoodIds = availableRaw
    ? availableRaw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    : [];

  const userAllergens = matchUserAllergens(await getUserAllergies(user.id));

  return Response.json({
    ok: true,
    recipe: {
      ...recipe,
      hasNutrition,
      availability: availability(recipe, availableFoodIds),
      allergenConflicts: allergenConflicts(recipe.allergens, userAllergens),
    },
  });
}
