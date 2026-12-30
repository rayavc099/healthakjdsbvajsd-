"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { MEAL_TYPES, MEAL_TYPE_LABELS_FA, type MealType } from "@/lib/meal";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import styles from "../recipes.module.css";

type Status =
  | { kind: "idle" }
  | { kind: "working"; action: "log" | "plan" }
  | { kind: "done"; action: "log" | "plan"; message: string }
  | { kind: "error"; action: "log" | "plan"; message: string };

/**
 * The recipe card's two actions (P2-T02):
 *
 *  - «ثبت به‌عنوان وعده» logs the recipe as a real meal. The client sends the
 *    recipe id, the meal slot and the number of servings; the server pulls the
 *    grams from the recipe and computes the nutrition from the reference
 *    foods, so no number can be forged here.
 *  - «افزودن به برنامه» adds the recipe to a day and meal slot of the plan.
 */
export function RecipeActions({
  recipeId,
  recipeTitle,
  defaultServings = 1,
}: {
  recipeId: string;
  recipeTitle: string;
  defaultServings?: number;
}) {
  const [mealType, setMealType] = useState<MealType>("lunch");
  const [servings, setServings] = useState(String(defaultServings));
  const [plannedDate, setPlannedDate] = useState(todayIso());
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function logAsMeal() {
    setStatus({ kind: "working", action: "log" });
    try {
      const response = await fetch(`/api/v1/recipes/${recipeId}/log`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mealType, servings: Number(servings) }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          (payload as { messageFa?: string } | null)?.messageFa ?? "ثبت وعده انجام نشد.";
        setStatus({ kind: "error", action: "log", message });
        return;
      }
      const meal = (payload as { meal?: { totals?: { kcal?: number } } } | null)?.meal;
      const kcal = meal?.totals?.kcal;
      setStatus({
        kind: "done",
        action: "log",
        message: `${recipeTitle} به‌عنوان ${MEAL_TYPE_LABELS_FA[mealType]} ثبت شد${
          typeof kcal === "number"
            ? ` — ${formatFaNumber(kcal)} کیلوکالری از دیتابیس مرجع`
            : ""
        }.`,
      });
    } catch {
      setStatus({ kind: "error", action: "log", message: "ارتباط با سرور برقرار نشد." });
    }
  }

  async function addToPlan() {
    setStatus({ kind: "working", action: "plan" });
    try {
      const response = await fetch("/api/v1/meal-plans/entries", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plannedDate, mealType, recipeId, servings: Number(servings) }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          (payload as { messageFa?: string } | null)?.messageFa ?? "افزودن به برنامه انجام نشد.";
        setStatus({ kind: "error", action: "plan", message });
        return;
      }
      setStatus({
        kind: "done",
        action: "plan",
        message: `${recipeTitle} به برنامهٔ ${plannedDate} اضافه شد.`,
      });
    } catch {
      setStatus({ kind: "error", action: "plan", message: "ارتباط با سرور برقرار نشد." });
    }
  }

  const busy = status.kind === "working";
  const servingCount = Number(servings);

  return (
    <div className={styles.actions}>
      <div className={styles.actionControls}>
        <label className={styles.actionField}>
          <span className={styles.fieldLabel}>وعده</span>
          <select
            className={styles.select}
            value={mealType}
            onChange={(e) => setMealType(e.target.value as MealType)}
          >
            {MEAL_TYPES.map((type) => (
              <option key={type} value={type}>
                {MEAL_TYPE_LABELS_FA[type]}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.actionField}>
          <span className={styles.fieldLabel}>تعداد پرس</span>
          <input
            className={styles.input}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={servings}
            onChange={(e) => setServings(e.target.value)}
          />
        </label>

        <label className={styles.actionField}>
          <span className={styles.fieldLabel}>تاریخ برنامه</span>
          <input
            className={styles.input}
            type="date"
            value={plannedDate}
            onChange={(e) => setPlannedDate(e.target.value)}
          />
        </label>
      </div>

      <p className={styles.hint}>
        یک «پرس» یعنی یک سهم از همین غذا (اندازهٔ پرسِ خود رسپی) — نه کل قلم. ارزش
        غذایی از دیتابیس مرجع محاسبه می‌شود.
      </p>

      <div className={styles.actionButtons}>
        <Button
          variant="primary"
          onClick={logAsMeal}
          disabled={busy || !servingCount}
          className={styles.actionButton}
        >
          ثبت به‌عنوان وعده
        </Button>
        <Button
          variant="secondary"
          onClick={addToPlan}
          disabled={busy || !servingCount || !plannedDate}
          className={styles.actionButton}
        >
          افزودن به برنامه
        </Button>
      </div>

      {status.kind === "working" ? (
        <p className={styles.actionStatus} role="status">
          در حال انجام…
        </p>
      ) : null}
      {status.kind === "done" ? (
        <p className={styles.actionStatusOk} role="status">
          {status.message}
        </p>
      ) : null}
      {status.kind === "error" ? (
        <p className={styles.danger} role="alert">
          {status.message}
        </p>
      ) : null}
    </div>
  );
}

/** Today in the user's own calendar — the plan defaults to the current day. */
function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** Kept for the Persian digits used in the servings hint. */
export const SERVINGS_HINT = toFaDigits;
