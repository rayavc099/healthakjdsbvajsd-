"use client";

import { useMemo, useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { unitLabelFa } from "@/lib/food-labels";
import { toFaDigits } from "@/lib/fa";
import styles from "../../nutrition.module.css";

interface Portion {
  unit: string;
  labelFa: string;
  gramsPerUnit: number | null;
  mlPerUnit: number | null;
  isDefault: boolean;
}

interface Per100g {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

/**
 * Unit picker + live nutrient preview for one food (P1-T04).
 * The conversion uses THIS food's own portion table (spec 5.4) — the same
 * `toGrams` rule the health engine uses — so «یک لیوان چلو» is never the
 * same as «یک لیوان برنج».
 */
export function FoodDetailClient({
  foodId,
  portions,
  per100g,
  initialUnit,
}: {
  foodId: string;
  portions: Portion[];
  per100g: Per100g;
  initialUnit: string | null;
}) {
  const defaultPortion = portions.find((p) => p.isDefault) ?? portions[0];
  const [unit, setUnit] = useState<string>(initialUnit ?? defaultPortion?.unit ?? "g");
  const [amount, setAmount] = useState<number | null>(1);
  const [saving, setSaving] = useState(false);
  const [savedUnit, setSavedUnit] = useState<string | null>(initialUnit);
  const [error, setError] = useState<string | null>(null);

  const selected = useMemo(() => portions.find((p) => p.unit === unit), [portions, unit]);

  const grams = useMemo(() => {
    const value = amount ?? 0;
    if (value <= 0) return 0;
    if (unit === "g") return value;
    if (unit === "kg") return value * 1000;
    const perUnit = selected?.gramsPerUnit;
    if (!perUnit) return 0;
    return value * perUnit;
  }, [amount, unit, selected]);

  const factor = grams / 100;
  const scaled = {
    kcal: per100g.kcal * factor,
    proteinG: per100g.proteinG * factor,
    carbsG: per100g.carbsG * factor,
    fatG: per100g.fatG * factor,
    fiberG: per100g.fiberG * factor,
  };

  async function saveUnit() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/foods/${foodId}/preference`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ذخیره واحد انجام نشد.");
      setSavedUnit(unit);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const unitOptions = portions.map((p) => ({
    unit: p.unit,
    label: `${p.labelFa} (${unitLabelFa(p.unit)})${
      p.gramsPerUnit ? ` — ${toFaDigits(p.gramsPerUnit)} گرم` : ""
    }`,
  }));

  return (
    <Card className={styles.pickerCard}>
      <h2 className={styles.pickerTitle}>مقدار و واحد</h2>
      <p className={styles.pickerHint}>
        واحدها مخصوص همین غذا هستند؛ «یک لیوان» برای هر غذا وزن متفاوتی دارد.
      </p>

      <div className={styles.pickerRow}>
        <div className={styles.pickerField}>
          <label className={styles.pickerLabel} htmlFor="food-unit">
            واحد
          </label>
          <select
            id="food-unit"
            className={styles.pickerSelect}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            {unitOptions.map((o) => (
              <option key={o.unit} value={o.unit}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.pickerField}>
          <FaNumberInput
            label="مقدار"
            value={amount}
            onValueChange={setAmount}
            placeholder="۱"
          />
        </div>
      </div>

      <div className={styles.previewBox}>
        <div className={styles.previewHead}>
          <span>مقدار معادل</span>
          <strong>{toFaDigits(Math.round(grams))} گرم</strong>
        </div>
        <div className={styles.previewGrid}>
          <div className={styles.previewItem}>
            <span className={styles.previewValue}>{toFaDigits(Math.round(scaled.kcal))}</span>
            <span className={styles.previewLabel}>کالری</span>
          </div>
          <div className={styles.previewItem}>
            <span className={styles.previewValue}>{toFaDigits(scaled.proteinG.toFixed(1))}</span>
            <span className={styles.previewLabel}>پروتئین (گرم)</span>
          </div>
          <div className={styles.previewItem}>
            <span className={styles.previewValue}>{toFaDigits(scaled.carbsG.toFixed(1))}</span>
            <span className={styles.previewLabel}>کربوهیدرات (گرم)</span>
          </div>
          <div className={styles.previewItem}>
            <span className={styles.previewValue}>{toFaDigits(scaled.fatG.toFixed(1))}</span>
            <span className={styles.previewLabel}>چربی (گرم)</span>
          </div>
          <div className={styles.previewItem}>
            <span className={styles.previewValue}>{toFaDigits(scaled.fiberG.toFixed(1))}</span>
            <span className={styles.previewLabel}>فیبر (گرم)</span>
          </div>
        </div>
      </div>

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button variant="secondary" onClick={saveUnit} disabled={saving}>
          {savedUnit === unit ? "واحد ذخیره شد" : "ذخیره این واحد برای من"}
        </Button>
        {savedUnit ? (
          <Chip tone="mint">واحد انتخابی شما: {unitLabelFa(savedUnit)}</Chip>
        ) : null}
      </div>
    </Card>
  );
}
