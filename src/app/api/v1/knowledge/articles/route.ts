import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import {
  KnowledgeError,
  articleCategoryCounts,
  listArticles,
} from "@/server/knowledge-service";
import { KNOWLEDGE_CATEGORIES } from "@/data/knowledge-seed.types";

/**
 * GET /api/v1/knowledge/articles?category=&search=
 *
 * P5-T04 — personal knowledge center (spec 11.9). Lists the published
 * Persian educational articles with optional category and search filters.
 * Reference content: read-only in P5; editing from the admin panel lands
 * in P6.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const url = new URL(request.url);
  const category = url.searchParams.get("category") || undefined;
  const search = url.searchParams.get("search") || undefined;

  try {
    const articles = await listArticles({ category, search });
    const counts = await articleCategoryCounts();
    return NextResponse.json({
      ok: true,
      articles,
      categories: KNOWLEDGE_CATEGORIES,
      counts,
    });
  } catch (err) {
    if (err instanceof KnowledgeError) {
      return jsonError(err.code, err.message, err.status);
    }
    return jsonError("INTERNAL_ERROR", "خطای غیرمنتظر در سرویس دانش.", 500);
  }
}
