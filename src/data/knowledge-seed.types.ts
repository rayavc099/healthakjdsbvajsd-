/**
 * P5-T04 — knowledge center seed types.
 *
 * Shared types between the seed data file and the seed runner.
 */

export const KNOWLEDGE_CATEGORIES = [
  "calories",
  "protein",
  "fiber",
  "bmr_tdee",
  "water",
  "exercise_form",
] as const;
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export interface KnowledgeArticleStats {
  total: number;
  byCategory: Record<string, number>;
}
