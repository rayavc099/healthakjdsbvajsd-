"use client";

import { useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";
import styles from "./habits.module.css";

interface HabitView {
  id: string;
  title: string;
  description: string | null;
  presetKey: string | null;
  schedule: number[];
  scheduleLabelsFa: string[];
  color: string | null;
  active: boolean;
  scheduledToday: boolean;
  doneCountToday: number;
  doneToday: boolean;
  streak: number;
  sortOrder: number;
}

interface HabitPreset {
  key: string;
  title: string;
  description: string;
  color: string;
  schedule: number[];
  scheduleLabelsFa: string[];
}

interface HabitsSummary {
  todayIso: string;
  total: number;
  doneToday: number;
  remainingToday: number;
  messageFa: string;
}

interface HabitsInitial {
  habits: HabitView[];
  presets: HabitPreset[];
  summary: HabitsSummary;
}

interface HabitsPayload {
  ok: boolean;
  habits: HabitView[];
  presets: HabitPreset[];
  summary: HabitsSummary;
}

/**
 * Habits screen (P5-T01): today's check-off, honest streaks, preset
 * templates and personal habits. All copy is gentle — never punitive.
 */
export function HabitsClient({ initial }: { initial: HabitsInitial }) {
  const [data, setData] = useState<HabitsInitial>(initial);
  const [title, setTitle] = useState("");
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const [selectedDays, setSelectedDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/v1/habits");
    if (res.ok) {
      const body = (await res.json()) as HabitsPayload;
      setData({ habits: body.habits, presets: body.presets, summary: body.summary });
    }
  }

  async function completeHabit(habit: HabitView) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(`/api/v1/habits/${habit.id}/complete`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.messageFa || "ثبت完成 انجام نشد.");
      setNote(body?.habit ? "عادت امروز انجام شد." : null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteHabit(habit: HabitView) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/habits/${habit.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("حذف انجام نشد.");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function pickPreset(preset: HabitPreset) {
    setPresetKey(preset.key);
    setTitle(preset.title);
    setSelectedDays(preset.schedule);
  }

  function toggleDay(day: number) {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  async function addHabit() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/v1/habits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          presetKey: presetKey ?? undefined,
          schedule: selectedDays,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.messageFa || "ثبت عادت انجام نشد.");
      setTitle("");
      setPresetKey(null);
      setSelectedDays([0, 1, 2, 3, 4, 5, 6]);
      setNote("عادت جدید اضافه شد.");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const DAY_LABELS_FA = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"];

  return (
    <div className={styles.wrap}>
      <Card className={styles.summaryCard}>
        <p className={styles.summaryMessage}>{data.summary.messageFa}</p>
        <div className={styles.chips}>
          <Chip tone={data.summary.doneToday > 0 ? "mint" : "warm"}>
            {toFaDigits(data.summary.doneToday)} انجام‌شده
          </Chip>
          <Chip tone="neutral">{toFaDigits(data.summary.remainingToday)} باقی‌مانده</Chip>
          <Chip tone="neutral">{toFaDigits(data.summary.total)} عادت کل</Chip>
        </div>
      </Card>

      <Card className={styles.todayCard}>
        <h2 className={styles.title}>عادت‌های امروز</h2>
        {data.habits.length === 0 ? (
          <p className={styles.empty}>هنوز عادت‌ی اضافه نکرده‌ای — بالای این صفحه یکتان بساز.</p>
        ) : (
          <ul className={styles.habitList}>
            {data.habits.map((habit) => (
              <li key={habit.id} className={styles.habitItem}>
                <div className={styles.habitMain}>
                  <span
                    className={styles.habitMark}
                    style={habit.color ? { background: habit.color } : undefined}
                  >
                    {habit.doneToday ? "✓" : "○"}
                  </span>
                  <div className={styles.habitSide}>
                    <span className={styles.habitTitle}>{habit.title}</span>
                    {habit.description ? (
                      <span className={styles.habitDesc}>{habit.description}</span>
                    ) : null}
                    <span className={styles.habitMeta}>
                      {habit.scheduleLabelsFa.length > 0
                        ? `${habit.scheduleLabelsFa.join("، ")} · `
                        : ""}
                      {habit.streak > 0 ? `${toFaDigits(habit.streak)} روز پیاپی` : "شروع تازه"}
                    </span>
                  </div>
                </div>
                <div className={styles.habitActions}>
                  {habit.scheduledToday ? (
                    <Button
                      onClick={() => completeHabit(habit)}
                      disabled={busy || habit.doneToday}
                      variant={habit.doneToday ? "secondary" : "primary"}
                    >
                      {habit.doneToday ? "انجام‌شده" : "انجام شد"}
                    </Button>
                  ) : (
                    <Chip tone="neutral">امروز برنامه‌ی ندارد</Chip>
                  )}
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => deleteHabit(habit)}
                    disabled={busy}
                  >
                    حذف
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {note ? <p className={styles.note}>{note}</p> : null}
        {error ? <p className={styles.error}>{error}</p> : null}
      </Card>

      <Card className={styles.addCard}>
        <h2 className={styles.title}>عادت جدید</h2>
        <p className={styles.statLabel}>می‌توانی از پیش‌تراش‌های آماده شروع کنی یا عادت شخصی بسازی.</p>
        <div className={styles.presetRow}>
          {data.presets.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className={`${styles.presetChip} ${presetKey === preset.key ? styles.presetChipActive : ""}`}
              onClick={() => pickPreset(preset)}
            >
              {preset.title}
            </button>
          ))}
        </div>
        <div className={styles.inputRow}>
          <input
            className={styles.textInput}
            placeholder={presetKey ? "عنوان (از پیش‌تراش برمی‌آید)" : "عنوان عادت، مثل: صبحانه خوردن"}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
          />
        </div>
        <div className={styles.dayRow}>
          {DAY_LABELS_FA.map((label, index) => (
            <button
              key={label}
              type="button"
              className={`${styles.dayChip} ${selectedDays.includes(index) ? styles.dayChipActive : ""}`}
              onClick={() => toggleDay(index)}
            >
              {label}
            </button>
          ))}
        </div>
        <Button onClick={addHabit} disabled={busy || title.trim().length === 0 || selectedDays.length === 0}>
          افزودن عادت
        </Button>
      </Card>
    </div>
  );
}
