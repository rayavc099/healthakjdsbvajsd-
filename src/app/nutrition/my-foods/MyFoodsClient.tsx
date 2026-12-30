"use client";

import { useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";
import styles from "../nutrition.module.css";

const PORTION_UNITS = [
  { unit: "piece", labelFa: "عدد" },
  { unit: "slice", labelFa: "برش" },
  { unit: "cup", labelFa: "لیوان" },
  { unit: "tbsp", labelFa: "قاشق غذاخوری" },
  { unit: "tsp", labelFa: "قاشق چای‌خوری" },
  { unit: "serving", labelFa: "یک وعده" },
  { unit: "palm", labelFa: "کف دست" },
  { unit: "scoop", labelFa: "اسکوپ" },
];

/**
 * «ثبت غذای شخصی» (P1-T05).
 * The user enters their own numbers; they are stored as "user_created" and
 * never mixed with the verified reference database.
 */
export function MyFoodsClient() {
  const [nameFa, setNameFa] = useState("");
  const [kcal, setKcal] = useState<number | null>(null);
  const [protein, setProtein] = useState<number | null>(null);
  const [carbs, setCarbs] = useState<number | null>(null);
  const [fat, setFat] = useState<number | null>(null);
  const [fiber, setFiber] = useState<number | null>(null);
  const [unit, setUnit] = useState("piece");
  const [gramsPerUnit, setGramsPerUnit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Array<{ id: string; nameFa: string }>>([]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/foods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nameFa,
          kcalPer100g: kcal ?? 0,
          proteinPer100g: protein ?? 0,
          carbsPer100g: carbs ?? 0,
          fatPer100g: fat ?? 0,
          fiberPer100g: fiber ?? 0,
          portions: gramsPerUnit ? [{ unit, labelFa: PORTION_UNITS.find((u) => u.unit === unit)?.labelFa, gramsPerUnit }] : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت غذا انجام نشد.");
      setCreated((prev) => [...prev, data.food]);
      setNameFa("");
      setKcal(null);
      setProtein(null);
      setCarbs(null);
      setFat(null);
      setFiber(null);
      setGramsPerUnit(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.addCard}>
      <h2 className={styles.pickerTitle}>افزودن غذای شخصی</h2>
      <p className={styles.pickerHint}>
        مقادیر را برای ۱۰۰ گرم وارد کن. غذای تو با برچسب «کاربر» ذخیره می‌شود و وارد
        دیتابیس مرجع نمی‌شود.
      </p>

      <div className={styles.pickerField}>
        <label className={styles.pickerLabel} htmlFor="my-food-name">
          نام غذا
        </label>
        <input
          id="my-food-name"
          className={styles.searchInput}
          value={nameFa}
          onChange={(e) => setNameFa(e.target.value)}
          placeholder="مثلاً: آش رشته خانگی"
        />
      </div>

      <div className={styles.pickerRow}>
        <FaNumberInput label="کالری (هر ۱۰۰ گرم)" value={kcal} onValueChange={setKcal} placeholder="۰" />
        <FaNumberInput label="پروتئین (گرم)" value={protein} onValueChange={setProtein} placeholder="۰" />
      </div>
      <div className={styles.pickerRow}>
        <FaNumberInput label="کربوهیدرات (گرم)" value={carbs} onValueChange={setCarbs} placeholder="۰" />
        <FaNumberInput label="چربی (گرم)" value={fat} onValueChange={setFat} placeholder="۰" />
      </div>
      <div className={styles.pickerRow}>
        <FaNumberInput label="فیبر (گرم)" value={fiber} onValueChange={setFiber} placeholder="۰" />
        <div className={styles.pickerField}>
          <label className={styles.pickerLabel} htmlFor="my-food-unit">
            واحد
          </label>
          <select
            id="my-food-unit"
            className={styles.pickerSelect}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          >
            {PORTION_UNITS.map((u) => (
              <option key={u.unit} value={u.unit}>
                {u.labelFa}
              </option>
            ))}
          </select>
        </div>
      </div>
      <FaNumberInput
        label="وزن هر واحد (گرم) — اختیاری"
        value={gramsPerUnit}
        onValueChange={setGramsPerUnit}
        placeholder="مثلاً ۱۲۰"
      />

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button onClick={submit} disabled={busy || !nameFa.trim()}>
          {busy ? "در حال ثبت…" : "ثبت غذا"}
        </Button>
      </div>

      {created.length > 0 ? (
        <div className={styles.detailChips}>
          {created.map((f) => (
            <Chip key={f.id} tone="water">
              {f.nameFa} ({toFaDigits(f.id.length)} شناسه)
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}
