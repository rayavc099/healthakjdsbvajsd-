/**
 * GET /api/v1/exercises
 *
 * List published exercises with optional filtering: category, difficulty,
 * primary muscle, equipment, location type and search query.
 *
 * P3-T01 — exercise library (spec 8.2).
 */
import { getCurrentUser } from "@/server/auth";
import { listExercises } from "@/server/exercise-service";
import { jsonError } from "@/server/http";
import {
  EXERCISE_CATEGORIES,
  EXERCISE_DIFFICULTIES,
  EXERCISE_EQUIPMENT,
  EXERCISE_LOCATION,
  PRIMARY_MUSCLES,
  type ExerciseCategory,
  type ExerciseDifficulty,
  type ExerciseEquipment,
  type ExerciseLocation,
  type PrimaryMuscle,
} from "@/lib/exercise";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const category = url.searchParams.get("category") || undefined;
  const difficulty = url.searchParams.get("difficulty") || undefined;
  const muscle = url.searchParams.get("muscle") || undefined;
  const equipment = url.searchParams.get("equipment") || undefined;
  const locationType = url.searchParams.get("locationType") || undefined;
  const search = url.searchParams.get("search") || undefined;

  if (category && !EXERCISE_CATEGORIES.includes(category as never)) {
    return jsonError("VALIDATION_ERROR", "دسته‌بندی معتبر نیست.", 422);
  }
  if (difficulty && !EXERCISE_DIFFICULTIES.includes(difficulty as never)) {
    return jsonError("VALIDATION_ERROR", "سطح سختی معتبر نیست.", 422);
  }
  if (muscle && !PRIMARY_MUSCLES.includes(muscle as never)) {
    return jsonError("VALIDATION_ERROR", "عضله اصلی معتبر نیست.", 422);
  }
  if (equipment && !EXERCISE_EQUIPMENT.includes(equipment as never)) {
    return jsonError("VALIDATION_ERROR", "تجهیزات معتبر نیست.", 422);
  }
  if (locationType && !EXERCISE_LOCATION.includes(locationType as never)) {
    return jsonError("VALIDATION_ERROR", "مکان معتبر نیست.", 422);
  }

  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const limit = limitRaw == null ? undefined : Number(limitRaw);
  const offset = offsetRaw == null ? undefined : Number(offsetRaw);
  if ((limit != null && !Number.isInteger(limit)) || (offset != null && !Number.isInteger(offset))) {
    return jsonError("VALIDATION_ERROR", "حدود و آفست باید عدد صحیح باشند.", 422);
  }

  const items = await listExercises({
    category: (category as ExerciseCategory | undefined),
    difficulty: (difficulty as ExerciseDifficulty | undefined),
    muscle: (muscle as PrimaryMuscle | undefined),
    equipment: (equipment as ExerciseEquipment | undefined),
    locationType: (locationType as ExerciseLocation | undefined),
    search,
    limit,
    offset,
  });

  return Response.json({ ok: true, count: items.length, items });
}
