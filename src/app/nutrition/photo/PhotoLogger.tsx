"use client";

import { useMemo, useRef, useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import {
  analysisSourceLabelFa,
  confidenceLabelFa,
  formatPhotoRange,
  MAX_PHOTO_BYTES,
  PORTION_CHOICES,
  type PhotoAnalysisProposal,
  type PhotoComponent,
  type PhotoQuestion,
} from "@/lib/photo-analysis";
import { MEAL_TYPE_LABELS_FA, MEAL_TYPES, type MealType } from "@/lib/meal";
import { toFaDigits } from "@/lib/fa";
import styles from "../nutrition.module.css";

interface DishOption {
  id: string;
  titleFa: string;
  ingredientCount: number;
  kcalPerServing: number | null;
}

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

/**
 * One line as the user edited it.
 *
 * The amount is in GRAMS — the same unit as the proposal's range. The
 * server turns it into the food's own unit; the client never sends a
 * quantity in a unit it invented.
 */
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

type Stage = "pick" | "review" | "done";

/**
 * «ثبت با تصویر» — the client (P2-T05).
 *
 * The client NEVER sends a calorie or a macro. It sends the components the
 * user settled on; the server computes the numbers from the reference
 * database and returns them for the preview. Only when the user confirms
 * is the meal written.
 */
export function PhotoLogger({
  dishes,
  dailyLimit,
}: {
  dishes: DishOption[];
  dailyLimit: number | null;
}) {
  const [stage, setStage] = useState<Stage>("pick");
  const [dishId, setDishId] = useState<string>(dishes[0]?.id ?? "");
  const [dishQuery, setDishQuery] = useState("");
  const [portions, setPortions] = useState<number>(1);
  const [mealType, setMealType] = useState<MealType>("lunch");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [proposal, setProposal] = useState<PhotoAnalysisProposal | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Preview | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const filteredDishes = useMemo(() => {
    const needle = dishQuery.trim();
    if (!needle) return dishes.slice(0, 24);
    return dishes.filter((d) => d.titleFa.includes(needle)).slice(0, 24);
  }, [dishes, dishQuery]);

  /* ------------------------------------------------------------ step 1 */

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    setFile(picked);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(picked ? URL.createObjectURL(picked) : null);
    setError(null);
  }

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      if (file) form.append("image", file);
      if (dishId) form.append("recipeId", dishId);
      form.append("portions", String(portions));

      const res = await fetch("/api/v1/meals/analyze-image", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.messageFa || "تحلیل عکس انجام نشد.");

      const nextProposal = data.proposal as PhotoAnalysisProposal;
      setProposal(nextProposal);
      setPhotoId(data.photoId ?? null);
      setLines(
        nextProposal.components.map((component) => ({
          foodItemId: component.foodItemId,
          nameFa: component.nameFa,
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

  /* ------------------------------------------------------------ step 2 */

  function updateLine(index: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    setPreview(null);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
    setPreview(null);
  }

  /**
   * The user's answer to a question about something a photo cannot show.
   * An answer of zero means "there was none" — nothing is added.
   */
  function setAnswer(question: PhotoQuestion, grams: number | null) {
    const key = question.foodItemId ?? `sauce_${question.kind}`;
    const value = grams ?? 0;
    setAnswers((prev) => ({ ...prev, [key]: value }));
    setLines((prev) => {
      const without = prev.filter((line) => line.foodItemId !== question.foodItemId);
      if (!question.foodItemId || value <= 0) return without;
      return [
        ...without,
        {
          foodItemId: question.foodItemId,
          nameFa: question.nameFa,
          unit: "g",
          amountGrams: value,
          minGrams: 0,
          maxGrams: question.amountGramsMax,
          confidence: 1,
          kind: "hidden",
        },
      ];
    });
    setPreview(null);
  }

  async function computePreview() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals/analyze-image/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealType,
          portions,
          items: lines.map((line) => ({
            foodItemId: line.foodItemId,
            amountGrams: line.amountGrams,
          })),
          answers,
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
      const res = await fetch("/api/v1/meals/analyze-image/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photoId,
          mealType,
          portions,
          items: lines.map((line) => ({
            foodItemId: line.foodItemId,
            amountGrams: line.amountGrams,
          })),
          answers,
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
        <p className={styles.addDone}>وعده با عکس ثبت شد ✓</p>
        <p className={styles.pickerHint}>
          اعداد از دیتابیس مرجع حساب شدند. برای دیدن جزئیات، به صفحهٔ تغذیه بروید.
        </p>
        <div className={styles.pickerActions}>
          <Button onClick={() => window.location.assign("/nutrition")}>برگشت به تغذیه</Button>
        </div>
      </Card>
    );
  }

  if (stage === "review" && proposal) {
    return (
      <div className={styles.stack}>
        <Card className={styles.addCard}>
          <h2 className={styles.pickerTitle}>
            اجزای پیشنهادی {proposal.dishNameFa ? `برای «${proposal.dishNameFa}»` : ""}
          </h2>

          <div className={styles.resultMeta}>
            <Chip tone="water">{analysisSourceLabelFa(proposal.source)}</Chip>
            <Chip tone="neutral">{confidenceLabelFa(proposal.confidence)}</Chip>
            <Chip tone="neutral">
              {toFaDigits(proposal.portions)} پرس
            </Chip>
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

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>اصلاح مقدارها</h3>
          {lines.length === 0 ? (
            <p className={styles.pickerHint}>همهٔ اجزا حذف شده‌اند — حداقل یک قلم لازم است.</p>
          ) : null}
          {lines.map((line, index) => (
            <div key={`${line.foodItemId}-${index}`} className={styles.pickerRow}>
              <div className={styles.previewItem}>
                <span className={styles.previewValue}>{line.nameFa}</span>
                <span className={styles.previewLabel}>
                  بازهٔ پیشنهادی: {formatPhotoRange(line.minGrams, line.maxGrams)} ·{" "}
                  {confidenceLabelFa(line.confidence)}
                  {line.kind === "hidden" ? " · مقدار را خودتان گفتید" : ""}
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
              چیزهایی که از عکس معلوم نیست
            </h3>
            <p className={styles.pickerHint}>
              از عکس نمی‌شود فهمید چقدر روغن یا سس داشته — این‌ها را خودتان بگویید.
            </p>
            {proposal.questions.map((question) => {
              const key = question.foodItemId ?? `sauce_${question.kind}`;
              return (
                <div key={key} className={styles.pickerRow}>
                  <div className={styles.previewItem}>
                    <span className={styles.previewValue}>{question.questionFa}</span>
                    <span className={styles.previewLabel}>
                      بازه: {formatPhotoRange(question.amountGramsMin, question.amountGramsMax)}
                    </span>
                  </div>
                  <div className={styles.pickerField}>
                    <FaNumberInput
                      label="مقدار (گرم)"
                      value={answers[key] ?? 0}
                      onValueChange={(v) => setAnswer(question, v)}
                    />
                  </div>
                </div>
              );
            })}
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
                    {toFaDigits(Math.round(item.amountGrams))} گرم ·{" "}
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
            {busy ? "در حال محاسبه…" : "محاسبهٔ نهایی"}
          </Button>
          <Button
            variant="warm"
            onClick={confirm}
            disabled={busy || lines.length === 0 || !preview}
          >
            {busy ? "در حال ثبت…" : "تأیید و ثبت وعده"}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setStage("pick");
              setProposal(null);
              setPreview(null);
              setError(null);
            }}
          >
            عکس دیگر
          </Button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------- step 1 view */

  const limitReached = dailyLimit !== null && dailyLimit === 0;

  return (
    <div className={styles.stack}>
      {limitReached ? (
        <Card className={styles.addCard}>
          <p className={styles.pickerHint}>
            تحلیل عکس در پلن شما فعال نیست. می‌توانید غذا را دستی از صفحهٔ تغذیه ثبت کنید.
          </p>
        </Card>
      ) : null}

      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۱. عکس غذا</h2>
        <p className={styles.pickerHint}>
          عکس فقط برای شماست و با حذف حساب پاک می‌شود. حداکثر{" "}
          {toFaDigits(Math.round(MAX_PHOTO_BYTES / 1024 / 1024))} مگابایت.
        </p>
        <input
          ref={fileInput}
          className={styles.searchInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={onPickFile}
          aria-label="انتخاب عکس غذا"
        />
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt="عکس غذای انتخاب‌شده" className={styles.resultCard} />
        ) : null}
      </Card>

      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۲. غذای داخل عکس را انتخاب کنید</h2>
        <p className={styles.pickerHint}>
          تحلیل تصویر هنوز با <strong>شبیه‌ساز قواعد قطعی</strong> انجام می‌شود — مدل واقعی
          در نسخهٔ بعدی وصل می‌شود. تا آن وقت، شما غذای داخل عکس را انتخاب می‌کنید و اجزای
          واقعی همان غذا با بازهٔ عدم‌قطعیت پیشنهاد می‌شود.
        </p>
        <input
          className={styles.searchInput}
          type="search"
          value={dishQuery}
          onChange={(e) => setDishQuery(e.target.value)}
          placeholder="جست‌وجوی غذا…"
          aria-label="جست‌وجوی غذای عکس"
        />
        <div className={styles.chipRow}>
          {filteredDishes.map((dish) => (
            <button
              key={dish.id}
              type="button"
              className={`${styles.filterChip} ${dishId === dish.id ? styles.filterChipActive : ""}`}
              onClick={() => setDishId(dish.id)}
            >
              {dish.titleFa}
            </button>
          ))}
        </div>
      </Card>

      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۳. تعداد پرس</h2>
        <div className={styles.mealTypeRow}>
          {PORTION_CHOICES.map((choice) => (
            <button
              key={choice}
              type="button"
              className={`${styles.filterChip} ${portions === choice ? styles.filterChipActive : ""}`}
              onClick={() => setPortions(choice)}
            >
              {toFaDigits(choice)}
            </button>
          ))}
        </div>
      </Card>

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button onClick={analyze} disabled={busy || !dishId}>
          {busy ? "در حال تحلیل…" : "تحلیل عکس"}
        </Button>
      </div>
    </div>
  );
}
