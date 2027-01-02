/**
 * Knowledge center service (P5-T04, spec 11.9).
 *
 * Read-only access to the seeded Persian educational articles: listing
 * published articles with optional category/search filtering, and reading
 * one article by slug. Articles are reference content (not user data), so
 * there is no user scoping — editing from the admin panel lands in P6.
 */

import { and, eq, like, or, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { knowledgeArticles } from "@/data/schema";
import { KNOWLEDGE_CATEGORIES, type KnowledgeCategory } from "@/data/knowledge-seed.types";

export interface KnowledgeArticleView {
  id: string;
  slug: string;
  titleFa: string;
  summaryFa: string;
  category: KnowledgeCategory;
  readMinutes: number;
}

export interface KnowledgeArticleFull extends KnowledgeArticleView {
  bodyFa: string;
  version: string;
}

export class KnowledgeError extends Error {
  constructor(
    public code: string,
    messageFa: string,
    public status: number,
  ) {
    super(messageFa);
  }
}

function toView(row: typeof knowledgeArticles.$inferSelect): KnowledgeArticleView {
  return {
    id: row.id,
    slug: row.slug,
    titleFa: row.titleFa,
    summaryFa: row.summaryFa,
    category: row.category as KnowledgeCategory,
    readMinutes: row.readMinutes,
  };
}

/** List published articles with optional category and search filters. */
export async function listArticles(
  opts: { category?: string; search?: string } = {},
): Promise<KnowledgeArticleView[]> {
  if (
    opts.category &&
    !KNOWLEDGE_CATEGORIES.includes(opts.category as KnowledgeCategory)
  ) {
    throw new KnowledgeError(
      "VALIDATION_ERROR",
      "دسته‌بندی مقاله معتبر نیست.",
      422,
    );
  }
  const conds = [eq(knowledgeArticles.status, "published")];
  if (opts.category) {
    conds.push(eq(knowledgeArticles.category, opts.category));
  }
  if (opts.search) {
    // Escape LIKE wildcards so a literal % or _ in the query is matched as-is.
    const escaped = opts.search.replace(/[%_\\]/g, (c) => `\\${c}`);
    conds.push(
      or(
        like(knowledgeArticles.titleFa, `%${escaped}%`),
        like(knowledgeArticles.summaryFa, `%${escaped}%`),
      )!,
    );
  }
  const rows = await getDb()
    .select()
    .from(knowledgeArticles)
    .where(and(...conds))
    .orderBy(
      sql`${knowledgeArticles.sortOrder} ASC, ${knowledgeArticles.titleFa} ASC`,
    );
  return rows.map(toView);
}

/** Read one published article by slug. */
export async function getArticleBySlug(
  slug: string,
): Promise<KnowledgeArticleFull | null> {
  const row = await getDb()
    .select()
    .from(knowledgeArticles)
    .where(
      and(eq(knowledgeArticles.slug, slug), eq(knowledgeArticles.status, "published")),
    )
    .get();
  if (!row) return null;
  return { ...toView(row), bodyFa: row.bodyFa, version: row.version };
}

/** Count published articles, grouped by category (for the hub UI). */
export async function articleCategoryCounts(): Promise<Record<string, number>> {
  const rows = await getDb()
    .select({
      category: knowledgeArticles.category,
      count: sql<number>`count(*)`,
    })
    .from(knowledgeArticles)
    .where(eq(knowledgeArticles.status, "published"))
    .groupBy(knowledgeArticles.category);
  const out: Record<string, number> = {};
  for (const r of rows) out[r.category] = r.count;
  return out;
}

