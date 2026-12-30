/**
 * P3-T04 — workout player client component.
 *
 * Interactive player: shows exercises one at a time, logs sets with actual
 * reps/weight/rest, rest timer between sets, previous/next navigation, and
 * records RPE + discomfort note at the end.
 */
"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Card,
  Chip,
  ExerciseMedia,
  ProgressRing,
  ScreenHeader,
} from "@/components/ui";

interface SetInput {
  targetReps: number | null;
  targetWeightKg: number | null;
  actualReps: string;
  actualWeightKg: string;
  restSeconds: string;
}

interface ExercisePlayerProps {
  session: {
    id: string;
    titleFa: string | null;
    startedAt: number;
    endedAt: number | null;
    perceivedExertion: number | null;
    discomfortNote: string | null;
    completed: boolean;
    sets: Array<{
      id: string;
      exerciseId: string;
      setOrder: number;
      targetReps: number | null;
      targetWeightKg: number | null;
      actualReps: number | null;
      actualWeightKg: number | null;
      restSeconds: number | null;
      performedAt: number | null;
      completed: boolean;
    }>;
  };
  planExercises: Array<{
    exerciseId: string;
    weekDay: string;
    sessionLabelFa: string;
    targetSets: number | null;
    targetReps: number | null;
    targetWeightKg: number | null;
    sortOrder: number;
  }> | null;
}

interface ExerciseWithMedia {
  id: string;
  nameFa: string;
  nameEn: string | null;
  descriptionFa: string | null;
  category: string;
  primaryMuscle: string;
  difficulty: string;
  equipment: string[];
  locationType: string;
  instructionsFa: string | null;
  breathingFa: string | null;
  commonMistakesFa: string | null;
  precautionsFa: string | null;
  imageUrl: string | null;
}

const DAYS_FA: Record<string, string> = {
  sat: "شنبه",
  sun: "یک‌شنبه",
  mon: "دوشنبه",
  tue: "سه‌شنبه",
  wed: "چهارشنبه",
  thu: "پنج‌شنبه",
  fri: "جمعه",
};

export function PlayerClient({
  session,
  planExercises,
}: ExercisePlayerProps) {
  const router = useRouter();
  const [exercises, setExercises] = useState<ExerciseWithMedia[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [setInputs, setSetInputs] = useState<SetInput[]>([]);
  const [restSeconds, setRestSeconds] = useState(0);
  const [restTimerRunning, setRestTimerRunning] = useState(false);
  const [rpe, setRpe] = useState<string>("");
  const [discomfortNote, setDiscomfortNote] = useState("");
  const [showSummary, setShowSummary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Initialize exercises from plan or empty
  useEffect(() => {
    if (planExercises && planExercises.length > 0) {
      // In a real app, we'd fetch exercise details from the API.
      // For now, create placeholder entries.
      const exList: ExerciseWithMedia[] = planExercises.map((pe) => ({
        id: pe.exerciseId,
        nameFa: "حرکت " + pe.exerciseId,
        nameEn: null,
        descriptionFa: null,
        category: "strength",
        primaryMuscle: "chest",
        difficulty: "beginner",
        equipment: ["bodyweight"],
        locationType: "both",
        instructionsFa: null,
        breathingFa: null,
        commonMistakesFa: null,
        precautionsFa: null,
        imageUrl: null,
      }));
      setExercises(exList);
      // Initialize set inputs for the first exercise
      const initialSets: SetInput[] = [];
      const targetSets = exList[0] ? 3 : 0;
      for (let i = 0; i < targetSets; i++) {
        initialSets.push({
          targetReps: 10,
          targetWeightKg: null,
          actualReps: "",
          actualWeightKg: "",
          restSeconds: "60",
        });
      }
      setSetInputs(initialSets);
    }
  }, [planExercises]);

  const currentExercise = exercises[currentIndex];
  const currentSessionSets = session.sets.filter(
    (s) => s.exerciseId === currentExercise?.id,
  );

  const startRestTimer = useCallback((seconds: number) => {
    setRestSeconds(seconds);
    setRestTimerRunning(true);
  }, []);

  useEffect(() => {
    if (restTimerRunning && restSeconds > 0) {
      const timer = setInterval(() => {
        setRestSeconds((prev) => {
          if (prev <= 1) {
            setRestTimerRunning(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [restTimerRunning, restSeconds]);

  const logSet = async (setOrder: number) => {
    const input = setInputs[setOrder - 1];
    if (!input) return;

    const actualReps = input.actualReps ? Number(input.actualReps) : null;
    const actualWeightKg = input.actualWeightKg ? Number(input.actualWeightKg) : null;
    const restSecondsVal = input.restSeconds ? Number(input.restSeconds) : null;

    if (actualReps == null || actualWeightKg == null) {
      setError("تعداد تکرار و وزن را وارد کنید.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/v1/workout-sessions/${session.id}/sets`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            exerciseId: currentExercise!.id,
            setOrder,
            targetReps: input.targetReps,
            targetWeightKg: input.targetWeightKg,
            actualReps,
            actualWeightKg,
            restSeconds: restSecondsVal,
            performedAt: Date.now(),
          }),
        },
      );

      if (!res.ok) {
        const err = await res.json();
        setError(err.messageFa || "خطا در ثبت ست");
        setSaving(false);
        return;
      }

      const data = await res.json();
      // Update local state
      setSetInputs((prev) => {
        const next = [...prev];
        next[setOrder - 1] = {
          ...next[setOrder - 1],
          actualReps: String(actualReps),
          actualWeightKg: String(actualWeightKg),
        };
        return next;
      });

      // Start rest timer if not the last set
      if (setOrder < (currentExercise ? 3 : 0) && restSecondsVal) {
        startRestTimer(restSecondsVal);
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch {
      setError("خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  const nextExercise = () => {
    if (currentIndex < exercises.length - 1) {
      setCurrentIndex((prev) => prev + 1);
      // Reset set inputs for next exercise
      const initialSets: SetInput[] = [];
      for (let i = 0; i < 3; i++) {
        initialSets.push({
          targetReps: 10,
          targetWeightKg: null,
          actualReps: "",
          actualWeightKg: "",
          restSeconds: "60",
        });
      }
      setSetInputs(initialSets);
      setRestSeconds(0);
      setRestTimerRunning(false);
    } else {
      setShowSummary(true);
    }
  };

  const prevExercise = () => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const completeSession = async () => {
    const rpeVal = rpe ? Number(rpe) : null;
    if (rpeVal != null && (rpeVal < 1 || rpeVal > 10)) {
      setError("سختی محسوس باید بین ۱ تا ۱۰ باشد.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/v1/workout-sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          perceivedExertion: rpeVal,
          discomfortNote: discomfortNote || null,
        }),
      });

      if (!res.ok) {
        setError("خطا در تکمیل جلسه");
        setSaving(false);
        return;
      }

      router.push("/workout");
    } catch {
      setError("خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  if (session.completed) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <Card className="p-6 max-w-md w-full">
          <h2 className="text-2xl font-bold text-forest">تمرین تمام شد ✅</h2>
          <p className="text-muted">{session.titleFa || "جلسه تمرین"} با موفقیت ذخیره شد.</p>
          <Button onClick={() => router.push("/workout")} className="mt-4 w-full">
            برگشت به داشبورد
          </Button>
        </Card>
      </div>
    );
  }

  if (showSummary) {
    return (
      <div className="max-w-md w-full mx-auto">
        <ScreenHeader title="خلاصه پایان تمرین" subtitle="سختی محسوس و یادداشت را ثبت کنید" />
        <Card className="p-6">
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-forest">سختی محسوس (RPE ۱–۱۰)</label>
              <input
                type="number"
                min="1"
                max="10"
                value={rpe}
                onChange={(e) => setRpe(e.target.value)}
                className="mt-1 w-full border border-line rounded-lg px-3 py-2 text-right"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-forest">یادداشت درد یا 인هning</label>
              <textarea
                value={discomfortNote}
                onChange={(e) => setDiscomfortNote(e.target.value)}
                rows={3}
                className="mt-1 w-full border border-line rounded-lg px-3 py-2 text-right"
              />
            </div>
            <Button
              onClick={completeSession}
              disabled={saving}
              className="w-full"
            >
              {saving ? "ذخیره..." : "تکمیل جلسه"}
            </Button>
            {error && <p className="text-sm text-rose">{error}</p>}
          </div>
        </Card>
      </div>
    );
  }

  if (!currentExercise) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <Card className="p-6">
          <p>حرکتی برای این جلسه تعریف نشده است.</p>
          <Button onClick={() => router.push("/workout")}>برگشت</Button>
        </Card>
      </div>
    );
  }

  const progress = ((currentIndex) / exercises.length) * 100;

  return (
    <div className="max-w-2xl w-full mx-auto px-4">
        <ScreenHeader
        title={currentExercise.nameFa}
        subtitle={currentExercise.descriptionFa ?? undefined}
      />

      {/* Progress */}
      <div className="w-full bg-surface border border-line rounded-lg h-2 mb-6 overflow-hidden">
        <div
          className="bg-sage h-full"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Exercise info */}
        <div className="lg:col-span-4 space-y-4">
          {currentExercise.imageUrl && (
            <ExerciseMedia
              media={[
                {
                  mediaType: "image",
                  url: currentExercise.imageUrl,
                  thumbnailUrl: null,
                  durationSeconds: null,
                  licenseNote: "Wikimedia Commons — CC BY-SA 4.0",
                  licenseSource: null,
                  sortOrder: 0,
                },
              ]}
              nameFa={currentExercise.nameFa}
            />
          )}
          <Chip tone="mint">
            {currentExercise.category}
          </Chip>
          <Chip tone="neutral">
            {currentExercise.difficulty}
          </Chip>
          {currentExercise.instructionsFa && (
            <Card soft className="p-4">
              <h3 className="font-bold text-forest">نحوه انجام</h3>
              <p className="text-sm text-muted">{currentExercise.instructionsFa}</p>
            </Card>
          )}
          {currentExercise.breathingFa && (
            <Card soft className="p-4">
              <h3 className="font-bold text-forest">نفس‌دهی</h3>
              <p className="text-sm text-muted">{currentExercise.breathingFa}</p>
            </Card>
          )}
        </div>

        {/* Set logging */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-forest">
              ست‌ها — حرکت {currentIndex + 1} از {exercises.length}
            </h3>
            <button
              onClick={prevExercise}
              disabled={currentIndex === 0}
              className="text-sm text-sage disabled:opacity-50"
            >
              قبلی
            </button>
            <button
              onClick={nextExercise}
              disabled={currentIndex === exercises.length - 1}
              className="text-sm text-sage disabled:opacity-50"
            >
              بعدی
            </button>
          </div>

          {setInputs.map((input, idx) => {
            const existingSet = currentSessionSets.find(
              (s) => s.setOrder === idx + 1,
            );
            return (
              <Card key={idx} className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">ست {idx + 1}</span>
                  {existingSet?.actualReps != null && (
                    <Chip tone="mint">
                      ✅ {existingSet.actualReps} تکرار
                    </Chip>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-medium text-muted block mb-1">
                      تکرار اجرا شده
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={input.actualReps}
                      onChange={(e) => {
                        const next = [...setInputs];
                        next[idx].actualReps = e.target.value;
                        setSetInputs(next);
                      }}
                      className="w-full border border-line rounded-lg px-3 py-2 text-right"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted block mb-1">
                      وزن (kg)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={input.actualWeightKg}
                      onChange={(e) => {
                        const next = [...setInputs];
                        next[idx].actualWeightKg = e.target.value;
                        setSetInputs(next);
                      }}
                      className="w-full border border-line rounded-lg px-3 py-2 text-right"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted block mb-1">
                      استراحت (ثانیه)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={input.restSeconds}
                      onChange={(e) => {
                        const next = [...setInputs];
                        next[idx].restSeconds = e.target.value;
                        setSetInputs(next);
                      }}
                      className="w-full border border-line rounded-lg px-3 py-2 text-right"
                    />
                  </div>
                </div>
                <Button
                  onClick={() => logSet(idx + 1)}
                  disabled={saving || input.actualReps === "" || input.actualWeightKg === ""}
                  className="w-full"
                >
                  {saving ? "ثبت..." : "ثبت ست"}
                </Button>
                {error && <p className="text-sm text-rose">{error}</p>}
              </Card>
            );
          })}

          {/* Rest timer */}
          {restTimerRunning && restSeconds > 0 && (
            <Card soft className="p-4">
              <div className="flex flex-col items-center">
                <span className="text-lg font-bold text-forest">
                  استراحت: {restSeconds} ثانیه
                </span>
                <ProgressRing value={Math.min(1, restSeconds / 60)} />
              </div>
            </Card>
          )}
        </div>
      </div>

      <div className="mt-8 flex justify-between">
        <button
          onClick={prevExercise}
          disabled={currentIndex === 0}
          className="px-4 py-2 border border-line rounded-lg text-forest disabled:opacity-50"
        >
          قبلی
        </button>
        <Button
          onClick={nextExercise}
          type="button"
          className="ml-4"
        >
          {currentIndex === exercises.length - 1 ? "پایان تمرین" : "بعدی"}
        </Button>
      </div>
    </div>
  );
}
