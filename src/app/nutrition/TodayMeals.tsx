"use client";

import { useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { MEAL_TYPE_LABELS_FA, type MealType } from "@/lib/meal";
import { unitLabelFa } from "@/lib/food-labels";
import { toFaDigits } from "@/lib/fa";
import { MealEditor, type EditableMeal } from "./MealEditor";
import styles from "./nutrition.module.css";

interface MealItemView {
  id: string;
  foodItemId: string | null;
  nameFa: string;
  quantity: number;
  unit: string;
  amountGrams: number;
  kcal: number;
}

interface MealView {
  id: string;
  mealType: MealType;
  items: MealItemView[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
}

/**
 * Today's meals (P1-T05): list, delete and the "copy yesterday" shortcut.
 */
export function TodayMeals({ meals, date }: { meals: MealView[]; date: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditableMeal | null>(null);

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/meals/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "حذف وعده انجام نشد.");
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function copyYesterday() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const yesterday = new Date(new Date(`${date}T00:00:00Z`).getTime() - 24 * 3600 * 1000)
        .toISOString()
        .slice(0, 10);
      const res = await fetch("/api/v1/meals/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: yesterday, to: date }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "کپی وعده‌ها انجام نشد.");
      setNotice(`${toFaDigits(data.copied)} وعده از دیروز کپی شد.`);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={styles.todayCard}>
      <div className={styles.todayHead}>
        <h2 className={styles.sectionTitle}>وعده‌های امروز</h2>
        <Button variant="ghost" onClick={copyYesterday} disabled={busy}>
          کپی وعده دیروز
        </Button>
      </div>

      {error ? <p className={styles.errorBox}>{error}</p> : null}
      {notice ? <p className={styles.noticeBox}>{notice}</p> : null}

      {meals.length === 0 ? (
        <p className={styles.muted}>امروز هنوز وعده‌ای ثبت نشده است.</p>
      ) : (
        <ul className={styles.mealList}>
          {meals.map((meal) => (
            <li key={meal.id} className={styles.mealItem}>
              <div className={styles.mealHead}>
                <Chip tone="mint">{MEAL_TYPE_LABELS_FA[meal.mealType]}</Chip>
                <span className={styles.mealKcal}>{toFaDigits(Math.round(meal.totals.kcal))} کالری</span>
                <Button
                  variant="ghost"
                  onClick={() =>
                    setEditing({
                      id: meal.id,
                      mealType: meal.mealType,
                      items: meal.items.map((i) => ({
                        id: i.id,
                        foodItemId: i.foodItemId,
                        nameFa: i.nameFa,
                        quantity: i.quantity,
                        unit: i.unit,
                        amountGrams: i.amountGrams,
                        kcal: i.kcal,
                      })),
                    })
                  }
                  disabled={busy}
                >
                  ویرایش
                </Button>
                <Button variant="ghost" onClick={() => remove(meal.id)} disabled={busy}>
                  حذف
                </Button>
              </div>
              <ul className={styles.mealFoods}>
                {meal.items.map((item) => (
                  <li key={item.id} className={styles.mealFood}>
                    <span className={styles.mealFoodName}>{item.nameFa}</span>
                    <span className={styles.mealFoodAmount}>
                      {toFaDigits(item.quantity)} {unitLabelFa(item.unit)} (
                      {toFaDigits(Math.round(item.amountGrams))} گرم)
                    </span>
                    <span className={styles.mealFoodKcal}>{toFaDigits(Math.round(item.kcal))} کالری</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {editing ? <MealEditor meal={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}
