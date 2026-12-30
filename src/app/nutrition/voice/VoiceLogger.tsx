"use client";

import { useMemo, useRef, useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import {
  MAX_RECORDING_BYTES,
  HIDDEN_MAX_GRAMS,
  toFaDigits,
  formatRange,
} from "@/lib/voice-logging";
import { MEAL_TYPE_LABELS_FA, MEAL_TYPES, type MealType } from "@/lib/meal";
import styles from "../nutrition.module.css";

interface PreviewItem {
  foodItemId: string | null;
  nameFa: string;
  amountGrams: number;
  unit: string;
  quantity: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

interface Preview {
  items: PreviewItem[];
  totals: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
}

/** One line as the user edited it. */
interface Line {
  foodItemId: string;
  nameFa: string;
  /** The food's own unit — shown to the user, never sent as a number. */
  unit: string;
  amountGrams: number;
  /** The range the proposal gave — kept so the user can see what changed. */
  minGrams: number;
  maxGrams: number;
  confidence: number;
  kind: "visible" | "hidden";
}

type Stage = "pick" | "recording" | "review" | "done";

/**
 * «ثبت صوتی» — the client (P2-T07).
 *
 * The flow:
 *   1. Record voice (or type the transcript) — the recording stays private.
 *   2. Analyze → a proposal with components, ranges, and questions.
 *   3. Review → correct amounts, answer questions, choose meal type.
 *   4. Preview → real numbers from the reference database.
 *   5. Confirm → the meal is logged with `source: "voice"`.
 *
 * The client NEVER sends a calorie or a macro. It sends the transcript and
 * the components the user settled on; the server computes the numbers from
 * the reference database and returns them for the preview. Only when the
 * user confirms is the meal written.
 *
 * Until P4 there is no speech-to-text service, so the parser is a
 * deterministic simulator: the user types or speaks Persian text and the
 * server reads it.
 */
export function VoiceLogger() {
  const [stage, setStage] = useState<Stage>("pick");
  const [mealType, setMealType] = useState<MealType>("lunch");

  /* recording */
  const [recording, setRecording] = useState(false);
  const [recordedTime, setRecordedTime] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* proposal */
  const [proposal, setProposal] = useState<{
    components: Array<{
      foodId: string;
      name: string;
      unit: string;
      quantity: number;
      amountGrams: number;
      amountGramsMin: number;
      amountGramsMax: number;
      confidence: number;
      kind: "visible" | "hidden";
    }>;
    questions: Array<{
      id: string;
      text: string;
      reason: string;
      term?: string;
      candidates?: string[];
    }>;
    warnings: string[];
    transcript: string;
  } | null>(null);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Preview | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* ------------------------------------------------------------ step 1 */

  /* ------------------------------------------------------------ recording */

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError("مرورگر شما از ضبط صوت پشتیبانی نمی‌کند.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime =
        MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : MediaRecorder.isTypeSupported("audio/ogg")
            ? "audio/ogg"
            : "audio/mp4";
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mime });
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        setRecording(false);
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        setRecordedTime(0);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((t) => t.stop());
        setError("ضبط صوت با خطا مواجه شد.");
        setRecording(false);
      };

      recorder.start(200);
      setRecording(true);
      setRecordedTime(0);
      timerRef.current = setInterval(() => setRecordedTime((t) => t + 1), 1000);
    } catch (e) {
      setError("لطفاً دسترسی به میکروفون بدهید.");
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
    }
  }

  async function uploadAndAnalyze() {
    if (!audioUrl) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(audioUrl);
      const arrayBuffer = await res.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      if (bytes.length > MAX_RECORDING_BYTES) {
        throw new Error("حجم ضبط بیش از حد مجاز است.");
      }

      const form = new FormData();
      form.append("audio", new File([bytes], "recording.webm", { type: "audio/webm" }));
      form.append("transcript", transcript.trim());

      const saveRes = await fetch("/api/v1/meals/analyze-voice/recording", {
        method: "POST",
        body: form,
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) throw new Error(saveData?.messageFa || "ذخیره ضبط انجام نشد.");
      setRecordingId(saveData.recordingId ?? null);

      await analyzeCurrentTranscript();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------ step 2: analyze */

  async function analyzeCurrentTranscript() {
    if (!transcript.trim()) {
      setError("متن گفتار را بنویسید یا ضبط کنید.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals/analyze-voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: transcript.trim(),
          mealType,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "تحلیل گفتار انجام نشد.");

      const nextProposal = data.proposal as {
        components: Array<{
          foodId: string;
          name: string;
          unit: string;
          quantity: number;
          amountGrams: number;
          amountGramsMin: number;
          amountGramsMax: number;
          confidence: number;
          kind: "visible" | "hidden";
        }>;
        questions: Array<{
          id: string;
          text: string;
          reason: string;
          term?: string;
          candidates?: string[];
        }>;
        warnings: string[];
        transcript: string;
      };
      setProposal(nextProposal);
      setLines(
        nextProposal.components.map((component) => ({
          foodItemId: component.foodId,
          nameFa: component.name,
          unit: component.unit,
          amountGrams: component.amountGrams,
          minGrams: component.amountGramsMin,
          maxGrams: component.amountGramsMax,
          confidence: component.confidence,
          kind: component.kind,
        })),
      );
      setAnswers({});
      setPreview(null);
      setStage("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------ step 3: review */

  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    setPreview(null);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
    setPreview(null);
  }

  function setAnswer(questionId: string, grams: number | null) {
    const value = grams ?? 0;
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    setLines((prev) => {
      const existing = prev.find((l) => l.foodItemId === questionId);
      if (value <= 0) {
        return prev.filter((l) => l.foodItemId !== questionId);
      }
      if (existing) {
        return prev.map((l) =>
          l.foodItemId === questionId
            ? { ...l, amountGrams: value, minGrams: 0, maxGrams: value }
            : l,
        );
      }
      const component = proposal?.components.find(
        (c) => c.foodId === questionId || c.name === questionId,
      );
      if (!component) return prev;
      return [
        ...prev.filter((l) => l.foodItemId !== questionId),
        {
          foodItemId: component.foodId,
          nameFa: component.name,
          unit: component.unit,
          amountGrams: value,
          minGrams: 0,
          maxGrams: value,
          confidence: component.confidence,
          kind: component.kind,
        },
      ];
    });
    setPreview(null);
  }

  async function computePreview() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals/analyze-voice/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealType,
          items: lines.map((line) => ({
            foodItemId: line.foodItemId,
            amountGrams: line.amountGrams,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "محاسبه انجام نشد.");
      setPreview(data as Preview);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals/analyze-voice/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordingId,
          mealType,
          items: lines.map((line) => ({
            foodItemId: line.foodItemId,
            amountGrams: line.amountGrams,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "ثبت وعده انجام نشد.");
      setStage("done");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /* ----------------------------------------------------------- the views */

  if (stage === "done") {
    return (
      <Card className={styles.addCard}>
        <p className={styles.addDone}>وعده با صدای ثبت شد ✓</p>
        <p className={styles.pickerHint}>
          اعداد از دیتابیس مرجع حساب شدند. برای دیدن جزئیات، به صفحهٔ تغذیه بروید.
        </p>
        <div className={styles.pickerActions}>
          <Button onClick={() => window.location.assign("/nutrition")}>
            برگشت به تغذیه
          </Button>
        </div>
      </Card>
    );
  }

  if (stage === "review" && proposal) {
    return (
      <div className={styles.stack}>
        <Card className={styles.addCard}>
          <h2 className={styles.pickerTitle}>
            اجزای پیشنهادی{proposal.transcript ? ` از «${proposal.transcript.slice(0, 60)}…»` : ""}
          </h2>

          <div className={styles.resultMeta}>
            <Chip tone="water">شبیه‌ساز قواعد قطعی</Chip>
          </div>

          {proposal.warnings.map((warning) => (
            <p key={warning} className={styles.pickerHint}>
              ⚠️ {warning}
            </p>
          ))}

          <p className={styles.pickerHint}>
            هر مقدار تخمینی است و بازه دارد. عدد نهایی بعد از تأیید شما از دیتابیس مرجع حساب می‌شود.
          </p>
        </Card>

        {audioUrl ? (
          <Card className={styles.addCard}>
            <h3 className={styles.pickerTitle}>۱. بازپخش ضبط</h3>
            <audio controls src={audioUrl} className={styles.recordingPreview} />
            <p className={styles.pickerHint}>
              ضبط شما فقط برای شماست و با حذف حساب پاک می‌شود.
            </p>
          </Card>
        ) : null}

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>۲. اصلاح مقدارها</h3>
          {lines.length === 0 ? (
            <p className={styles.pickerHint}>
              همهٔ اجزا حذف شده‌اند — حداقل یک قلم لازم است.
            </p>
          ) : null}
          {lines.map((line, index) => (
            <div key={`${line.foodItemId}-${index}`} className={styles.pickerRow}>
              <div className={styles.previewItem}>
                <span className={styles.previewValue}>{line.nameFa}</span>
                <span className={styles.previewLabel}>
                  بازهٔ پیشنهادی: {formatRange(line.minGrams, line.maxGrams)} ·
                  {line.kind === "hidden" ? "مقدار را خودتان گفتید" : ""}
                </span>
              </div>
              <div className={styles.pickerField}>
                <FaNumberInput
                  label="مقدار (گرم)"
                  value={line.amountGrams}
                  onValueChange={(v) => updateLine(index, { amountGrams: v ?? 0 })}
                />
              </div>
              <Button variant="ghost" onClick={() => removeLine(index)}>
                حذف
              </Button>
            </div>
          ))}
        </Card>

        {proposal.questions.length > 0 ? (
          <Card className={styles.addCard}>
            <h3 className={styles.pickerTitle}>
              چیزهایی که از گفتار معلوم نیست
            </h3>
            <p className={styles.pickerHint}>
              از گفتار نمی‌شود فهمید چقدر روغن یا سس داشت — این‌ها را خودتان بگویید.
            </p>
            {proposal.questions.map((question) => (
              <div key={question.id} className={styles.pickerRow}>
                <div className={styles.previewItem}>
                  <span className={styles.previewValue}>{question.text}</span>
                  <span className={styles.previewLabel}>
                    بازه: {formatRange(0, HIDDEN_MAX_GRAMS)}
                  </span>
                </div>
                <div className={styles.pickerField}>
                  <FaNumberInput
                    label="مقدار (گرم)"
                    value={answers[question.id] ?? 0}
                    onValueChange={(v) => setAnswer(question.id, v)}
                  />
                </div>
              </div>
            ))}
          </Card>
        ) : null}

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>نوع وعده</h3>
          <div className={styles.mealTypeRow}>
            {MEAL_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className={`${styles.filterChip} ${mealType === type ? styles.filterChipActive : ""}`}
                onClick={() => {
                  setMealType(type);
                  setPreview(null);
                }}
              >
                {MEAL_TYPE_LABELS_FA[type]}
              </button>
            ))}
          </div>
        </Card>

        {preview ? (
          <Card className={styles.addCard}>
            <h3 className={styles.pickerTitle}>محاسبه از دیتابیس مرجع</h3>
            <div className={styles.previewGrid}>
              {preview.items.map((item, index) => (
                <div key={`${item.foodItemId}-${index}`} className={styles.previewItem}>
                  <span className={styles.previewValue}>{item.nameFa}</span>
                  <span className={styles.previewLabel}>
                    {toFaDigits(Math.round(item.amountGrams))} گرم ·
                    {toFaDigits(Math.round(item.kcal))} کالری
                  </span>
                </div>
              ))}
            </div>
            <div className={styles.previewGrid}>
              <div className={styles.previewItem}>
                <span className={styles.previewValue}>
                  {toFaDigits(Math.round(preview.totals.kcal))} کالری
                </span>
                <span className={styles.previewLabel}>
                  پروتئین {toFaDigits(preview.totals.proteinG.toFixed(1))} · کربوهیدرات{" "}
                  {toFaDigits(preview.totals.carbsG.toFixed(1))} · چربی{" "}
                  {toFaDigits(preview.totals.fatG.toFixed(1))} گرم
                </span>
              </div>
            </div>
          </Card>
        ) : null}

        {error ? <p className={styles.errorBox}>{error}</p> : null}

        <div className={styles.pickerActions}>
          <Button onClick={computePreview} disabled={busy || lines.length === 0}>
            {busy ? "در محاسبه…" : "محاسبهٔ نهایی"}
          </Button>
          <Button
            variant="warm"
            onClick={confirm}
            disabled={busy || lines.length === 0 || !preview}
          >
            {busy ? "در ثبت…" : "تأیید و ثبت وعده"}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setStage("pick");
              setProposal(null);
              setPreview(null);
              setError(null);
              if (audioUrl) URL.revokeObjectURL(audioUrl);
              setAudioUrl(null);
              setRecordingId(null);
            }}
          >
            ضبط دیگر
          </Button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------- step 1 view */

  return (
    <div className={styles.stack}>
      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۱. گفتار غذا</h2>
        <p className={styles.pickerHint}>
          بنویسید چه غذا خوردید (یا ضبط کنید و متن را بنویسید). سیستم اجزاء و مقدارها را
          استخراج می‌کند تا شما اصلاح و تأیید کنید.
        </p>
        <textarea
          className={styles.searchInput}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder="مثلاً: یک نان و دو لیوان دوغ"
          aria-label="متن گفتار"
          rows={3}
        />
        <p className={styles.pickerHint}>
          تا نسخهٔ بعدی، analyzes به کمک سیستم قواعد قطعی انجام می‌شود — مدل واقعی
          در نسخه‌های بعدی وصل می‌شود.
        </p>

        <div className={styles.pickerActions}>
          {!recording ? (
            <Button onClick={startRecording} disabled={busy}>
              {busy ? "در آماده‌سازی…" : "شروع ضبط"}
            </Button>
          ) : (
            <Button variant="warm" onClick={stopRecording} disabled={busy}>
              {busy ? "در توقف…" : "توقف ضبط"}
            </Button>
          )}
          {recordedTime > 0 && (
            <span className={styles.pickerHint}>
              {toFaDigits(Math.floor(recordedTime / 60))}:{" "}
              {toFaDigits(String(recordedTime % 60).padStart(2, "0"))}
            </span>
          )}
          {audioUrl ? (
            <Button variant="ghost" onClick={uploadAndAnalyze} disabled={busy}>
              تحلیل ضبط و ثبت
            </Button>
          ) : null}
          <Button
            variant="ghost"
            onClick={analyzeCurrentTranscript}
            disabled={busy || !transcript.trim()}
          >
            تحلیل متن
          </Button>
        </div>
      </Card>

      {error ? <p className={styles.errorBox}>{error}</p> : null}
    </div>
  );
}
