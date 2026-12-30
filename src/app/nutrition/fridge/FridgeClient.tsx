/**
 * P2-T08 — Fridge AI client component.
 *
 * Handles ingredient selection, recipe matching, and navigation to recipe detail.
 * All data fetching is done by the server page component.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BottomNav, Button, Card, Chip, ScreenHeader } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import styles from "./fridge.module.css";

interface IngredientFood {
  id: string;
  nameFa: string;
}

interface RecipeSummary {
  id: string;
  titleFa: string;
  servings: number;
  perServing: { kcal: number };
  totalMinutes: number | null;
  difficulty: string | null;
  ingredientCount: number;
}

interface FridgeClientProps {
  ingredientFoods: IngredientFood[];
  userId: string;
}

export function FridgeClient({ ingredientFoods, userId }: FridgeClientProps) {
  const router = useRouter();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [maxMissing, setMaxMissing] = useState<string>("2");
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const maxMissingNum = Number(maxMissing);
        const validMaxMissing =
          Number.isFinite(maxMissingNum) ? maxMissingNum : null;
        const data = await fetch(
          "/api/v1/recipes?" +
            new URLSearchParams({
              availableFoodIds: selectedIds.length > 0 ? selectedIds.join(",") : "",
              maxMissingIngredients:
                validMaxMissing != null ? String(validMaxMissing) : "",
            }),
        );
        if (!data.ok) throw new Error("پرسش رسپی‌ها انجام نشد.");
        const json = await data.json();
        if (cancelled) return;
        setRecipes(json.items ?? []);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "بارگذاری رسپی‌ها انجام نشد.");
      } finally {
        if (cancelled) return;
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedIds, maxMissing]);

  const byId = useMemo(
    () => new Map(ingredientFoods.map((f) => [f.id, f.nameFa])),
    [ingredientFoods],
  );

  const toggleFood = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((f) => f !== id) : [...prev, id],
    );
  }, []);

  const hasSelection = selectedIds.length > 0;

  if (loading) {
    return (
      <>
        <ScreenHeader title="مواد موجود (یخچال)" subtitle="در حال بارگذاری…" />
        <main className={styles.main}>
          <p className={styles.loading}>در حال بارگذاری مواد…</p>
        </main>
        <BottomNav active="nutrition" />
      </>
    );
  }

  if (error) {
    return (
      <>
        <ScreenHeader title="مواد موجود (یخچال)" subtitle="خطا" />
        <main className={styles.main}>
          <Card soft className={styles.errorCard}>
            <p className={styles.errorText}>{error}</p>
            <Button onClick={() => window.location.reload()} variant="ghost">
              تلاش دوباره
            </Button>
          </Card>
        </main>
        <BottomNav active="nutrition" />
      </>
    );
  }

  return (
    <>
      <ScreenHeader
        title="مواد موجود (یخچال)"
        subtitle={`${hasSelection ? toFaDigits(selectedIds.length) + " ماده انتخاب شده · " : ""}${toFaDigits(recipes.length)} رسپی پیشنهاد شده`}
      />
      <main className={styles.main}>
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>چه مواد دارید؟</h2>
          <p className={styles.hint}>
            مواردی را که در خانه دارید انتخاب کنید؛ رسپيهای که کمتر از مقدار مجاز
            ماده کم دارند، نمایش داده می‌شوند.
          </p>
          <div className={styles.foodGrid}>
            {ingredientFoods.map((food) => (
              <label key={food.id} className={styles.foodOption}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(food.id)}
                  onChange={() => toggleFood(food.id)}
                />
                <span>{food.nameFa}</span>
              </label>
            ))}
          </div>
          {ingredientFoods.length === 0 ? (
            <p className={styles.noIngredients}>
              هیچ مواد برای انتخاب پیدا نشد.
            </p>
          ) : null}
        </section>

        <section className={styles.section}>
          <div className={styles.controlsRow}>
            <div className={styles.controlField}>
              <label className={styles.controlLabel}>
                حداکثر مواد کم‌شده (۰ = همه مواد باید موجود باشد)
              </label>
              <input
                type="number"
                min={0}
                max={20}
                value={maxMissing}
                onChange={(e) => setMaxMissing(e.target.value)}
                className={styles.controlInput}
              />
            </div>
            {hasSelection ? (
              <Button variant="ghost" onClick={() => setSelectedIds([])}>
                پاک کردن انتخاب‌ها
              </Button>
            ) : null}
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>رسپيهای پیشنهادی</h2>
          {recipes.length === 0 ? (
            <Card soft className={styles.emptyCard}>
              <p className={styles.emptyTitle}>
                {hasSelection
                  ? "رسپيی با این مواد پیدا نشد. حداکثر مواد کم‌شده را بیشتر کنید یا مواد دیگری انتخاب کنید."
                  : "مواد موجودی انتخاب نشده است. مواد را انتخاب کنید تا رسپيهاي سازگار نمایش داده شوند."}
              </p>
            </Card>
          ) : (
            <ul className={styles.recipeList}>
              {recipes.map((recipe) => (
                <li key={recipe.id} className={styles.recipeItem}>
                  <Card className={styles.recipeCard}>
                    <div className={styles.recipeHead}>
                      <div>
                        <h3 className={styles.recipeName}>{recipe.titleFa}</h3>
                        <p className={styles.recipeDesc}>
                          {recipe.servings} پرس ·
                          {Math.round(recipe.perServing.kcal)} kcal در هر پرس
                        </p>
                      </div>
                      <Chip tone="mint">
                        {formatFaNumber(recipe.ingredientCount)} ماده
                      </Chip>
                    </div>
                    <div className={styles.recipeMeta}>
                      {recipe.totalMinutes != null && (
                        <span className={styles.metaItem}>
                          {formatFaNumber(recipe.totalMinutes)} دقیقه
                        </span>
                      )}
                      {recipe.difficulty && (
                        <span className={styles.metaItem}>
                          {recipe.difficulty}
                        </span>
                      )}
                    </div>
                    <div className={styles.recipeActions}>
                      <button
                        className={styles.logButton}
                        onClick={() => {
                          router.push(`/recipes/${recipe.id}`);
                        }}
                      >
                        مشاهده رسپی
                      </button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <BottomNav active="nutrition" />
    </>
  );
}
