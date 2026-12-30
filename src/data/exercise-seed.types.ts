/**
 * P3-T01 — exercise seed types.
 *
 * Shared types between the seed data file and the seed runner.
 */

import {
  ExerciseCategory,
  ExerciseDifficulty,
  ExerciseEquipment,
  ExerciseLocation,
  PrimaryMuscle,
} from "@/lib/exercise";

export interface SeedExerciseMedia {
  mediaType: "image" | "animation" | "video";
  url: string;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  licenseNote: string;
  licenseSource: string | null;
  sortOrder?: number;
}

export interface SeedExerciseInput {
  slug: string;
  nameFa: string;
  nameEn: string | null;
  descriptionFa: string | null;
  category: ExerciseCategory;
  primaryMuscle: PrimaryMuscle;
  assistingMuscles: PrimaryMuscle[];
  difficulty: ExerciseDifficulty;
  equipment: ExerciseEquipment[];
  locationType: ExerciseLocation;
  instructionsFa: string | null;
  breathingFa: string | null;
  commonMistakesFa: string | null;
  precautionsFa: string | null;
  status: string;
  verifiedBy: string | null;
  media: SeedExerciseMedia[];
}

export interface SeedExercise extends SeedExerciseInput {
  id: string;
}

export function defineExercise(input: SeedExerciseInput): SeedExercise {
  return {
    id: input.slug,
    ...input,
  };
}

export interface SeedExerciseStats {
  total: number;
  byCategory: Record<string, number>;
  byDifficulty: Record<string, number>;
}

export function seedExerciseStats(
  exercises: SeedExercise[],
): SeedExerciseStats {
  const byCategory: Record<string, number> = {};
  const byDifficulty: Record<string, number> = {};
  for (const e of exercises) {
    byCategory[e.category] = (byCategory[e.category] ?? 0) + 1;
    byDifficulty[e.difficulty] = (byDifficulty[e.difficulty] ?? 0) + 1;
  }
  return { total: exercises.length, byCategory, byDifficulty };
}

export const EXERCISE_SEED_VERSION = "v1";
