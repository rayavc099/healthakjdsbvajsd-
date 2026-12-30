"use client";

import { useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { MEAL_TYPE_LABELS_FA, MEAL_TYPES, type MealType } from "@/lib/meal";
import { unitLabelFa } from "@/lib/food-labels";
import { toFaDigits } from "@/lib/fa";
import styles from "./nutrition.module.css";

interface Portion {
  unit: string;
  labelFa: string;
  gramsPerUnit: number | null;
  isDefault: boolean;
}

/**
 * «افزودن به وعده» (P1-T05).
 * The client sends only food + quantity + unit; kcal and macros are computed
 * on the server from the reference DB — the client never invents numbers.
 */
export function AddToMeal({
  foodId,
  foodName,
  portions,
  preferredUnit,
  defaultMealType = "lunch",
}: {
  foodId: string;
  foodName: string;
  portions: Portion[];
  preferredUnit: string | null;
  defaultMealType?: MealType;
}) {
  const [open, setOpen] = useState(false);
  const [mealType, setMealType] = useState<MealType>(defaultMealType);
  const [unit, setUnit] = useState<string>(preferredUnit ?? portions[0]?.unit ?? "g");
  const [quantity, setQuantity] = useState<number | null>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const selected = portions.find((p) => p.unit === unit);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealType,
          source: "manual",
          items: [
            {
              foodItemId: foodId,
              quantity: quantity ?? 1,
              unit,
              // amountGrams is intentionally absent: the server recomputes it
              // from the food's own unit table and never trusts client numbers.
            },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت وعده انجام نشد.");
      setDone(true);
      setOpen(false);
      setTimeout(() => window.location.reload(), 600);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Card className={styles.addCard}>
        <p className={styles.addDone}>به وعده اضافه شد ✓</p>
      </Card>
    );
  }

  if (!open) {
    return (
      <Card className={styles.addCard}>
        <Button onClick={() => setOpen(true)}>افزودن «{foodName}» به وعده</Button>
      </Card>
    );
  }

  return (
    <Card className={styles.addCard}>
      <h2 className={styles.pickerTitle}>افزودن به وعده</h2>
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

      <div className={styles.pickerRow}>
        <div className={styles.pickerField}>
          <label className={styles.pickerLabel} htmlFor={`unit-${foodId}`}>
            واحد
          </label>
          <select
            id={`unit-${foodId}`}
            className={styles.pickerSelect}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            {portions.map((p) => (
              <option key={p.unit} value={p.unit}>
                {p.labelFa} ({unitLabelFa(p.unit)}
                {p.gramsPerUnit ? ` — ${toFaDigits(p.gramsPerUnit)} گرم` : ""})
              </option>
            ))}
          </select>
        </div>
        <div className={styles.pickerField}>
          <FaNumberInput label="مقدار" value={quantity} onValueChange={setQuantity} placeholder="۱" />
        </div>
      </div>

      {selected?.gramsPerUnit ? (
        <p className={styles.pickerHint}>
          هر {selected.labelFa} برای این غذا {toFaDigits(selected.gramsPerUnit)} گرم است.
        </p>
      ) : null}

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button onClick={submit} disabled={busy}>
          {busy ? "در حال ثبت…" : "ثبت وعده"}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          انصراف
        </Button>
        <Chip tone="neutral">{foodName}</Chip>
      </div>
    </Card>
  );
}
