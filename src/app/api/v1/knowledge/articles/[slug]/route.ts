import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { jsonError } from "@/server/http";
import { getArticleBySlug } from "@/server/knowledge-service";

/**
 * GET /api/v1/knowledge/articles/[slug]
 *
 * Reads one published Persian educational article in full.
 */
type Params = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const { slug } = await params;
  const article = await getArticleBySlug(slug);
  if (!article) {
    return jsonError("NOT_FOUND", "مقاله یافت نشد.", 404);
  }
  return NextResponse.json({ ok: true, article });
}
