"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, Chip } from "@/components/ui";
import { formatFaNumber, formatFaDateJalali, toFaDigits } from "@/lib/fa";
import styles from "../reports.module.css";

type Period = "daily" | "weekly" | "monthly";

interface ReportMacros {
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

interface ReportBase {
  period: Period;
  kcal: number;
  avgKcalPerDay?: number;
  goalKcal?: number;
  macros: ReportMacros;
  water: { consumedMl: number; goalMl: number };
  workouts: { sessions: number; minutes: number };
  weight: {
    entries: number;
    firstWeightKg: number | null;
    lastWeightKg: number | null;
    changeKg: number | null;
  };
}

interface DailyReport extends ReportBase {
  period: "daily";
  date: string;
  mealCount: number;
  habits: { done: number; total: number };
}

interface AdaptiveEnergy {
  available: boolean;
  tdeeKcal: number | null;
  bmrKcal: number;
  formulaTdeeKcal: number;
  confidence: "low" | "medium" | "high";
  method: "calibrated" | "formula-only" | "insufficient-data";
  noteFa: string;
  windowDays: number;
  avgIntakeKcalPerDay: number;
  changePerWeekKg: number | null;
  loggedDays: number;
  weightDays: number;
}

interface WeeklyReport extends ReportBase {
  period: "weekly";
  weekStart: string;
  weekEnd: string;
  days: number;
  habits: { completions: number; scheduledDays: number; rate: number | null };
  smartCoach: { titleFa: string; sectionsFa: string[]; noteFa: string };
}

interface MonthlyReport extends ReportBase {
  period: "monthly";
  monthStart: string;
  monthEnd: string;
  days: number;
}

type Report = DailyReport | WeeklyReport | MonthlyReport;

const PERIOD_LABELS: Record<Period, string> = {
  daily: "روزانه",
  weekly: "هفتگی",
  monthly: "ماهانه",
};

function shiftDate(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
}

function shiftMonth(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function asDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function rangeLabel(report: Report): string {
  if (report.period === "daily") return formatFaDateJalali(asDate(report.date));
  if (report.period === "weekly") {
    return `${formatFaDateJalali(asDate(report.weekStart))} — ${formatFaDateJalali(asDate(report.weekEnd))}`;
  }
  return `${formatFaDateJalali(asDate(report.monthStart))} — ${formatFaDateJalali(asDate(report.monthEnd))}`;
}

/**
 * Reports hub (P5-T02). All figures come from the /api/v1/reports endpoint,
 * which only ever sums the user's own logged data.
 */
export function SummaryClient() {
  const [period, setPeriod] = useState<Period>("weekly");
  const [date, setDate] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [energy, setEnergy] = useState<AdaptiveEnergy | null>(null);

  const today = (): string => {
    const t = new Date();
    return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  const load = useCallback(async (p: Period, d: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reports?period=${p}&date=${d}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.messageFa || "گزارش دریافت نشد.");
      setReport(body.report as Report);
    } catch (e) {
      setError((e as Error).message);
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEnergy = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/health/energy");
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.energy) setEnergy(body.energy as AdaptiveEnergy);
    } catch {
      setEnergy(null);
    }
  }, []);

  useEffect(() => {
    void loadEnergy();
  }, [loadEnergy]);

  useEffect(() => {
    if (!date) return;
    void load(period, date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, period, load]);

  function selectPeriod(next: Period) {
    setPeriod(next);
    setDate((d) => d ?? today());
  }

  function step(deltaDays: number) {
    setDate((d) => {
      const base = d ?? today();
      return period === "monthly" ? shiftMonth(base, deltaDays / 30) : shiftDate(base, deltaDays);
    });
  }

  if (!date) return null;

  return (
    <div className={styles.wrap}>
      <div className={styles.tabs}>
        {(Object.keys(PERIOD_LABELS) as Period[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`${styles.tab} ${period === key ? styles.tabActive : ""}`}
            onClick={() => selectPeriod(key)}
          >
            {PERIOD_LABELS[key]}
          </button>
        ))}
      </div>

      <div className={styles.periodHead}>
        <h2 className={styles.title}>
          {period === "daily" ? "گزارش روزانه" : period === "weekly" ? "گزارش هفتگی" : "گزارش ماهانه"}
          {report ? <span className={styles.statLabel}> · {rangeLabel(report)}</span> : null}
        </h2>
        <div style={{ display: "flex", gap: "0.4rem" }}>
          <button type="button" className={styles.navBtn} onClick={() => step(period === "monthly" ? -30 : period === "weekly" ? -7 : -1)} disabled={loading}>
            قبلی
          </button>
          <button type="button" className={styles.navBtn} onClick={() => step(period === "monthly" ? 30 : period === "weekly" ? 7 : 1)} disabled={loading}>
            بعدی
          </button>
        </div>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {!report && loading ? <p className={styles.empty}>در حال دریافت…</p> : null}

      {report ? (
        <>
          <Card className={styles.trendCard}>
            <div className={styles.statsRow}>
              <div className={styles.stat}>
                <span className={styles.statLabel}>کالری</span>
                <span className={styles.statValue}>{toFaDigits(report.kcal)}</span>
              </div>
              {report.avgKcalPerDay != null ? (
                <div className={styles.stat}>
                  <span className={styles.statLabel}>میانگین روزانه</span>
                  <span className={styles.statValue}>{toFaDigits(report.avgKcalPerDay)}</span>
                </div>
              ) : null}
              {report.goalKcal ? (
                <div className={styles.stat}>
                  <span className={styles.statLabel}>هدف کالری</span>
                  <span className={styles.statValue}>{toFaDigits(report.goalKcal)}</span>
                </div>
              ) : null}
            </div>
            <div className={styles.statsRow}>
              <div className={styles.stat}>
                <span className={styles.statLabel}>پروتئین</span>
                <span className={styles.statValue}>{toFaDigits(report.macros.proteinG)} گرم</span>
              </div>
              <div className={styles.stat}>
                <span className={styles.statLabel}>کربوهیدرات</span>
                <span className={styles.statValue}>{toFaDigits(report.macros.carbsG)} گرم</span>
              </div>
              <div className={styles.stat}>
                <span className={styles.statLabel}>چربی</span>
                <span className={styles.statValue}>{toFaDigits(report.macros.fatG)} گرم</span>
              </div>
            </div>
            <div className={styles.statsRow}>
              <div className={styles.stat}>
                <span className={styles.statLabel}>آب</span>
                <span className={styles.statValue}>
                  {formatFaNumber(report.water.consumedMl)} / {formatFaNumber(report.water.goalMl)} مل
                </span>
              </div>
              <div className={styles.stat}>
                <span className={styles.statLabel}>تمرین</span>
                <span className={styles.statValue}>
                  {toFaDigits(report.workouts.sessions)} جلسه · {toFaDigits(report.workouts.minutes)} دقیقه
                </span>
              </div>
            </div>
            {period === "daily" && report.period === "daily" ? (
              <div className={styles.statsRow}>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>وعده‌ها</span>
                  <span className={styles.statValue}>{toFaDigits(report.mealCount)}</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>وزن‌کشی</span>
                  <span className={styles.statValue}>{toFaDigits(report.weight.entries)}</span>
                </div>
              </div>
            ) : null}
            {period !== "daily" ? (
              <div className={styles.statsRow}>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>وزن‌کشی</span>
                  <span className={styles.statValue}>{toFaDigits(report.weight.entries)}</span>
                </div>
                {report.weight.changeKg != null ? (
                  <div className={styles.stat}>
                    <span className={styles.statLabel}>تغییر وزن</span>
                    <span className={styles.statValue}>
                      {toFaDigits(report.weight.changeKg)} کیلوگرم
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Card>

          {energy ? (
            <Card className={styles.trendCard}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                <h2 className={styles.title}>موتور تطبیقی انرژی</h2>
                <Chip tone={energy.confidence === "high" ? "mint" : energy.confidence === "medium" ? "warm" : "neutral"}>
                  اطمینان: {energy.confidence === "high" ? "بالقوه" : energy.confidence === "medium" ? "متوسط" : "کم"}
                </Chip>
              </div>
              <div className={styles.statsRow}>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>
                    {energy.available ? "TDEE کالیبره‌شده" : "TDEE فرمول"}
                  </span>
                  <span className={styles.statValue}>
                    {toFaDigits(energy.available ? energy.tdeeKcal ?? energy.formulaTdeeKcal : energy.formulaTdeeKcal)}
                  </span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>BMR</span>
                  <span className={styles.statValue}>{toFaDigits(energy.bmrKcal)}</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>دریافت کالری</span>
                  <span className={styles.statValue}>{toFaDigits(energy.avgIntakeKcalPerDay)}</span>
                </div>
              </div>
              <p className={styles.statLabel}>{energy.noteFa}</p>
            </Card>
          ) : null}

          {period === "weekly" && report.period === "weekly" ? (
            <Card className={styles.coachSection}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <h2 className={styles.title}>دستور هفتگی Smart Coach</h2>
                <Chip tone="mint">بر اساس داده شما</Chip>
              </div>
              {report.smartCoach.sectionsFa.map((section, index) => (
                <p key={index}>{section}</p>
              ))}
              <p className={styles.statLabel}>{report.smartCoach.noteFa}</p>
            </Card>
          ) : null}

          {report.kcal === 0 && report.water.consumedMl === 0 && report.workouts.sessions === 0 ? (
            <p className={styles.empty}>
              در این بازه هنوز داده‌ی ثبت‌شده‌ای نیست — اعداد پس از ثبت غذا، آب، تمرین و وزن پر می‌شوند.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
