"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Card, Chip, IconPlus, IconSparkle, IconWater, ProgressRing } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import { MEAL_TYPE_LABELS_FA } from "@/lib/meal";
import { unitLabelFa } from "@/lib/food-labels";
import styles from "./home.module.css";

interface MealItemView {
  id: string;
  nameFa: string;
  quantity: number;
  unit: string;
  amountGrams: number;
  kcal: number;
}

interface MealView {
  id: string;
  mealType: keyof typeof MEAL_TYPE_LABELS_FA;
  items: MealItemView[];
  totals: { kcal: number };
}

export interface DashboardPayload {
  date: string;
  goalKcal: number;
  bmr: number;
  tdee: number;
  macrosTarget: { proteinG: number; carbsG: number; fatG: number };
  consumedKcal: number;
  consumedMacros: { proteinG: number; carbsG: number; fatG: number; fiberG: number };
  remainingKcal: number;
  progress: number;
  meals: MealView[];
  mealCount: number;
  water: {
    goalMl: number;
    consumedMl: number;
    remainingMl: number;
    progress: number;
    entries: Array<{ id: string; amountMl: number; beverageType: string; loggedAt: string }>;
    glassMl: number;
  };
  needsOnboarding: boolean;
}

/**
 * Live home dashboard (P1-T06).
 *
 * All numbers arrive from the server: the goal and macro targets are the
 * engine's snapshot of the user's goal, the consumed numbers are summed from
 * the logged meals, and the water tally is the user's own log. Nothing on
 * this screen is a demo constant any more.
 */
export function LiveDashboard({ data, todayLabel }: { data: DashboardPayload; todayLabel: string }) {
  const [water, setWater] = useState(data.water);
  const [waterBusy, setWaterBusy] = useState(false);
  const [waterError, setWaterError] = useState<string | null>(null);

  const remaining = data.remainingKcal;
  const over = remaining < 0;

  async function addWater() {
    setWaterBusy(true);
    setWaterError(null);
    try {
      const res = await fetch("/api/v1/water", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountMl: water.glassMl }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.messageFa || "ثبت آب انجام نشد.");
      setWater(json.water);
    } catch (e) {
      setWaterError((e as Error).message);
    } finally {
      setWaterBusy(false);
    }
  }

  async function removeWater(id: string) {
    setWaterBusy(true);
    setWaterError(null);
    try {
      const res = await fetch(`/api/v1/water/${id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.messageFa || "حذف آب انجام نشد.");
      setWater(json.water ?? water);
    } catch (e) {
      setWaterError((e as Error).message);
    } finally {
      setWaterBusy(false);
    }
  }

  if (data.needsOnboarding) {
    return (
      <div className={styles.wrap}>
        <div className={styles.topRow}>
          <div>
            <p className={styles.date}>{todayLabel}</p>
            <h2 className={styles.hello}>سلام، امروزت چطور است؟</h2>
          </div>
          <Chip tone="warm">نیاز به تکمیل پروفایل</Chip>
        </div>

        <Card className={styles.emptyCard}>
          <h3 className={styles.emptyTitle}>برای دیدن حلقه کالری، پروفایل سلامتت را کامل کن</h3>
          <p className={styles.emptyText}>
            هدف کالری و ماکروها از موتور سلامت و پروفایل تو می‌آید. تا وقتی پروفایل کامل نشود، عددی
            نمایش داده نمی‌شود.
          </p>
          <Link className={styles.primaryLink} href="/onboarding">
            تکمیل پروفایل
          </Link>
        </Card>
      </div>
    );
  }

  const macros = [
    {
      label: "پروتئین",
      current: data.consumedMacros.proteinG,
      total: data.macrosTarget.proteinG,
      color: "sage" as const,
    },
    {
      label: "کربوهیدرات",
      current: data.consumedMacros.carbsG,
      total: data.macrosTarget.carbsG,
      color: "warm" as const,
    },
    {
      label: "چربی",
      current: data.consumedMacros.fatG,
      total: data.macrosTarget.fatG,
      color: "coral" as const,
    },
  ];

  return (
    <div className={styles.wrap}>
      <div className={styles.topRow}>
        <div>
          <p className={styles.date}>{todayLabel}</p>
          <h2 className={styles.hello}>سلام، امروزت چطور است؟</h2>
        </div>
        <Chip tone="mint">{toFaDigits(data.mealCount)} وعده ثبت‌شده</Chip>
      </div>

      <Card className={styles.calorieCard}>
        <div className={styles.ringRow}>
          <ProgressRing value={data.progress} size={148} color="warm">
            <span className={styles.ringMain}>{formatFaNumber(Math.abs(remaining))}</span>
            <span className={styles.ringSub}>{over ? "کالری بالای هدف" : "کالری مانده"}</span>
            <span className={styles.ringTotal}>از {formatFaNumber(data.goalKcal)}</span>
          </ProgressRing>
          <div className={styles.calorieSide}>
            <p className={styles.sideLabel}>امروز خورده‌ای</p>
            <p className={styles.sideValue}>{formatFaNumber(data.consumedKcal)} کالری</p>
            <p className={styles.sideHint}>
              BMR {formatFaNumber(data.bmr)} · TDEE {formatFaNumber(data.tdee)}
            </p>
            <Link className={styles.primaryLink} href="/nutrition">
              <IconPlus width={18} height={18} /> ثبت غذا
            </Link>
          </div>
        </div>

        <div className={styles.macroRow}>
          {macros.map((m) => (
            <div key={m.label} className={styles.macroItem}>
              <ProgressRing
                value={m.total > 0 ? m.current / m.total : 0}
                size={64}
                strokeWidth={7}
                color={m.color}
              >
                <span className={styles.macroNum}>
                  {formatFaNumber(Math.max(0, m.total - m.current))}
                </span>
              </ProgressRing>
              <span className={styles.macroLabel}>{m.label}</span>
              <span className={styles.macroUnit}>
                {formatFaNumber(Math.round(m.current))} از {formatFaNumber(Math.round(m.total))} گرم
              </span>
            </div>
          ))}
        </div>
      </Card>

      <div className={styles.twoGrid}>
        <Card className={styles.miniCard}>
          <div className={styles.miniHead}>
            <span className={styles.miniIconWater}>
              <IconWater width={18} height={18} />
            </span>
            <span className={styles.miniTitle}>آب</span>
          </div>
          <div className={styles.waterRow}>
            <ProgressRing value={water.progress} size={54} strokeWidth={6} color="water">
              <span className={styles.waterRingNum}>{formatFaNumber(water.consumedMl)}</span>
            </ProgressRing>
            <div className={styles.waterSide}>
              <p className={styles.sideValue}>{formatFaNumber(water.consumedMl)} میلی‌لیتر</p>
              <p className={styles.sideHint}>هدف {formatFaNumber(water.goalMl)} میلی‌لیتر</p>
            </div>
          </div>
          <Button onClick={addWater} disabled={waterBusy} size="md">
            <IconPlus width={18} height={18} /> یک لیوان ({formatFaNumber(water.glassMl)} میلی‌لیتر)
          </Button>
          {waterError ? <p className={styles.errorText}>{waterError}</p> : null}
          <Link className={styles.secondaryLink} href="/water">
            تنظیم هدف، یادآوری و تاریخچه
          </Link>
          {water.entries.length > 0 ? (
            <ul className={styles.waterList}>
              {water.entries.map((entry) => (
                <li key={entry.id} className={styles.waterItem}>
                  <span>{formatFaNumber(entry.amountMl)} میلی‌لیتر</span>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => removeWater(entry.id)}
                    disabled={waterBusy}
                  >
                    حذف
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>

        <Card className={styles.miniCard}>
          <div className={styles.miniHead}>
            <span className={styles.miniIconAi}>
              <IconSparkle width={18} height={18} />
            </span>
            <span className={styles.miniTitle}>وعده‌های امروز</span>
          </div>
          {data.meals.length === 0 ? (
            <p className={styles.sideHint}>امروز هنوز وعده‌ای ثبت نکرده‌ای.</p>
          ) : (
            <ul className={styles.mealMiniList}>
              {data.meals.map((meal) => (
                <li key={meal.id} className={styles.mealMiniItem}>
                  <span className={styles.mealMiniType}>{MEAL_TYPE_LABELS_FA[meal.mealType]}</span>
                  <span className={styles.mealMiniName}>
                    {meal.items.map((i) => i.nameFa).join("، ")}
                  </span>
                  <span className={styles.mealMiniKcal}>{toFaDigits(Math.round(meal.totals.kcal))}</span>
                </li>
              ))}
            </ul>
          )}
          <Link className={styles.secondaryLink} href="/nutrition">
            دیدن همه و ثبت وعده
          </Link>
          <Link className={styles.secondaryLink} href="/reports">
            روند وزن و شاخص‌های بدن
          </Link>
          <Link className={styles.secondaryLink} href="/habits">
            عادت‌های امروز و استریک
          </Link>
          <Link className={styles.secondaryLink} href="/settings">
            تنظیمات و حریم خصوصی
          </Link>
        </Card>
      </div>
    </div>
  );
}
