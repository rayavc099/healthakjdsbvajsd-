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

interface WeightGoalLinePayload {
  available: boolean;
  anchorWeightKg: number;
  anchorDate: string;
  targetWeightKg: number | null;
  weeklyRateKg: number;
  projectedWeeks: number;
  projectedDate: string | null;
  points: Array<{ date: string; weightKg: number }>;
  noteFa: string;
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
  goalLine: WeightGoalLinePayload | null;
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

interface ChartAxisProps {
  points: WeightPoint[];
  goalLine: WeightGoalLinePayload | null;
  minWeight: number;
  span: number;
}

const PLOT_W = 190;
const TOP = 15;
const BOTTOM = 105;

/**
 * The weight chart (P1-T08 data, P4-T12 goal line): x maps DATES across the
 * combined timeline (data + goal trajectory) so the dashed goal line aligns
 * with the real weigh-ins. y maps weight, clamped so an out-of-range goal
 * point still renders inside the plot.
 */
function ChartAxis({ points, goalLine, minWeight, span }: ChartAxisProps) {
  const startOptions = [points[0]?.date, goalLine?.anchorDate].filter(Boolean) as string[];
  const timelineStart = startOptions.sort((a, b) => (a < b ? -1 : 1))[0];
  const endOptions = [points[points.length - 1]?.date, goalLine?.projectedDate].filter(
    Boolean,
  ) as string[];
  const timelineEnd = endOptions.sort((a, b) => (a < b ? -1 : 1)).slice(-1)[0];

  const toX = (date: string) => {
    const start = Date.parse(`${timelineStart}T00:00:00Z`);
    const end = Date.parse(`${timelineEnd}T00:00:00Z`);
    const t = Date.parse(`${date}T00:00:00Z`);
    const frac = end === start ? 0 : (t - start) / (end - start);
    return 20 + frac * PLOT_W;
  };
  const toY = (weightKg: number) => {
    const y = BOTTOM - ((weightKg - minWeight) / span) * (BOTTOM - TOP);
    return Math.min(BOTTOM, Math.max(TOP, y));
  };

  return (
    <>
      {points.map((point) => {
        const x = toX(point.date);
        const y = toY(point.weightKg);
        const avgY = point.movingAverageKg == null ? null : toY(point.movingAverageKg);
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
            .map((point) => {
              if (point.movingAverageKg == null) return null;
              return `${toX(point.date)},${toY(point.movingAverageKg)}`;
            })
            .filter(Boolean)
            .join(" ")}
        />
      ) : null}
      {goalLine?.available ? (
        <>
          <line
            className={styles.anchorLine}
            x1={toX(goalLine.anchorDate)}
            x2={PLOT_W + 20}
            y1={toY(goalLine.anchorWeightKg)}
            y2={toY(goalLine.anchorWeightKg)}
          />
          <polyline
            className={styles.goalLine}
            points={goalLine.points.map((p) => `${toX(p.date)},${toY(p.weightKg)}`).join(" ")}
          />
        </>
      ) : null}
    </>
  );
}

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
              {/* P4-T12: date-based x axis so the goal trajectory aligns with the data. */}
              <ChartAxis
                points={points}
                goalLine={report.goalLine}
                minWeight={minWeight}
                span={span}
              />
            </svg>
            <p className={styles.legend}>
              <span className={styles.legendDot} /> هر ثبت · <span className={styles.legendAvg} /> میانگین
              متحرک ۷ روزه
              {report.goalLine?.available ? (
                <>
                  {" · "}
                  <span className={styles.legendDash} /> خط منبری
                  {" · "}
                  <span className={styles.legendGoal} /> هدف محرک
                </>
              ) : null}
            </p>
            {report.goalLine?.available ? (
              <p className={styles.trendMessage}>{report.goalLine.noteFa}</p>
            ) : null}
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
          {report.goalLine?.available ? (
            <>
              <div className={styles.stat}>
                <span className={styles.statLabel}>خط منبری</span>
                <span className={styles.statValue}>
                  {toFaDigits(report.goalLine.anchorWeightKg)} کیلوگرم
                </span>
              </div>
              <div className={styles.stat}>
                <span className={styles.statLabel}>هدف محرک</span>
                <span className={styles.statValue}>
                  {report.goalLine.targetWeightKg != null
                    ? `${toFaDigits(report.goalLine.targetWeightKg)} کیلوگرم`
                    : "—"}
                  {report.goalLine.projectedDate
                    ? ` · ${report.goalLine.projectedDate.slice(5).replace("-", "/")}`
                    : ""}
                </span>
              </div>
            </>
          ) : null}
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
