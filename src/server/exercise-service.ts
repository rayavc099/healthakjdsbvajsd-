/**
 * P3-T01 — exercise service.
 *
 * Lists exercises from the database with optional filtering and returns a
 * single exercise by id with its media. All data comes from the database;
 * nothing is computed here.
 */
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import * as schema from "@/data/schema";
import type {
  ExerciseCategory,
  ExerciseDifficulty,
  ExerciseEquipment,
  ExerciseLocation,
  PrimaryMuscle,
} from "@/lib/exercise";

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

export interface ExerciseMediaItem {
  id: string;
  mediaType: "image" | "animation" | "video";
  url: string;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  licenseNote: string;
  licenseSource: string | null;
  sortOrder: number;
}

export interface ExerciseDetail extends ExerciseSummary {
  instructionsFa: string | null;
  breathingFa: string | null;
  commonMistakesFa: string | null;
  precautionsFa: string | null;
  media: ExerciseMediaItem[];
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

export async function listExercises(
  filter: ExerciseFilterInput = {},
): Promise<ExerciseSummary[]> {
  const db = getDb();

  const conditions = [eq(schema.exercises.status, "published")];

  if (filter.category) {
    conditions.push(eq(schema.exercises.category, filter.category));
  }
  if (filter.difficulty) {
    conditions.push(eq(schema.exercises.difficulty, filter.difficulty));
  }
  if (filter.muscle) {
    conditions.push(eq(schema.exercises.primaryMuscle, filter.muscle));
  }
  if (filter.equipment) {
    conditions.push(
      sql`${schema.exercises.equipmentJson} like ${`%${filter.equipment}%`}`,
    );
  }
  if (filter.locationType) {
    conditions.push(eq(schema.exercises.locationType, filter.locationType));
  }
  if (filter.search) {
    const q = `%${filter.search}%`;
    conditions.push(
      or(
        sql`${schema.exercises.nameFa} like ${q}`,
        sql`${schema.exercises.nameEn} like ${q}`,
      ) as unknown as import("drizzle-orm").SQL,
    );
  }

  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const offset = Math.max(filter.offset ?? 0, 0);

  const rows = await db
    .select({
      id: schema.exercises.id,
      nameFa: schema.exercises.nameFa,
      nameEn: schema.exercises.nameEn,
      descriptionFa: schema.exercises.descriptionFa,
      category: schema.exercises.category,
      primaryMuscle: schema.exercises.primaryMuscle,
      assistingMusclesJson: schema.exercises.assistingMusclesJson,
      difficulty: schema.exercises.difficulty,
      equipmentJson: schema.exercises.equipmentJson,
      locationType: schema.exercises.locationType,
    })
    .from(schema.exercises)
    .where(and(...conditions))
    .orderBy(asc(schema.exercises.nameFa))
    .limit(limit)
    .offset(offset);

  const exerciseIds = rows.map((r) => r.id);
  const mediaRows = exerciseIds.length > 0
    ? await db
        .select({
          exerciseId: schema.exerciseMedia.exerciseId,
          url: schema.exerciseMedia.url,
          mediaType: schema.exerciseMedia.mediaType,
          sortOrder: schema.exerciseMedia.sortOrder,
        })
        .from(schema.exerciseMedia)
        .where(
          inArray(schema.exerciseMedia.exerciseId, exerciseIds),
        )
        .orderBy(asc(schema.exerciseMedia.sortOrder))
    : [];

  const firstImageByExercise = new Map<string, string | null>();
  for (const m of mediaRows) {
    if (m.mediaType === "image" && !firstImageByExercise.has(m.exerciseId)) {
      firstImageByExercise.set(m.exerciseId, m.url);
    }
  }
  for (const id of exerciseIds) {
    if (!firstImageByExercise.has(id)) {
      firstImageByExercise.set(id, null);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    nameFa: r.nameFa,
    nameEn: r.nameEn,
    descriptionFa: r.descriptionFa,
    category: r.category as ExerciseCategory,
    primaryMuscle: r.primaryMuscle as PrimaryMuscle,
    difficulty: r.difficulty as ExerciseDifficulty,
    equipment: JSON.parse(r.equipmentJson ?? "[]") as ExerciseEquipment[],
    locationType: r.locationType as ExerciseLocation,
    imageUrl: firstImageByExercise.get(r.id) ?? null,
  }));
}

export async function getExercise(id: string): Promise<ExerciseDetail | null> {
  const db = getDb();

  const [exRow] = await db
    .select({
      id: schema.exercises.id,
      nameFa: schema.exercises.nameFa,
      nameEn: schema.exercises.nameEn,
      descriptionFa: schema.exercises.descriptionFa,
      category: schema.exercises.category,
      primaryMuscle: schema.exercises.primaryMuscle,
      assistingMusclesJson: schema.exercises.assistingMusclesJson,
      difficulty: schema.exercises.difficulty,
      equipmentJson: schema.exercises.equipmentJson,
      locationType: schema.exercises.locationType,
      instructionsFa: schema.exercises.instructionsFa,
      breathingFa: schema.exercises.breathingFa,
      commonMistakesFa: schema.exercises.commonMistakesFa,
      precautionsFa: schema.exercises.precautionsFa,
    })
    .from(schema.exercises)
    .where(eq(schema.exercises.id, id))
    .limit(1);
  if (!exRow) return null;

  const mediaRows = await db
    .select({
      id: schema.exerciseMedia.id,
      mediaType: schema.exerciseMedia.mediaType,
      url: schema.exerciseMedia.url,
      thumbnailUrl: schema.exerciseMedia.thumbnailUrl,
      durationSeconds: schema.exerciseMedia.durationSeconds,
      licenseNote: schema.exerciseMedia.licenseNote,
      licenseSource: schema.exerciseMedia.licenseSource,
      sortOrder: schema.exerciseMedia.sortOrder,
    })
    .from(schema.exerciseMedia)
    .where(eq(schema.exerciseMedia.exerciseId, id))
    .orderBy(asc(schema.exerciseMedia.sortOrder));

  const firstImage = mediaRows.find((m) => m.mediaType === "image")?.url ?? null;

  return {
    id: exRow.id,
    nameFa: exRow.nameFa,
    nameEn: exRow.nameEn,
    descriptionFa: exRow.descriptionFa,
    category: exRow.category as ExerciseCategory,
    primaryMuscle: exRow.primaryMuscle as PrimaryMuscle,
    difficulty: exRow.difficulty as ExerciseDifficulty,
    equipment: JSON.parse(exRow.equipmentJson ?? "[]") as ExerciseEquipment[],
    locationType: exRow.locationType as ExerciseLocation,
    imageUrl: firstImage,
    instructionsFa: exRow.instructionsFa,
    breathingFa: exRow.breathingFa,
    commonMistakesFa: exRow.commonMistakesFa,
    precautionsFa: exRow.precautionsFa,
    media: mediaRows.map((m) => ({
      id: m.id,
      mediaType: m.mediaType as "image" | "animation" | "video",
      url: m.url,
      thumbnailUrl: m.thumbnailUrl,
      durationSeconds: m.durationSeconds,
      licenseNote: m.licenseNote,
      licenseSource: m.licenseSource,
      sortOrder: m.sortOrder,
    })),
  };
}
