/**
 * P3-T01 — exercise domain rules.
 *
 * Pure logic only — no DB, no UI. Validates exercise categories, muscles,
 * difficulties and equipment against fixed vocabularies so the client and
 * server always agree on what values are legal.
 */

export const EXERCISE_CATEGORIES = [
  "strength",
  "cardio",
  "yoga",
  "flexibility",
  "pilates",
  "functional",
  "bodyweight",
] as const;

export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];

export const EXERCISE_CATEGORY_FA: Record<ExerciseCategory, string> = {
  strength: "تقویت",
  cardio: "کاردیو",
  yoga: "یوگا",
  flexibility: "لچک",
  pilates: "پیلاتس",
  functional: "عملیاتی",
  bodyweight: "وزن بدن",
};

export const EXERCISE_DIFFICULTIES = ["beginner", "intermediate", "advanced"] as const;

export type ExerciseDifficulty = (typeof EXERCISE_DIFFICULTIES)[number];

export const EXERCISE_DIFFICULTY_FA: Record<ExerciseDifficulty, string> = {
  beginner: "مبتدی",
  intermediate: "میان‌مدت",
  advanced: "پیشرفته",
};

export const EXERCISE_EQUIPMENT = [
  "bodyweight",
  "dumbbell",
  "band",
  "barbell",
  "kettlebell",
  "machine",
  "medicine_ball",
  "jump_rope",
  "pull_up_bar",
  "none",
] as const;

export type ExerciseEquipment = (typeof EXERCISE_EQUIPMENT)[number];

export const EXERCISE_LOCATION = ["home", "gym", "both"] as const;

export type ExerciseLocation = (typeof EXERCISE_LOCATION)[number];

export const EXERCISE_LOCATION_FA: Record<ExerciseLocation, string> = {
  home: "خانه",
  gym: "باشگاه",
  both: "هر دو",
};

export const PRIMARY_MUSCLES = [
  "chest",
  "back",
  "legs",
  "shoulders",
  "arms",
  "abs",
  "glutes",
  "calves",
] as const;

export type PrimaryMuscle = (typeof PRIMARY_MUSCLES)[number];

export const PRIMARY_MUSCLE_FA: Record<PrimaryMuscle, string> = {
  chest: "سینه",
  back: "پشت",
  legs: "پا",
  shoulders: "شنک",
  arms: "بازو",
  abs: "بطن",
  glutes: "سرтанه",
  calves: "ساق",
};

export function isExerciseCategory(value: unknown): value is ExerciseCategory {
  return typeof value === "string" && (EXERCISE_CATEGORIES as readonly string[]).includes(value);
}

export function isExerciseDifficulty(value: unknown): value is ExerciseDifficulty {
  return typeof value === "string" && (EXERCISE_DIFFICULTIES as readonly string[]).includes(value);
}

export function isExerciseEquipment(value: unknown): value is ExerciseEquipment {
  return typeof value === "string" && (EXERCISE_EQUIPMENT as readonly string[]).includes(value);
}

export function isExerciseLocation(value: unknown): value is ExerciseLocation {
  return typeof value === "string" && (EXERCISE_LOCATION as readonly string[]).includes(value);
}

export function isPrimaryMuscle(value: unknown): value is PrimaryMuscle {
  return typeof value === "string" && (PRIMARY_MUSCLES as readonly string[]).includes(value);
}

/** Minimal client-facing shape returned by the API list. */
export interface ExerciseSummary {
  id: string;
  nameFa: string;
  nameEn: string | null;
  descriptionFa: string | null;
  category: ExerciseCategory;
  primaryMuscle: PrimaryMuscle;
  difficulty: ExerciseDifficulty;
  equipment: ExerciseEquipment[];
  locationType: ExerciseLocation;
  imageUrl: string | null;
}

/** Full detail returned by the API detail endpoint. */
export interface ExerciseDetail extends ExerciseSummary {
  assistingMuscles: PrimaryMuscle[];
  instructionsFa: string | null;
  breathingFa: string | null;
  commonMistakesFa: string | null;
  precautionsFa: string | null;
  media: Array<{
    id: string;
    mediaType: "image" | "animation" | "video";
    url: string;
    thumbnailUrl: string | null;
    durationSeconds: number | null;
    licenseNote: string;
    licenseSource: string | null;
    sortOrder: number;
  }>;
}

export interface ExerciseFilterInput {
  category?: ExerciseCategory | null;
  difficulty?: ExerciseDifficulty | null;
  muscle?: PrimaryMuscle | null;
  equipment?: ExerciseEquipment | null;
  locationType?: ExerciseLocation | null;
  search?: string | null;
  limit?: number;
  offset?: number;
}
