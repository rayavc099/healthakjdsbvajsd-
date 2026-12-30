"use client";

import { useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { MEAL_TYPE_LABELS_FA, MEAL_TYPES, type MealType } from "@/lib/meal";
import { unitLabelFa } from "@/lib/food-labels";
import { toFaDigits } from "@/lib/fa";
import styles from "./nutrition.module.css";

export interface EditableMealItem {
  id: string;
  foodItemId: string | null;
  nameFa: string;
  quantity: number;
  unit: string;
  amountGrams: number;
  kcal: number;
}

export interface EditableMeal {
  id: string;
  mealType: MealType;
  items: EditableMealItem[];
}

/**
 * Edit a logged meal (P1-T05). The client sends food + quantity + unit only;
 * the server recomputes kcal/macros from the reference DB.
 */
export function MealEditor({ meal, onClose }: { meal: EditableMeal; onClose: () => void }) {
  const [mealType, setMealType] = useState<MealType>(meal.mealType);
  const [items, setItems] = useState(
    meal.items.map((item) => ({ ...item, quantity: item.quantity as number | null })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/meals/${meal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealType,
          source: "manual",
          items: items.map((item) => ({
            foodItemId: item.foodItemId,
            customNameFa: item.foodItemId ? null : item.nameFa,
            quantity: Number(item.quantity) || 0,
            unit: item.unit,
            amountGrams: item.amountGrams,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ویرایش وعده انجام نشد.");
      window.location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card className={styles.addCard}>
      <h3 className={styles.pickerTitle}>ویرایش وعده</h3>

      <div className={styles.mealTypeRow}>
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className={`${styles.filterChip} ${mealType === type ? styles.filterChipActive : ""}`}
            onClick={() => setMealType(type)}
          >
            {MEAL_TYPE_LABELS_FA[type]}
          </button>
        ))}
      </div>

      {items.map((item, index) => (
        <div key={item.id} className={styles.pickerRow}>
          <Chip tone="neutral">{item.nameFa}</Chip>
          <div className={styles.pickerField}>
            <FaNumberInput
              label="مقدار"
              value={item.quantity}
              onValueChange={(v) =>
                setItems((prev) => prev.map((it, i) => (i === index ? { ...it, quantity: v } : it)))
              }
              placeholder="۱"
            />
          </div>
          <span className={styles.mealFoodAmount}>
            {unitLabelFa(item.unit)} · {toFaDigits(Math.round(item.amountGrams))} گرم
          </span>
        </div>
      ))}

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button onClick={save} disabled={busy}>
          {busy ? "در حال ذخیره…" : "ذخیره تغییرات"}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          انصراف
        </Button>
      </div>
    </Card>
  );
}
