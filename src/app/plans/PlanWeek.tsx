"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Chip } from "@/components/ui";
import { MEAL_TYPE_LABELS_FA, type MealType } from "@/lib/meal";
import { formatFaNumber } from "@/lib/fa";
import { formatJalaliDate } from "@/lib/meal-plan";
import styles from "./plans.module.css";

interface PlanEntry {
  id: string;
  plannedDate: string;
  mealType: MealType;
  recipeId: string | null;
  titleFa: string | null;
  imageUrl: string | null;
  servings: number;
  kcalSnapshot: number | null;
  status: string;
  perServing: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  planned: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  hasNutrition: boolean;
  allergens: string[];
  totalMinutes: number | null;
  difficulty: string | null;
}

interface PlanDay {
  date: string;
  weekdayFa: string;
  weekdayIndex: number;
  entries: PlanEntry[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  targetKcal: number | null;
  remainingKcal: number | null;
  entriesWithoutNutrition: number;
}

interface PlanWeek {
  startDate: string;
  endDate: string;
  days: PlanDay[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  targetKcal: number | null;
  allergenConflicts: Array<{
    plannedDate: string;
    recipeId: string;
    recipeTitleFa: string;
    allergen: string;
    allergenFa: string;
  }>;
  hasCalorieTarget: boolean;
}

interface SwapCandidate {
  recipe: {
    id: string;
    titleFa: string;
    perServing: { kcal: number };
    allergens: string[];
  };
  kcalDiff: number;
  kcalRatio: number;
}

/** The slots of a day, in the order the user sees them. */
const SLOT_ORDER: MealType[] = [
  "breakfast",
  "morning_snack",
  "lunch",
  "afternoon_snack",
  "dinner",
  "other",
];

/**
 * The weekly plan (P2-T03).
 *
 * Every action here sends an intention, never a number: the serving count,
 * the swap and the removal. The kcal the user sees always comes from the
 * server's reference-food computation.
 */
export function PlanWeek({ week }: { week: PlanWeek }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<SwapCandidate[]>([]);
  const [draft, setDraft] = useState<
    Array<{ plannedDate: string; mealType: string; recipeId: string; titleFa: string; kcal: number; servings: number }> | null
  >(null);
  const [draftNotes, setDraftNotes] = useState<string[]>([]);

  async function call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; json: any }> {
    const response = await fetch(path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, json };
  }

  function report(result: { ok: boolean; status: number; json: any }, success: string) {
    if (result.ok) {
      setError(null);
      setMessage(success);
    } else {
      setMessage(null);
      setError(result.json?.messageFa ?? "انجام نشد.");
    }
    router.refresh();
  }

  async function changeServings(entry: PlanEntry, servings: number) {
    setBusy(true);
    const result = await call("PATCH", `/api/v1/meal-plans/entries/${entry.id}`, { servings });
    setBusy(false);
    report(result, `تعداد پرس روی ${formatFaNumber(servings)} تغییر کرد.`);
  }

  async function removeEntry(entry: PlanEntry) {
    setBusy(true);
    const result = await call(
      "DELETE",
      `/api/v1/meal-plans/entries?id=${encodeURIComponent(entry.id)}`,
    );
    setBusy(false);
    report(result, "وعده از برنامه حذف شد.");
  }

  async function openSwap(entry: PlanEntry) {
    setBusy(true);
    setError(null);
    const result = await call("GET", `/api/v1/meal-plans/entries/${entry.id}/swap`);
    setBusy(false);
    if (!result.ok) {
      setError(result.json?.messageFa ?? "گزینه‌های جایگزین پیدا نشد.");
      return;
    }
    setSwapFor(entry.id);
    setCandidates(result.json?.candidates ?? []);
  }

  async function doSwap(entry: PlanEntry, recipeId: string) {
    setBusy(true);
    const result = await call("POST", `/api/v1/meal-plans/entries/${entry.id}/swap`, { recipeId });
    setBusy(false);
    setSwapFor(null);
    setCandidates([]);
    report(result, "وعده با غذای هم‌کالری جایگزین شد.");
  }

  async function generateDraft() {
    setBusy(true);
    setError(null);
    const result = await call("POST", "/api/v1/meal-plans/generate", { startDate: week.startDate });
    setBusy(false);
    if (!result.ok) {
      setError(result.json?.messageFa ?? "پیش‌نویس ساخته نشد.");
      return;
    }
    setDraft(result.json?.entries ?? []);
    const notes: string[] = [];
    if (!result.json?.hasCalorieTarget) {
      notes.push("هدف کالری ثبت نشده، پس پیش‌نویس بدون قید کالری ساخته شد.");
    }
    if ((result.json?.offTargetDays ?? []).length > 0) {
      notes.push(
        `${formatFaNumber(result.json.offTargetDays.length)} روز به هدف کالری نرسید — کتابخانه رسپی برای این هدف کافی نیست.`,
      );
    }
    setDraftNotes(notes);
    setMessage(null);
  }

  async function confirmDraft() {
    if (!draft) return;
    setBusy(true);
    const result = await call("POST", "/api/v1/meal-plans/week", {
      startDate: week.startDate,
      entries: draft.map((e) => ({
        plannedDate: e.plannedDate,
        mealType: e.mealType,
        recipeId: e.recipeId,
        servings: e.servings,
      })),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.json?.messageFa ?? "برنامه ذخیره نشد.");
      return;
    }
    setDraft(null);
    setDraftNotes([]);
    report(result, `پیش‌نویس ذخیره شد — ${formatFaNumber(result.json?.saved ?? 0)} وعده به برنامه اضافه شد.`);
  }

  const weekHasEntries = week.days.some((day) => day.entries.length > 0);

  return (
    <div className={styles.wrapper}>
      <Card className={styles.summaryCard}>
        <div className={styles.summaryRow}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>کالری هفته</span>
            <strong className={styles.summaryValue}>
              {formatFaNumber(week.totals.kcal)}
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>پروتئین</span>
            <strong className={styles.summaryValue}>
              {formatFaNumber(week.totals.proteinG)} گرم
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>کربوهیدرات</span>
            <strong className={styles.summaryValue}>
              {formatFaNumber(week.totals.carbsG)} گرم
            </strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>چربی</span>
            <strong className={styles.summaryValue}>
              {formatFaNumber(week.totals.fatG)} گرم
            </strong>
          </div>
        </div>
        {week.hasCalorieTarget ? (
          <p className={styles.hint}>
            هدف روزانهٔ شما از روی هدف ثبت‌شده:{" "}
            <strong>{formatFaNumber(week.targetKcal ?? 0)}</strong> کیلوکالری.
          </p>
        ) : (
          <p className={styles.hint}>
            هدف کالری ثبت نشده است، پس این برنامه قید کالری ندارد.{" "}
            <a href="/onboarding" className={styles.inlineLink}>
              تکمیل پروفایل
            </a>
          </p>
        )}
      </Card>

      {week.allergenConflicts.length > 0 ? (
        <Card className={styles.warningCard} role="alert">
          <p className={styles.warningTitle}>
            {formatFaNumber(week.allergenConflicts.length)} تعارض آلرژی در این هفته
          </p>
          <ul className={styles.warningList}>
            {week.allergenConflicts.map((conflict, index) => (
              <li key={`${conflict.recipeId}-${conflict.allergen}-${index}`}>
                {conflict.recipeTitleFa} در {formatJalaliDate(conflict.plannedDate)} — حاوی{" "}
                {conflict.allergenFa}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className={styles.toolbar}>
        <Button variant="secondary" onClick={generateDraft} disabled={busy}>
          ساخت پیش‌نویس هفته
        </Button>
        {!weekHasEntries ? (
          <p className={styles.hint}>
            برنامهٔ این هفته خالی است. یک پیش‌نویس بسازید یا از کارت هر رسپی
            «افزودن به برنامه» را بزنید.
          </p>
        ) : null}
      </div>

      {draft ? (
        <Card className={styles.draftCard}>
          <h2 className={styles.draftTitle}>پیش‌نویس هفته</h2>
          <p className={styles.hint}>
            این پیش‌نویس هنوز در برنامه ثبت نشده است. تا وقتی «تأیید پیش‌نویس» را
            نزنید، چیزی به برنامه اضافه نمی‌شود.
          </p>
          {draftNotes.map((note, index) => (
            <p key={index} className={styles.draftNote}>
              {note}
            </p>
          ))}
          <ul className={styles.draftList}>
            {draft.map((entry, index) => (
              <li key={index} className={styles.draftRow}>
                <span className={styles.draftDate}>{formatJalaliDate(entry.plannedDate)}</span>
                <span className={styles.draftSlot}>
                  {MEAL_TYPE_LABELS_FA[entry.mealType as MealType] ?? entry.mealType}
                </span>
                <span className={styles.draftTitleFa}>{entry.titleFa}</span>
                <span className={styles.draftKcal}>
                  {formatFaNumber(entry.kcal)} کالری · {formatFaNumber(entry.servings)} پرس
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.draftActions}>
            <Button variant="primary" onClick={confirmDraft} disabled={busy}>
              تأیید پیش‌نویس
            </Button>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
              انصراف
            </Button>
          </div>
        </Card>
      ) : null}

      {message ? (
        <p className={styles.okMessage} role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className={styles.errorMessage} role="alert">
          {error}
        </p>
      ) : null}

      <ul className={styles.days}>
        {week.days.map((day) => (
          <li key={day.date}>
            <Card className={styles.dayCard}>
              <header className={styles.dayHeader}>
                <div>
                  <h2 className={styles.dayTitle}>{day.weekdayFa}</h2>
                  <span className={styles.dayDate}>{formatJalaliDate(day.date)}</span>
                </div>
                <div className={styles.dayTotals}>
                  <strong>{formatFaNumber(day.totals.kcal)}</strong> کالری
                  {day.targetKcal != null ? (
                    <span
                      className={
                        day.remainingKcal != null && day.remainingKcal < 0
                          ? styles.overTarget
                          : styles.underTarget
                      }
                    >
                      {day.remainingKcal != null && day.remainingKcal < 0
                        ? `${formatFaNumber(Math.abs(day.remainingKcal))} کالری اضافه`
                        : `${formatFaNumber(day.remainingKcal ?? 0)} کالری باقی‌مانده`}
                    </span>
                  ) : null}
                </div>
              </header>

              <div className={styles.dayMacros}>
                <span>پ {formatFaNumber(day.totals.proteinG)} گرم</span>
                <span>ک {formatFaNumber(day.totals.carbsG)} گرم</span>
                <span>چ {formatFaNumber(day.totals.fatG)} گرم</span>
                {day.entriesWithoutNutrition > 0 ? (
                  <span className={styles.unknownNote}>
                    {formatFaNumber(day.entriesWithoutNutrition)} وعده بدون ارزش غذایی
                  </span>
                ) : null}
              </div>

              <ul className={styles.entries}>
                {SLOT_ORDER.map((slot) => {
                  const entry = day.entries.find((e) => e.mealType === slot);
                  if (!entry) return null;
                  return (
                    <li key={entry.id} className={styles.entry}>
                      <div className={styles.entryHead}>
                        <span className={styles.entrySlot}>
                          {MEAL_TYPE_LABELS_FA[slot]}
                        </span>
                        {entry.titleFa ? (
                          <span className={styles.entryTitle}>{entry.titleFa}</span>
                        ) : (
                          <span className={styles.entryTitle}>رسپی پیدا نشد</span>
                        )}
                      </div>
                      <div className={styles.entryMeta}>
                        {entry.hasNutrition ? (
                          <span>{formatFaNumber(entry.planned.kcal)} کالری</span>
                        ) : (
                          <span className={styles.unknownNote}>ارزش غذایی نامشخص</span>
                        )}
                        <span>
                          {formatFaNumber(entry.servings)} پرس ·{" "}
                          {formatFaNumber(entry.perServing.kcal)} کالری هر پرس
                        </span>
                        {entry.totalMinutes != null ? (
                          <span>{formatFaNumber(entry.totalMinutes)} دقیقه</span>
                        ) : null}
                      </div>
                      {entry.allergens.length > 0 ? (
                        <div className={styles.chipRow}>
                          {entry.allergens.map((allergen) => (
                            <Chip key={allergen} tone="warm">
                              {allergen}
                            </Chip>
                          ))}
                        </div>
                      ) : null}

                      <div className={styles.entryActions}>
                        <label className={styles.servingsField}>
                          <span className={styles.servingsLabel}>پرس</span>
                          <select
                            className={styles.servingsSelect}
                            value={entry.servings}
                            disabled={busy}
                            onChange={(e) => changeServings(entry, Number(e.target.value))}
                          >
                            {[1, 2, 3, 4].map((n) => (
                              <option key={n} value={n}>
                                {formatFaNumber(n)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <Button
                          variant="ghost"
                          className={styles.linkButton}
                          disabled={busy}
                          onClick={() => openSwap(entry)}
                        >
                          جایگزینی هم‌کالری
                        </Button>
                        <Button
                          variant="ghost"
                          className={styles.linkButton}
                          disabled={busy}
                          onClick={() => removeEntry(entry)}
                        >
                          حذف
                        </Button>
                      </div>

                      {swapFor === entry.id ? (
                        <div className={styles.swapPanel}>
                          <p className={styles.hint}>
                            رسپی‌های هم‌کالری (بدون حساسیت‌های ثبت‌شدهٔ شما):
                          </p>
                          {candidates.length === 0 ? (
                            <p className={styles.hint}>
                              رسپی هم‌کالری دیگری پیدا نشد.
                            </p>
                          ) : (
                            <ul className={styles.swapList}>
                              {candidates.map((candidate) => (
                                <li key={candidate.recipe.id}>
                                  <button
                                    type="button"
                                    className={styles.swapOption}
                                    disabled={busy}
                                    onClick={() => doSwap(entry, candidate.recipe.id)}
                                  >
                                    <span>{candidate.recipe.titleFa}</span>
                                    <span className={styles.swapKcal}>
                                      {formatFaNumber(candidate.recipe.perServing.kcal)} کالری
                                      {candidate.kcalDiff !== 0
                                        ? ` (${candidate.kcalDiff > 0 ? "+" : ""}${formatFaNumber(candidate.kcalDiff)})`
                                        : ""}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                          <Button variant="ghost" onClick={() => setSwapFor(null)}>
                            بستن
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {day.entries.length === 0 ? (
                <p className={styles.emptyDay}>برای این روز چیزی برنامه‌ریزی نشده.</p>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
