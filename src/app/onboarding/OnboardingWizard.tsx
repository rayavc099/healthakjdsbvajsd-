"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Chip, FaNumberInput, ScreenHeader } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import { ACTIVITY_LEVELS_FA, GOALS_FA, type OnboardingInput } from "@/lib/profile";
import { gregorianToJalali, jalaliMonthLength, JALALI_MONTHS_FA } from "@/lib/jalali";
import type { ActivityLevel, GoalType, SexForFormula } from "@/lib/health-engine";
import styles from "../auth-flow.module.css";

const STEPS = ["جنسیت و تولد", "قد و وزن", "هدف", "فعالیت", "ترجیحات", "جلسات ورزش", "برنامه اولیه"] as const;
const PRESET_RESTRICTIONS = ["گیاه‌خوار", "بدون گلوتن", "بدون لبنیات", "کم‌نمک", "بدون غذای دریایی", "رژیم کم‌کربوهیدرات"];
const PRESET_ALLERGIES = ["شیر", "تخم‌مرغ", "مغزها (بادام، گردو…)", "گلوتن", "سویا"];

interface Summary {
  bmi: number;
  bmiCategory: string | null;
  bmr: number;
  estimatedTdee: number;
  goalKcal: number;
  floored: boolean;
  macros: { proteinG: number; carbsG: number; fatG: number; fiberG: number };
  waterGoalMl: number;
  formulaVersion: string;
  ageYears: number;
}

export function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);

  const nowJalali = useMemo(() => {
    const n = new Date();
    return gregorianToJalali(n.getFullYear(), n.getMonth() + 1, n.getDate());
  }, []);

  const [sex, setSex] = useState<SexForFormula>("female");
  const [jy, setJy] = useState(nowJalali.jy - 25);
  const [jm, setJm] = useState(nowJalali.jm);
  const [jd, setJd] = useState(Math.min(nowJalali.jd, 28));
  const [heightCm, setHeightCm] = useState<number | null>(168);
  const [weightKg, setWeightKg] = useState<number | null>(65);
  const [goalType, setGoalType] = useState<GoalType>("lose");
  const [targetWeightKg, setTargetWeightKg] = useState<number | null>(null);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>("moderate");
  const [sessions, setSessions] = useState(3);
  const [restrictions, setRestrictions] = useState<string[]>([]);
  const [allergies, setAllergies] = useState<string[]>([]);
  const [allergyText, setAllergyText] = useState("");

  const years = useMemo(() => {
    const arr: number[] = [];
    for (let y = nowJalali.jy; y >= nowJalali.jy - 90; y--) arr.push(y);
    return arr;
  }, [nowJalali.jy]);
  const daysInMonth = jalaliMonthLength(jy, jm);

  function toggle(list: string[], value: string, setter: (v: string[]) => void) {
    setter(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  }

  async function submit() {
    setError(null);
    setBusy(true);
    const payload: OnboardingInput = {
      sexForFormula: sex,
      birthJalali: { jy, jm, jd },
      heightCm: heightCm ?? 0,
      currentWeightKg: weightKg ?? 0,
      goalType,
      targetWeightKg,
      activityLevel,
      sessionsPerWeek: sessions,
      dietaryRestrictions: restrictions,
      allergies: [...allergies, ...allergyText.split(/[،,]/).map((s) => s.trim()).filter(Boolean)],
    };
    try {
      const res = await fetch("/api/v1/profile/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت اطلاعات ناموفق بود.");
      setSummary(data.summary as Summary);
      setStep(STEPS.length - 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const progress = ((step + 1) / STEPS.length) * 100;

  return (
    <>
      <ScreenHeader title="شروع هوشمند سلامت" subtitle={`قدم ${toFaDigits(step + 1)} از ${toFaDigits(STEPS.length)} · ${STEPS[step]}`} />
      <main className={styles.wrap}>
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressBar} style={{ width: `${progress}%` }} />
        </div>
        {error ? <div className={styles.errorBox} role="alert">{error}</div> : null}

        {step === 0 && (
          <div className={styles.form}>
            <div>
              <h2 className={styles.stepTitle}>جنسیت و تاریخ تولد</h2>
              <p className={styles.stepHint}>برای محاسبه دقیق‌تر انرژی بدن استفاده می‌شود.</p>
            </div>
            <div className={styles.optionGrid}>
              <button type="button" className={`${styles.optionCard} ${sex === "female" ? styles.optionCardSelected : ""}`} onClick={() => setSex("female")}>
                <span className={styles.optionLabel}>زن</span>
              </button>
              <button type="button" className={`${styles.optionCard} ${sex === "male" ? styles.optionCardSelected : ""}`} onClick={() => setSex("male")}>
                <span className={styles.optionLabel}>مرد</span>
              </button>
            </div>
            <div>
              <label className={styles.stepTitle} style={{ fontSize: 15 }}>تاریخ تولد (شمسی)</label>
              <div className={styles.selectRow} style={{ marginTop: 8 }}>
                <select className={styles.select} value={jy} onChange={(e) => setJy(Number(e.target.value))} aria-label="سال تولد">
                  {years.map((y) => <option key={y} value={y}>{toFaDigits(y)}</option>)}
                </select>
                <select className={styles.select} value={jm} onChange={(e) => { setJm(Number(e.target.value)); }} aria-label="ماه تولد">
                  {JALALI_MONTHS_FA.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
                <select className={styles.select} value={jd} onChange={(e) => setJd(Number(e.target.value))} aria-label="روز تولد">
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>{toFaDigits(d)}</option>
                  ))}
                </select>
              </div>
              {jd > daysInMonth ? <p className={styles.stepHint}>روز انتخابی در این ماه وجود ندارد.</p> : null}
            </div>
            <Button size="lg" onClick={() => setStep(1)} disabled={jd > daysInMonth}>ادامه</Button>
          </div>
        )}

        {step === 1 && (
          <div className={styles.form}>
            <div>
              <h2 className={styles.stepTitle}>قد و وزن</h2>
              <p className={styles.stepHint}>هر وقت خواستی در تنظیمات اصلاح می‌شود.</p>
            </div>
            <FaNumberInput label="قد (سانتی‌متر)" value={heightCm} onValueChange={setHeightCm} />
            <FaNumberInput label="وزن فعلی (کیلوگرم)" value={weightKg} onValueChange={setWeightKg} />
            <FaNumberInput label="وزن هدف (اختیاری)" hint="اگر هدفت کم‌کردن یا زیادکردن وزن است بنویس." value={targetWeightKg} onValueChange={setTargetWeightKg} />
            <div className={styles.chipRow}>
              <Button variant="ghost" onClick={() => setStep(0)}>بازگشت</Button>
              <Button size="lg" style={{ flex: 1 }} onClick={() => setStep(2)} disabled={!heightCm || !weightKg}>ادامه</Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className={styles.form}>
            <h2 className={styles.stepTitle}>هدفت چیست؟</h2>
            <div className={styles.optionGrid1}>
              {GOALS_FA.map((g) => (
                <button key={g.key} type="button" className={`${styles.optionCard} ${goalType === g.key ? styles.optionCardSelected : ""}`} onClick={() => setGoalType(g.key)}>
                  <span className={styles.optionLabel}>{g.label}</span>
                  <span className={styles.optionHint}>{g.hint}</span>
                </button>
              ))}
            </div>
            <div className={styles.chipRow}>
              <Button variant="ghost" onClick={() => setStep(1)}>بازگشت</Button>
              <Button size="lg" style={{ flex: 1 }} onClick={() => setStep(3)}>ادامه</Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className={styles.form}>
            <h2 className={styles.stepTitle}>در یک روز معمولی چقدر فعال هستی؟</h2>
            <div className={styles.optionGrid1}>
              {ACTIVITY_LEVELS_FA.map((a) => (
                <button key={a.key} type="button" className={`${styles.optionCard} ${activityLevel === a.key ? styles.optionCardSelected : ""}`} onClick={() => setActivityLevel(a.key)}>
                  <span className={styles.optionLabel}>{a.label}</span>
                  <span className={styles.optionHint}>{a.hint}</span>
                </button>
              ))}
            </div>
            <div className={styles.chipRow}>
              <Button variant="ghost" onClick={() => setStep(2)}>بازگشت</Button>
              <Button size="lg" style={{ flex: 1 }} onClick={() => setStep(4)}>ادامه</Button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className={styles.form}>
            <h2 className={styles.stepTitle}>ترجیحات و حساسیت غذایی</h2>
            <p className={styles.stepHint}>اختیاری — برای پیشنهاد غذای امن‌تر استفاده می‌شود و هر وقت قابل تغییر است.</p>
            <div>
              <p className={styles.optionLabel} style={{ marginBottom: 8 }}>محدودیت‌ها</p>
              <div className={styles.chipRow}>
                {PRESET_RESTRICTIONS.map((r) => (
                  <button key={r} type="button" className={`${styles.toggleChip} ${restrictions.includes(r) ? styles.toggleChipOn : ""}`} onClick={() => toggle(restrictions, r, setRestrictions)}>{r}</button>
                ))}
              </div>
            </div>
            <div>
              <p className={styles.optionLabel} style={{ marginBottom: 8 }}>حساسیت‌ها</p>
              <div className={styles.chipRow}>
                {PRESET_ALLERGIES.map((r) => (
                  <button key={r} type="button" className={`${styles.toggleChip} ${allergies.includes(r) ? styles.toggleChipOn : ""}`} onClick={() => toggle(allergies, r, setAllergies)}>{r}</button>
                ))}
              </div>
              <input className={styles.textInput} style={{ marginTop: 12 }} placeholder="حساسیت دیگر (با ویرگول جدا کن)" value={allergyText} onChange={(e) => setAllergyText(e.target.value)} />
            </div>
            <div className={styles.chipRow}>
              <Button variant="ghost" onClick={() => setStep(3)}>بازگشت</Button>
              <Button size="lg" style={{ flex: 1 }} onClick={() => setStep(5)}>ادامه</Button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className={styles.form}>
            <h2 className={styles.stepTitle}>هفته‌ای چند جلسه ورزش می‌کنی؟</h2>
            <div className={styles.chipRow}>
              {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
                <button key={n} type="button" className={`${styles.toggleChip} ${sessions === n ? styles.toggleChipOn : ""}`} onClick={() => setSessions(n)}>
                  {toFaDigits(n)} جلسه
                </button>
              ))}
            </div>
            <p className={styles.stepHint}>اگر تازه شروع می‌کنی، صفر یا یک کاملاً طبیعی است؛ برنامه بر اساس همین تنظیم می‌شود.</p>
            <div className={styles.chipRow}>
              <Button variant="ghost" onClick={() => setStep(4)}>بازگشت</Button>
              <Button size="lg" style={{ flex: 1 }} onClick={() => void submit()} disabled={busy}>
                {busy ? "در حال ساخت برنامه…" : "ساخت برنامه اولیه"}
              </Button>
            </div>
          </div>
        )}

        {step === 6 && summary && (
          <div className={styles.form}>
            <div>
              <h2 className={styles.stepTitle}>برنامه اولیه تو آماده است</h2>
              <p className={styles.stepHint}>این اعداد تخمین اولیه‌اند و با ثبت روزانه‌ات دقیق‌تر می‌شوند — نه اندازه‌گیری قطعی.</p>
            </div>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.goalKcal)}</div>
                <div className={styles.summaryLabel}>هدف کالری روزانه</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.bmi, { decimals: 1 })}</div>
                <div className={styles.summaryLabel}>شاخص توده بدنی (BMI)</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.estimatedTdee)}</div>
                <div className={styles.summaryLabel}>مصرف تخمینی روزانه (TDEE)</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.macros.proteinG)}</div>
                <div className={styles.summaryLabel}>هدف پروتئین (گرم)</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.waterGoalMl)}</div>
                <div className={styles.summaryLabel}>هدف آب (میلی‌لیتر)</div>
              </div>
              <div className={styles.summaryItem}>
                <div className={styles.summaryValue}>{formatFaNumber(summary.ageYears)}</div>
                <div className={styles.summaryLabel}>سن محاسبه‌شده</div>
              </div>
            </div>
            <Card soft>
              <p style={{ fontSize: 14 }}>
                این اپ ابزار سلامت عمومی و آموزشی است و جایگزین نظر پزشک یا متخصص تغذیه نیست. اگر شرایط پزشکی داری، برنامه را با متخصص هماهنگ کن.
              </p>
              <div style={{ marginTop: 8 }}><Chip tone="mint">فرمول {toFaDigits(summary.formulaVersion)}</Chip></div>
            </Card>
            <Button size="lg" onClick={() => { router.push("/"); router.refresh(); }}>ورود به برنامه</Button>
          </div>
        )}
      </main>
    </>
  );
}
