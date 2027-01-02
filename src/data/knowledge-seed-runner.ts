/**
 * P5-T04 — reusable knowledge-center seeding.
 *
 * Idempotent: stable slugs + upserts. Safe to re-run after content
 * corrections, exactly like the exercise/food catalogues.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { KNOWLEDGE_SEED } from "./knowledge-seed-data";
import type { KnowledgeArticleStats } from "./knowledge-seed.types";

export async function seedKnowledgeArticles(
  db: BetterSQLite3Database<typeof schema>,
) {
  for (const article of KNOWLEDGE_SEED) {
    await db
      .insert(schema.knowledgeArticles)
      .values({
        id: article.slug,
        slug: article.slug,
        titleFa: article.titleFa,
        summaryFa: article.summaryFa,
        category: article.category,
        bodyFa: article.bodyFa,
        readMinutes: article.readMinutes,
        sortOrder: article.sortOrder,
        status: "published",
      })
      .onConflictDoUpdate({
        target: schema.knowledgeArticles.slug,
        set: {
          titleFa: article.titleFa,
          summaryFa: article.summaryFa,
          category: article.category,
          bodyFa: article.bodyFa,
          readMinutes: article.readMinutes,
          sortOrder: article.sortOrder,
          status: "published",
          updatedAt: new Date(),
        },
      });
  }

  const byCategory: Record<string, number> = {};
  for (const article of KNOWLEDGE_SEED) {
    byCategory[article.category] = (byCategory[article.category] ?? 0) + 1;
  }
  return {
    total: KNOWLEDGE_SEED.length,
    byCategory,
  } satisfies KnowledgeArticleStats;
}
