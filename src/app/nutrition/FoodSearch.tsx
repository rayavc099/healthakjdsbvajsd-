"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Card, Chip } from "@/components/ui";
import { categoryLabelFa, preparationLabelFa, verificationLabelFa } from "@/lib/food-labels";
import { toFaDigits } from "@/lib/fa";
import styles from "./nutrition.module.css";

interface FoodItem {
  id: string;
  nameFa: string;
  nameEn: string | null;
  category: string;
  preparationMethod: string;
  verificationStatus: string;
  kcalPer100g: number;
  proteinPer100g: number;
  matchedByAlias: boolean;
  matchedAlias: string | null;
}

interface CategoryOption {
  category: string;
  count: number;
}

/**
 * Persian food search (P1-T04).
 * Queries GET /api/v1/foods/search with a short debounce so typing feels
 * instant while the server does the normalized matching + ranking.
 */
export function FoodSearch({ categories }: { categories: CategoryOption[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [items, setItems] = useState<FoodItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const requestId = useRef(0);

  const trimmed = query.trim();

  useEffect(() => {
    if (!trimmed) {
      setItems([]);
      setSearched(false);
      setError(null);
      return;
    }
    const current = ++requestId.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: trimmed });
        if (category) params.set("category", category);
        const res = await fetch(`/api/v1/foods/search?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.messageFa || "جست‌وجو انجام نشد.");
        if (current !== requestId.current) return;
        setItems(Array.isArray(data.items) ? data.items : []);
        setSearched(true);
        setError(null);
      } catch (e) {
        if (current !== requestId.current) return;
        setError((e as Error).message);
        setItems([]);
      } finally {
        if (current === requestId.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [trimmed, category]);

  const heading = useMemo(() => {
    if (loading) return "در حال جست‌وجو…";
    if (!searched) return "عبارتی برای جست‌وجوی غذا بنویسید";
    if (items.length === 0) return "غذایی با این عبارت پیدا نشد";
    return `${toFaDigits(items.length)} نتیجه`;
  }, [loading, searched, items.length]);

  return (
    <div className={styles.stack}>
      <div>
        <div className={styles.todayHead}>
          <label className={styles.searchLabel} htmlFor="food-search">
            جست‌وجوی غذا
          </label>
          <Link className={styles.detailLink} href="/nutrition/my-foods">
            غذاهای من
          </Link>
        </div>
        <input
          id="food-search"
          className={styles.searchInput}
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="مثلاً: چلو، عدس‌پلو، نان سنگک"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className={styles.searchHint}>
          نیم‌فاصله و املای رایج مهم نیست؛ «ته‌دیگ» و «ته دیگ» یکی حساب می‌شوند.
        </p>
      </div>

      {categories.length > 0 ? (
        <div className={styles.chipRow}>
          <button
            type="button"
            className={`${styles.filterChip} ${category === null ? styles.filterChipActive : ""}`}
            onClick={() => setCategory(null)}
          >
            همه
          </button>
          {categories.map((c) => (
            <button
              key={c.category}
              type="button"
              className={`${styles.filterChip} ${category === c.category ? styles.filterChipActive : ""}`}
              onClick={() => setCategory(category === c.category ? null : c.category)}
            >
              {categoryLabelFa(c.category)} ({toFaDigits(c.count)})
            </button>
          ))}
        </div>
      ) : null}

      <p className={styles.resultCount} aria-live="polite">
        {heading}
      </p>

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <ul className={styles.resultList}>
        {items.map((food) => (
          <li key={food.id}>
            <Card className={styles.resultCard}>
              <div className={styles.resultHead}>
                <a className={styles.resultName} href={`/nutrition/foods/${food.id}`}>
                  {food.nameFa}
                </a>
                {food.nameEn ? <span className={styles.resultNameEn}>{food.nameEn}</span> : null}
              </div>
              <div className={styles.resultMeta}>
                <Chip tone="neutral">{categoryLabelFa(food.category)}</Chip>
                <Chip tone="neutral">{preparationLabelFa(food.preparationMethod)}</Chip>
                <Chip tone={food.verificationStatus === "verified" ? "mint" : "warm"}>
                  {verificationLabelFa(food.verificationStatus)}
                </Chip>
                {food.matchedByAlias && food.matchedAlias ? (
                  <Chip tone="water">نام دیگر: {food.matchedAlias}</Chip>
                ) : null}
              </div>
              <div className={styles.resultNumbers}>
                <span className={styles.kcal}>{toFaDigits(Math.round(food.kcalPer100g))} کالری</span>
                <span className={styles.per100}>در ۱۰۰ گرم</span>
                <span className={styles.protein}>
                  پروتئین {toFaDigits(food.proteinPer100g.toFixed(1))} گرم
                </span>
              </div>
              <Link className={styles.detailLink} href={`/nutrition/foods/${food.id}`}>
                مشاهده جزئیات
              </Link>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
