/**
 * P3-T05 — workout history page (server component).
 *
 * Shows workout calendar, weekly volume, personal records, and next-session
 * suggestion. All data comes from the database.
 */
import { redirect } from "next/navigation";
import { BottomNav, Card, Chip, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import {
  getWorkoutCalendar,
  getWeeklyVolume,
  getPersonalRecords,
  suggestNextSession,
  type CalendarDay,
  type WeeklyVolume,
  type PersonalRecord,
  type NextSessionSuggestion,
} from "@/server/workout-history-service";
import { formatFaNumber } from "@/lib/fa";
import Link from "next/link";
import styles from "./history.module.css";

interface HistoryData {
  calendar: CalendarDay[];
  volume: WeeklyVolume[];
  records: PersonalRecord[];
  suggestion: NextSessionSuggestion;
}

export default async function WorkoutHistoryPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/workout/history");

  const [calendar, volume, records, suggestion] = await Promise.all([
    getWorkoutCalendar(user.id, 90),
    getWeeklyVolume(user.id, 12),
    getPersonalRecords(user.id),
    suggestNextSession(user.id),
  ]);

  const totalSessions = calendar.reduce((sum, d) => sum + d.sessionCount, 0);
  const completedSessions = calendar.reduce(
    (sum, d) => sum + d.completedCount,
    0,
  );
  const totalSets = calendar.reduce((sum, d) => sum + d.totalSets, 0);

  return (
    <>
      <ScreenHeader
        title="تاریخچه تمرین"
        subtitle="تحلیل پایه‌ای از تمرینات شما"
      />
      <main className={styles.main}>
        {/* Summary cards */}
        <div className={styles.summaryGrid}>
          <Card soft className={styles.summaryCard}>
            <div className={styles.cardValue}>
              {formatFaNumber(totalSessions)}
            </div>
            <div className={styles.cardLabel}>جلسه کل (۹۰ روز)</div>
          </Card>
          <Card soft className={styles.summaryCard}>
            <div className={styles.cardValue}>
              {formatFaNumber(completedSessions)}
            </div>
            <div className={styles.cardLabel}>جلسه تکمیل‌شده</div>
          </Card>
          <Card soft className={styles.summaryCard}>
            <div className={styles.cardValue}>
              {formatFaNumber(totalSets)}
            </div>
            <div className={styles.cardLabel}>ست کل</div>
          </Card>
          <Card soft className={styles.summaryCard}>
            <div className={styles.cardValue}>
              {formatFaNumber(records.length)}
            </div>
            <div className={styles.cardLabel}>رکورد شخصی</div>
          </Card>
        </div>

        {/* Weekly volume chart */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>حجم هفتگی</h2>
          <div className={styles.chartWrap}>
            {volume.length === 0 ? (
              <p className={styles.empty}>داده‌ای برای نمایش نیست.</p>
            ) : (
              <div className={styles.volumeBars}>
                {volume.map((w) => {
                  const pct = Math.min(100, (w.totalSets / 20) * 100);
                  return (
                    <div key={w.weekStart} className={styles.volumeBar}>
                      <div className={styles.barLabel}>
                        {w.weekStart.slice(5)} <br />
                        {formatFaNumber(w.sessions)}جلسه
                      </div>
                      <div
                        className={styles.barFill}
                        style={{ height: `${pct}%` }}
                      />
                      <div className={styles.barValue}>
                        {formatFaNumber(w.totalSets)}ست
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Personal records */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>رکوردهای شخصی</h2>
          {records.length === 0 ? (
            <p className={styles.empty}>هیچ رکوردی ثبت نشده است.</p>
          ) : (
            <ul className={styles.recordList}>
              {records.map((r) => (
                <li key={r.exerciseId} className={styles.recordItem}>
                  <div className={styles.recordName}>{r.exerciseNameFa}</div>
                  <div className={styles.recordMeta}>
                    {r.bestWeightKg != null ? (
                      <>
                        <span className={styles.recordBest}>
                          بهترین وزن: {formatFaNumber(r.bestWeightKg)} kg
                        </span>
                        {r.bestWeightDate && (
                          <span> · {r.bestWeightDate.slice(5)}</span>
                        )}
                      </>
                    ) : (
                      <span className={styles.recordNone}>بدون ثبت وزن</span>
                    )}
                    {r.bestReps != null ? (
                      <>
                        <span className={styles.recordBest}>
                          بهترین تکرار: {formatFaNumber(r.bestReps)}
                        </span>
                        {r.bestRepsDate && (
                          <span> · {r.bestRepsDate.slice(5)}</span>
                        )}
                      </>
                    ) : (
                      <span className={styles.recordNone}>بدون ثبت تکرار</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Next session suggestion */}
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>پیشنهاد جلسه بعد</h2>
          <div className={styles.suggestionCard}>
            <div className={styles.suggestionHeader}>
              <span className={styles.suggestionLabel}>روزها از آخرین جلسه:</span>
              <span className={styles.suggestionValue}>
                {formatFaNumber(suggestion.restDaysSinceLastSession)}
              </span>
            </div>
            {suggestion.suggestedExercises.length === 0 ? (
              <p className={styles.empty}>حرکتی پیشنهاد نشده است.</p>
            ) : (
              <ul className={styles.suggestionList}>
                {suggestion.suggestedExercises.map((ex) => (
                  <li key={ex.exerciseId} className={styles.suggestionItem}>
                    <div className={styles.suggestionName}>{ex.exerciseNameFa}</div>
                    <div className={styles.suggestionMeta}>
                      <span className={styles.suggestionSet}>
                        {formatFaNumber(ex.suggestedSets)} ست
                      </span>
                      <span className={styles.suggestionRep}>
                        {formatFaNumber(ex.suggestedReps)} تکرار
                      </span>
                      {ex.suggestedWeightKg != null && (
                        <span className={styles.suggestionWeight}>
                          {formatFaNumber(ex.suggestedWeightKg)} kg
                        </span>
                      )}
                    </div>
                    <div className={styles.suggestionReason}>{ex.reason}</div>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/workout/player/new" className={styles.btnStartSession}>
              شروع جلسه جدید
            </Link>
          </div>
        </section>
      </main>
      <BottomNav active="workout" />
    </>
  );
}
