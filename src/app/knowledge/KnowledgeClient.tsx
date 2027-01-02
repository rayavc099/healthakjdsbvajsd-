"use client";

/**
 * P5-T04 — personal knowledge center (spec 11.9).
 *
 * Short Persian educational articles: calories, protein, fiber, BMR/TDEE,
 * water and exercise form. Browse by category, search, and read full
 * articles. Content is general wellness education — no medical claims.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import styles from "./knowledge.module.css";

interface ArticleView {
  id: string;
  slug: string;
  titleFa: string;
  summaryFa: string;
  category: string;
  readMinutes: number;
}

interface ArticleFull extends ArticleView {
  bodyFa: string;
  version: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  calories: "کالری",
  protein: "پروتئین",
  fiber: "فیبر",
  bmr_tdee: "BMR و TDEE",
  water: "آب",
  exercise_form: "فرم حرکات",
};

export function KnowledgeClient() {
  const [articles, setArticles] = useState<ArticleView[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [category, setCategory] = useState<string>("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<ArticleFull | null>(null);

  const load = useCallback(async (cat: string, q: string) => {
    const params = new URLSearchParams();
    if (cat) params.set("category", cat);
    if (q) params.set("search", q);
    const res = await fetch(`/api/v1/knowledge/articles?${params.toString()}`);
    if (res.status === 401) {
      window.location.href = "/login?next=/knowledge";
      return;
    }
    setLoading(false);
    if (!res.ok) return;
    const body = await res.json();
    setArticles(body.articles ?? []);
    setCategories(body.categories ?? []);
    setCounts(body.counts ?? {});
  }, []);

  useEffect(() => {
    void load(category, search);
  }, [load, category, search]);

  async function openArticle(slug: string) {
    const res = await fetch(`/api/v1/knowledge/articles/${slug}`);
    if (!res.ok) return;
    const body = await res.json();
    setActive(body.article as ArticleFull);
  }

  if (active) {
    return (
      <div className={styles.wrap}>
        <Card className={styles.card}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
            <Button variant="ghost" size="md" onClick={() => setActive(null)}>
              بازگشت به فهرست
            </Button>
            <Chip tone="neutral">{CATEGORY_LABELS[active.category] ?? active.category}</Chip>
          </div>
          <div className={styles.reader}>
            <div>
              <h2 className={styles.readerTitle}>{active.titleFa}</h2>
              <p className={styles.readerMeta}>
                {active.readMinutes} دقیقه خواندن · نسخه {active.version}
              </p>
            </div>
            <p className={styles.readerBody}>{active.bodyFa}</p>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <Card className={styles.card}>
        <h2 className={styles.title}>مرکز دانش</h2>
        <p className={styles.hint}>
          آموزش‌های کوتاه و کاربردی درباره کالری، پروتئین، فیبر، BMR و TDEE، آب و فرم حرکات.
        </p>
        <div className={styles.chipRow}>
          <button
            className={styles.articleItem}
            style={{ padding: "0.4rem 0.75rem", width: "auto" }}
            onClick={() => setCategory("")}
          >
            <span className={styles.articleTitle}>همه</span>
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              className={styles.articleItem}
              style={{ padding: "0.4rem 0.75rem", width: "auto" }}
              onClick={() => setCategory(category === cat ? "" : cat)}
            >
              <span className={styles.articleTitle}>{CATEGORY_LABELS[cat] ?? cat}</span>
              {counts[cat] != null && (
                <span className={styles.articleSummary}>{counts[cat]} مقاله</span>
              )}
            </button>
          ))}
        </div>
        <input
                    style={{
            width: "100%",
            border: "1px solid var(--border, #d9e2d3)",
            borderRadius: 10,
            padding: "0.55rem 0.7rem",
            fontSize: 14,
            fontFamily: "inherit",
          }}
          placeholder="جستجو در عنوان یا متن خلاصه…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Card>

      <Card className={styles.card}>
        <div className={styles.card} style={{ gap: "0.6rem" }}>
          {loading && <p className={styles.hint}>در حال بارگذاری مقالات…</p>}
          {!loading && articles.length === 0 && (
            <p className={styles.hint}>هیچ مقاله‌ای با اینกรอง پیدا نشد.</p>
          )}
          {articles.map((article) => (
            <button
              key={article.slug}
              className={styles.articleItem}
              onClick={() => void openArticle(article.slug)}
            >
              <span className={styles.articleTitle}>{article.titleFa}</span>
              <span className={styles.articleSummary}>{article.summaryFa}</span>
              <span className={styles.articleSummary}>
                {CATEGORY_LABELS[article.category] ?? article.category} · {article.readMinutes} دقیقه
              </span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
