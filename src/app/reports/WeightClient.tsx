"use client";

import { useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import styles from "./reports.module.css";

interface WeightPoint {
  date: string;
  weightKg: number;
  movingAverageKg: number | null;
}

interface WeightTrend {
  direction: "up" | "down" | "flat" | "unknown";
  changePerWeekKg: number | null;
  latestAverageKg: number | null;
  confidence: "low" | "medium" | "high";
  entryCount: number;
  dayCount: number;
  messageFa: string;
}

interface WeightReportPayload {
  entries: Array<{ id: string; weightKg: number; measuredAt: string }>;
  points: WeightPoint[];
  trend: WeightTrend;
  current: {
    weightKg: number | null;
    bmi: number | null;
    bmiCategory: string | null;
    bmiNote: string;
    bmiAdultApplicable: boolean;
    waistCm: number | null;
    waistToHeightRatio: number | null;
    goalWeightKg: number | null;
  };
  measurements: {
    waistCm: number | null;
    hipCm: number | null;
    neckCm: number | null;
    bodyFatPercent: number | null;
  } | null;
  guidanceFa: string[];
}

const CONFIDENCE_FA: Record<WeightTrend["confidence"], string> = {
  low: "اطمینان کم",
  medium: "اطمینان متوسط",
  high: "اطمینان بالا",
};

const BMI_CATEGORY_FA: Record<string, string> = {
  underweight: "کم‌وزن",
  normal: "نرمال",
  overweight: "اضافه‌وزن",
  obese: "چاقی",
};

/**
 * Weight and trend (P1-T08).
 * BMI is never shown alone: the trend and the waist measurement sit right
 * next to it, and the engine's own screening note is always visible.
 */
export function WeightClient({ initial }: { initial: WeightReportPayload }) {
  const [report, setReport] = useState(initial);
  const [weight, setWeight] = useState<number | null>(null);
  const [waist, setWaist] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/v1/health/weights");
    const data = await res.json().catch(() => ({}));
    if (res.ok) setReport(data);
  }

  async function submitWeight() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/health/weight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weightKg: weight }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت وزن انجام نشد.");
      setWeight(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitWaist() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/health/measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ waistCm: waist }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت اندازه انجام نشد.");
      setWaist(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const points = report.points;
  const minWeight = points.length ? Math.min(...points.map((p) => p.weightKg)) - 1 : 0;
  const maxWeight = points.length ? Math.max(...points.map((p) => p.weightKg)) + 1 : 1;
  const span = Math.max(0.1, maxWeight - minWeight);

  return (
    <div className={styles.wrap}>
      <Card className={styles.logCard}>
        <h2 className={styles.title}>ثبت وزن</h2>
        <div className={styles.inputRow}>
          <FaNumberInput
            label="وزن (کیلوگرم)"
            value={weight}
            onValueChange={setWeight}
            placeholder="۷۵"
          />
          <Button onClick={submitWeight} disabled={busy || weight == null}>
            ثبت
          </Button>
        </div>
        <ul className={styles.guidance}>
          {report.guidanceFa.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
        {error ? <p className={styles.error}>{error}</p> : null}
      </Card>

      <Card className={styles.trendCard}>
        <div className={styles.trendHead}>
          <h2 className={styles.title}>روند وزن</h2>
          <Chip tone={report.trend.confidence === "high" ? "mint" : "warm"}>
            {CONFIDENCE_FA[report.trend.confidence]}
          </Chip>
        </div>

        <p className={styles.trendMessage}>{report.trend.messageFa}</p>

        {points.length > 0 ? (
          <div className={styles.chart}>
            <svg viewBox={`0 0 ${Math.max(points.length * 40, 200)} 120`} className={styles.svg}>
              {points.map((point, index) => {
                const x = 20 + index * 40;
                const y = 110 - ((point.weightKg - minWeight) / span) * 90;
                const avgY =
                  point.movingAverageKg == null
                    ? null
                    : 110 - ((point.movingAverageKg - minWeight) / span) * 90;
                return (
                  <g key={point.date}>
                    <circle cx={x} cy={y} r={3} className={styles.dot} />
                    {avgY != null ? <circle cx={x} cy={avgY} r={2.5} className={styles.avgDot} /> : null}
                  </g>
                );
              })}
              {points.length > 1 ? (
                <polyline
                  className={styles.avgLine}
                  points={points
                    .map((point, index) => {
                      if (point.movingAverageKg == null) return null;
                      const x = 20 + index * 40;
                      const y = 110 - ((point.movingAverageKg - minWeight) / span) * 90;
                      return `${x},${y}`;
                    })
                    .filter(Boolean)
                    .join(" ")}
                />
              ) : null}
            </svg>
            <p className={styles.legend}>
              <span className={styles.legendDot} /> هر ثبت · <span className={styles.legendAvg} /> میانگین
              متحرک ۷ روزه
            </p>
          </div>
        ) : (
          <p className={styles.empty}>هنوز وزنی ثبت نکرده‌ای.</p>
        )}

        <div className={styles.statsRow}>
          <div className={styles.stat}>
            <span className={styles.statLabel}>وزن فعلی</span>
            <span className={styles.statValue}>
              {report.current.weightKg != null ? `${toFaDigits(report.current.weightKg)} کیلوگرم` : "—"}
            </span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>هدف وزن</span>
            <span className={styles.statValue}>
              {report.current.goalWeightKg != null
                ? `${toFaDigits(report.current.goalWeightKg)} کیلوگرم`
                : "—"}
            </span>
          </div>
          <div className={styles.stat}>
            <span className={styles.statLabel}>دور کمر</span>
            <span className={styles.statValue}>
              {report.current.waistCm != null ? `${toFaDigits(report.current.waistCm)} سانتی‌متر` : "—"}
            </span>
          </div>
        </div>
      </Card>

      <Card className={styles.bmiCard}>
        <h2 className={styles.title}>شاخص توده بدن (BMI)</h2>
        {report.current.bmi != null ? (
          <>
            <p className={styles.bmiValue}>
              {formatFaNumber(report.current.bmi)}
              {report.current.bmiCategory ? ` — ${BMI_CATEGORY_FA[report.current.bmiCategory]}` : ""}
            </p>
            {report.current.waistToHeightRatio != null ? (
              <p className={styles.statLabel}>
                نسبت دور کمر به قد: {toFaDigits(report.current.waistToHeightRatio)}
              </p>
            ) : null}
            <p className={styles.bmiNote}>{report.current.bmiNote}</p>
            {!report.current.bmiAdultApplicable ? (
              <p className={styles.bmiNote}>
                برای کودکان و نوجوانان باید از نمودارهای متناسب با سن و جنس استفاده شود.
              </p>
            ) : null}
          </>
        ) : (
          <p className={styles.empty}>برای محاسبه BMI، قد در پروفایل و حداقل یک ثبت وزن لازم است.</p>
        )}
      </Card>

      <Card className={styles.logCard}>
        <h2 className={styles.title}>ثبت دور کمر</h2>
        <div className={styles.inputRow}>
          <FaNumberInput
            label="دور کمر (سانتی‌متر)"
            value={waist}
            onValueChange={setWaist}
            placeholder="۹۲"
          />
          <Button onClick={submitWaist} disabled={busy || waist == null}>
            ثبت
          </Button>
        </div>
        <p className={styles.statLabel}>
          دور کمر کنار BMI و روند وزن معنا پیدا می‌کند؛ به‌تنهایی هیچ عددی تفسیر نمی‌شود.
        </p>
      </Card>
    </div>
  );
}
