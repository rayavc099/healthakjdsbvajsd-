/**
 * P3-T02 — exercise detail page with media.
 *
 * Shows exercise media (image + animation with license), instructions,
 * breathing cues, common mistakes and precautions. All content comes from
 * the database.
 */
import { redirect } from "next/navigation";
import { BottomNav, Card, Chip, ExerciseMedia, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getExercise } from "@/server/exercise-service";
import type { ExerciseDetail } from "@/server/exercise-service";
import {
  EXERCISE_CATEGORY_FA,
  EXERCISE_DIFFICULTY_FA,
  EXERCISE_LOCATION_FA,
  PRIMARY_MUSCLE_FA,
} from "@/lib/exercise";
import styles from "./exercise.module.css";

export default async function ExercisePage({
  params,
}: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/exercises");

  const { id } = await params;
  const exercise: ExerciseDetail | null = await getExercise(id);
  if (!exercise) redirect("/exercises");

  return (
    <>
      <ScreenHeader
        title={exercise.nameFa}
        subtitle={exercise.descriptionFa ?? undefined}
      />
      <main className={styles.main}>
        <div className={styles.exerciseHead}>
          <div className={styles.info}>
            <h1 className={styles.exerciseName}>{exercise.nameFa}</h1>
            <div className={styles.metaRow}>
              <span className={styles.metaItem}>
                {EXERCISE_CATEGORY_FA[exercise.category]}
              </span>
              <span className={styles.metaItem}>
                {EXERCISE_DIFFICULTY_FA[exercise.difficulty]}
              </span>
              <span className={styles.metaItem}>
                {EXERCISE_LOCATION_FA[exercise.locationType]}
              </span>
              <span className={styles.metaItem}>
                {PRIMARY_MUSCLE_FA[exercise.primaryMuscle]}
              </span>
            </div>
          </div>
          {exercise.media.length > 0 && (
            <div className={styles.imageSide}>
              <ExerciseMedia
                media={exercise.media}
                nameFa={exercise.nameFa}
                showLicense
              />
            </div>
          )}
        </div>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>نحوه انجام حرکت</h2>
          <p className={styles.sectionText}>
            {exercise.instructionsFa ?? "دستورالعملی ثبت نشده است."}
          </p>
        </section>

        {exercise.breathingFa && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>نفس‌دهی</h2>
            <p className={styles.sectionText}>{exercise.breathingFa}</p>
          </section>
        )}

        {exercise.commonMistakesFa && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>خطاهای رایج</h2>
            <p className={styles.sectionText}>{exercise.commonMistakesFa}</p>
          </section>
        )}

        {exercise.precautionsFa && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>احتیاط‌ها</h2>
            <p className={styles.sectionText}>{exercise.precautionsFa}</p>
          </section>
        )}
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
