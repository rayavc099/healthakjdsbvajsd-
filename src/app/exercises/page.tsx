/**
 * P3-T01 — exercise library page.
 *
 * Lists exercises with filter chips for category, difficulty and muscle.
 * Server-side rendering with URL params for shareable filtered views.
 */
import { redirect } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, Chip, ExerciseMedia, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { listExercises } from "@/server/exercise-service";
import {
  EXERCISE_CATEGORIES,
  EXERCISE_CATEGORY_FA,
  EXERCISE_DIFFICULTIES,
  EXERCISE_DIFFICULTY_FA,
  PRIMARY_MUSCLE_FA,
  type ExerciseCategory,
  type ExerciseDifficulty,
  type PrimaryMuscle,
} from "@/lib/exercise";
import { formatFaNumber } from "@/lib/fa";
import styles from "./exercises.module.css";

interface SearchParams {
  category?: string | string[];
  difficulty?: string | string[];
  muscle?: string | string[];
  equipment?: string | string[];
  locationType?: string | string[];
  search?: string | string[];
}

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function ExercisesPage({
  searchParams,
}: { searchParams: Promise<SearchParams> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/exercises");

  const params = await searchParams;
  const category = first(params.category);
  const difficulty = first(params.difficulty);
  const muscle = first(params.muscle);
  const equipment = first(params.equipment);
  const locationType = first(params.locationType);
  const search = first(params.search);

  const exercises = await listExercises({
    category: EXERCISE_CATEGORIES.includes(category as never)
      ? (category as ExerciseCategory)
      : null,
    difficulty: EXERCISE_DIFFICULTIES.includes(difficulty as never)
      ? (difficulty as ExerciseDifficulty)
      : null,
    muscle: PRIMARY_MUSCLE_FA[muscle as PrimaryMuscle]
      ? (muscle as PrimaryMuscle)
      : null,
    equipment: (equipment || undefined) as
      | "bodyweight"
      | "dumbbell"
      | "band"
      | "barbell"
      | "kettlebell"
      | "machine"
      | "medicine_ball"
      | "jump_rope"
      | "pull_up_bar"
      | "none"
      | undefined,
    locationType: (locationType || undefined) as
      | "home"
      | "gym"
      | "both"
      | undefined,
    search: search || undefined,
  });

  return (
    <>
      <ScreenHeader
        title="کتابخانه حرکات"
        subtitle={`${formatFaNumber(exercises.length)} حرکت · هر움 در دیتابیس مرجع`}
      />
      <main className={styles.main}>
        <div className={styles.filterRow}>
          <label className={styles.fieldLabel}>دسته‌بندی</label>
          <select className={styles.select} onChange={(e) => {
            const v = e.target.value;
            if (v) {
              const url = new URL(window.location.href);
              url.searchParams.set("category", v);
              window.location.href = url.toString();
            }
          }}>
            <option value="">همه</option>
            {EXERCISE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {EXERCISE_CATEGORY_FA[c]}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.filterRow}>
          <label className={styles.fieldLabel}>سطح سختی</label>
          <select className={styles.select} onChange={(e) => {
            const v = e.target.value;
            if (v) {
              const url = new URL(window.location.href);
              url.searchParams.set("difficulty", v);
              window.location.href = url.toString();
            }
          }}>
            <option value="">همه</option>
            {EXERCISE_DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {EXERCISE_DIFFICULTY_FA[d]}
              </option>
            ))}
          </select>
        </div>

        {exercises.length === 0 ? (
          <Card soft className={styles.empty}>
            <p className={styles.emptyTitle}>حرکتی با این فیلترها پیدا نشد.</p>
          </Card>
        ) : (
          <ul className={styles.exerciseGrid}>
            {exercises.map((ex) => (
              <li key={ex.id} className={styles.exerciseItem}>
                <Card className={styles.exerciseCard}>
                  <Link href={`/exercises/${ex.id}`} className={styles.cardLink}>
                    <ExerciseMedia
                      media={ex.imageUrl
                        ? [
                            {
                              mediaType: "image",
                              url: ex.imageUrl,
                              thumbnailUrl: null,
                              durationSeconds: null,
                              licenseNote: "",
                              licenseSource: null,
                              sortOrder: 0,
                            },
                          ]
                        : []}
                      nameFa={ex.nameFa}
                    />
                    <div className={styles.exerciseHead}>
                      <h3 className={styles.exerciseName}>{ex.nameFa}</h3>
                      <Chip tone="mint">
                        {formatFaNumber(1)}
                      </Chip>
                    </div>
                    <div className={styles.exerciseMeta}>
                      <span className={styles.metaItem}>
                        {EXERCISE_CATEGORY_FA[ex.category as ExerciseCategory]}
                      </span>
                      <span className={styles.metaItem}>
                        {EXERCISE_DIFFICULTY_FA[ex.difficulty as ExerciseDifficulty]}
                      </span>
                      <span className={styles.metaItem}>
                        {PRIMARY_MUSCLE_FA[ex.primaryMuscle as PrimaryMuscle]}
                      </span>
                    </div>
                    <p className={styles.exerciseDesc}>
                      {ex.descriptionFa}
                    </p>
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
