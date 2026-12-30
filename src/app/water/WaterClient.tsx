"use client";

import { useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import { BEVERAGE_LABELS_FA, BEVERAGE_TYPES, type BeverageType } from "@/lib/water";
import styles from "./water.module.css";

interface WaterDay {
  date: string;
  waterMl: number;
  otherMl: number;
  goalMl: number;
  progress: number;
}

interface WaterOverview {
  date: string;
  goalMl: number;
  goalIsManual: boolean;
  engineEstimateMl: number;
  glassMl: number;
  quickAmountsMl: number[];
  consumedMl: number;
  remainingMl: number;
  progress: number;
  entries: Array<{ id: string; amountMl: number; beverageType: string; loggedAt: string }>;
  preferences: {
    goalMl: number | null;
    glassMl: number;
    quickAmountsMl: number[];
    reminderEnabled: boolean;
    reminderStartHour: number;
    reminderEndHour: number;
    reminderIntervalMinutes: number;
  };
  reminder: { enabled: boolean; startHour: number; endHour: number; intervalMinutes: number };
  week: WaterDay[];
}

/**
 * Water screen (P1-T07): adjustable goal, personal glass, quick amounts,
 * other drinks in a separate category, the in-app reminder switch and the
 * seven-day history.
 */
export function WaterClient({ initial }: { initial: WaterOverview }) {
  const [water, setWater] = useState(initial);
  const [beverage, setBeverage] = useState<BeverageType>("water");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState<number | null>(initial.preferences.goalMl);
  const [glassInput, setGlassInput] = useState<number | null>(initial.preferences.glassMl);

  async function call(path: string, init: RequestInit): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(path, init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "انجام نشد.");
      if (data.water) setWater(data.water);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function add(amountMl: number) {
    return call("/api/v1/water", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountMl, beverageType: beverage }),
    });
  }

  function remove(id: string) {
    return call(`/api/v1/water/${id}`, { method: "DELETE" });
  }

  async function savePreferences(patch: Record<string, unknown>) {
    const ok = await call("/api/v1/water/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return ok;
  }

  async function saveGoal() {
    const ok = await savePreferences({ goalMl: goalInput, glassMl: glassInput });
    if (ok) setEditingGoal(false);
  }

  return (
    <div className={styles.wrap}>
      <Card className={styles.goalCard}>
        <div className={styles.goalHead}>
          <h2 className={styles.title}>هدف آب امروز</h2>
          <Chip tone="water">{formatFaNumber(water.goalMl)} میلی‌لیتر</Chip>
        </div>

        <div className={styles.progressTrack}>
          <div className={styles.progressFill} style={{ width: `${Math.min(100, water.progress * 100)}%` }} />
        </div>

        <p className={styles.goalNumbers}>
          {formatFaNumber(water.consumedMl)} میلی‌لیتر خورده‌ای · {formatFaNumber(water.remainingMl)} میلی‌لیتر مانده
        </p>

        <p className={styles.disclaimer}>
          ⚠️ هدف آب یک <strong>راهنمای عمومی و قابل تنظیم</strong> است، نه دستور درمانی. نیاز آب به
          سن، محیط، فعالیت، وضعیت پزشکی و محدودیت مایعات بستگی دارد؛ اگر پزشک محدودیت مایعات
          داده‌ای، عدد را متناسب با تو تنظیم کن.
        </p>

        {water.goalIsManual ? (
          <p className={styles.hint}>
            هدف را خودت تنظیم کرده‌ای. تخمین عمومی موتور: {formatFaNumber(water.engineEstimateMl)} میلی‌لیتر
          </p>
        ) : (
          <p className={styles.hint}>هدف فعلی از تخمین عمومی موتور (وزن + فعالیت) آمده است.</p>
        )}

        {editingGoal ? (
          <div className={styles.editBox}>
            <FaNumberInput
              label="هدف روزانه (میلی‌لیتر) — خالی = تخمین موتور"
              value={goalInput}
              onValueChange={setGoalInput}
              placeholder={formatFaNumber(water.engineEstimateMl)}
            />
            <FaNumberInput
              label="حجم لیوان شخصی (میلی‌لیتر)"
              value={glassInput}
              onValueChange={setGlassInput}
              placeholder="۲۵۰"
            />
            <div className={styles.actions}>
              <Button onClick={saveGoal} disabled={busy}>
                ذخیره
              </Button>
              <Button variant="ghost" onClick={() => setEditingGoal(false)}>
                انصراف
              </Button>
            </div>
          </div>
        ) : (
          <div className={styles.actions}>
            <Button variant="ghost" onClick={() => setEditingGoal(true)}>
              تنظیم هدف و لیوان
            </Button>
            {water.preferences.goalMl != null ? (
              <Button
                variant="ghost"
                onClick={() => savePreferences({ goalMl: null })}
                disabled={busy}
              >
                بازگشت به تخمین موتور
              </Button>
            ) : null}
          </div>
        )}
      </Card>

      <Card className={styles.logCard}>
        <h2 className={styles.title}>ثبت نوشیدنی</h2>

        <div className={styles.chipRow}>
          {BEVERAGE_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`${styles.chip} ${beverage === type ? styles.chipActive : ""}`}
              onClick={() => setBeverage(type)}
            >
              {BEVERAGE_LABELS_FA[type]}
            </button>
          ))}
        </div>
        <p className={styles.hint}>
          فقط «آب» به هدف روزانه اضافه می‌شود؛ بقیه در دسته جدا ثبت می‌شوند.
        </p>

        <div className={styles.quickRow}>
          <Button onClick={() => add(water.glassMl)} disabled={busy}>
            یک لیوان ({formatFaNumber(water.glassMl)})
          </Button>
          {water.quickAmountsMl.map((ml) => (
            <Button key={ml} variant="ghost" onClick={() => add(ml)} disabled={busy}>
              {formatFaNumber(ml)}
            </Button>
          ))}
        </div>

        {error ? <p className={styles.error}>{error}</p> : null}

        {water.entries.length > 0 ? (
          <ul className={styles.entryList}>
            {water.entries.map((entry) => (
              <li key={entry.id} className={styles.entry}>
                <span>{formatFaNumber(entry.amountMl)} میلی‌لیتر</span>
                <Chip tone={entry.beverageType === "water" ? "water" : "neutral"}>
                  {BEVERAGE_LABELS_FA[entry.beverageType as BeverageType] ?? entry.beverageType}
                </Chip>
                <span className={styles.entryTime}>{new Date(entry.loggedAt).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" })}</span>
                <button type="button" className={styles.linkButton} onClick={() => remove(entry.id)} disabled={busy}>
                  حذف
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.hint}>امروز هنوز چیزی ثبت نکرده‌ای.</p>
        )}
      </Card>

      <Card className={styles.reminderCard}>
        <div className={styles.goalHead}>
          <h2 className={styles.title}>یادآوری درون‌اپ</h2>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={water.reminder.enabled}
              onChange={(e) => savePreferences({ reminderEnabled: e.target.checked })}
              disabled={busy}
            />
            <span>{water.reminder.enabled ? "روشن" : "خاموش"}</span>
          </label>
        </div>
        <p className={styles.hint}>
          {water.reminder.enabled
            ? `یادآوری از ساعت ${toFaDigits(water.reminder.startHour)} تا ${toFaDigits(water.reminder.endHour)}، هر ${toFaDigits(water.reminder.intervalMinutes)} دقیقه.`
            : "یادآوری خاموش است. در MVP یادآوری فقط داخل خود اپ نمایش داده می‌شود."}
        </p>
        {water.reminder.enabled ? (
          <div className={styles.editBox}>
            <FaNumberInput
              label="ساعت شروع"
              value={water.reminder.startHour}
              onValueChange={(v) => v != null && savePreferences({ reminderStartHour: Math.round(v) })}
              placeholder="۸"
            />
            <FaNumberInput
              label="ساعت پایان"
              value={water.reminder.endHour}
              onValueChange={(v) => v != null && savePreferences({ reminderEndHour: Math.round(v) })}
              placeholder="۲۲"
            />
            <FaNumberInput
              label="فاصله (دقیقه)"
              value={water.reminder.intervalMinutes}
              onValueChange={(v) => v != null && savePreferences({ reminderIntervalMinutes: Math.round(v) })}
              placeholder="۱۲۰"
            />
          </div>
        ) : null}
      </Card>

      <Card className={styles.weekCard}>
        <h2 className={styles.title}>تاریخچه هفتگی</h2>
        <ul className={styles.weekList}>
          {water.week.map((day) => (
            <li key={day.date} className={styles.weekItem}>
              <span className={styles.weekDate}>{day.date}</span>
              <span className={styles.weekBar}>
                <span
                  className={styles.weekFill}
                  style={{ width: `${Math.min(100, day.progress * 100)}%` }}
                />
              </span>
              <span className={styles.weekValue}>{formatFaNumber(day.waterMl)}</span>
              {day.otherMl > 0 ? (
                <span className={styles.weekOther}>+{formatFaNumber(day.otherMl)}</span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className={styles.hint}>اعداد بر حسب میلی‌لیتر آب خالص هستند.</p>
      </Card>
    </div>
  );
}
