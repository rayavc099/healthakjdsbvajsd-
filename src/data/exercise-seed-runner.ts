/**
 * P3-T01 — reusable exercise seeding.
 *
 * Idempotent: stable ids (slugs) + upserts. Safe to re-run after corrections.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import EXERCISES from "./exercise-seed-data";
import { seedExerciseStats } from "./exercise-seed.types";

export async function seedExercises(
  db: BetterSQLite3Database<typeof schema>,
) {
  let mediaCount = 0;

  for (const exercise of EXERCISES) {
    await db
      .insert(schema.exercises)
      .values({
        id: exercise.id,
        nameFa: exercise.nameFa,
        nameEn: exercise.nameEn,
        descriptionFa: exercise.descriptionFa,
        category: exercise.category,
        primaryMuscle: exercise.primaryMuscle,
        assistingMusclesJson: JSON.stringify(exercise.assistingMuscles),
        difficulty: exercise.difficulty,
        equipmentJson: JSON.stringify(exercise.equipment),
        locationType: exercise.locationType,
        instructionsFa: exercise.instructionsFa,
        breathingFa: exercise.breathingFa,
        commonMistakesFa: exercise.commonMistakesFa,
        precautionsFa: exercise.precautionsFa,
        status: exercise.status,
        verifiedBy: exercise.verifiedBy,
      })
      .onConflictDoUpdate({
        target: schema.exercises.id,
        set: {
          nameFa: exercise.nameFa,
          nameEn: exercise.nameEn,
          descriptionFa: exercise.descriptionFa,
          category: exercise.category,
          primaryMuscle: exercise.primaryMuscle,
          assistingMusclesJson: JSON.stringify(exercise.assistingMuscles),
          difficulty: exercise.difficulty,
          equipmentJson: JSON.stringify(exercise.equipment),
          locationType: exercise.locationType,
          instructionsFa: exercise.instructionsFa,
          breathingFa: exercise.breathingFa,
          commonMistakesFa: exercise.commonMistakesFa,
          precautionsFa: exercise.precautionsFa,
          status: exercise.status,
          verifiedBy: exercise.verifiedBy,
        },
      });

    // Replace media wholesale: seed is the source of truth.
    await db.delete(schema.exerciseMedia).where(
      eq(schema.exerciseMedia.exerciseId, exercise.id),
    );

    for (const [index, m] of exercise.media.entries()) {
      mediaCount += 1;
      await db.insert(schema.exerciseMedia).values({
        id: `${exercise.id}__media_${index}`,
        exerciseId: exercise.id,
        mediaType: m.mediaType,
        url: m.url,
        thumbnailUrl: m.thumbnailUrl,
        mimeType: null,
        durationSeconds: m.durationSeconds,
        licenseNote: m.licenseNote,
        licenseSource: m.licenseSource,
        sortOrder: m.sortOrder ?? index,
      });
    }
  }

  return seedExerciseStats(EXERCISES);
}
