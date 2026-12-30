"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Chip, FaNumberInput } from "@/components/ui";
import {
  cameraConstraints,
  cameraProblemFromError,
  cameraProblemMessageFa,
  checkCameraSupport,
  detectBarcode,
  SUPPORTED_BARCODE_FORMATS,
  type BarcodeDetectorLike,
} from "@/lib/barcode-scan";
import { validateBarcode } from "@/lib/barcode";
import { MEAL_TYPE_LABELS_FA, MEAL_TYPES, type MealType } from "@/lib/meal";
import { toFaDigits } from "@/lib/fa";
import styles from "../nutrition.module.css";

/** One line of the nutrition label, as the server sends it. */
interface LabelLine {
  nameFa: string;
  amount: number;
  unit: string;
}

/** The product's label, as the server sends it. */
interface Product {
  barcode: string;
  brandFa: string | null;
  productNameFa: string | null;
  nameFa: string;
  nameEn: string | null;
  packageSizeG: number | null;
  label: {
    per100g: LabelLine[];
    perUnit: LabelLine[];
    unit: string;
    unitLabelFa: string;
    unitGrams: number;
  };
  allergens: string[];
  allergensFa: string[];
  allergenConflicts: string[];
  allergenConflictsFa: string[];
  allergenWarning: string;
  foodId: string;
  unit: string;
  unitLabelFa: string;
  source: {
    key: string;
    nameFa: string;
    license: string | null;
    homepageUrl: string | null;
    attributionRequired: boolean;
  } | null;
}

type Stage = "scan" | "label" | "done";

/**
 * «ثبت با بارکد» — the client (P2-T06).
 *
 * The screen the product promises: scan the barcode with the device
 * camera (or type it), see the product's nutrition label and its
 * allergens, and confirm the meal.
 *
 * The camera is a CONVENIENCE, never a requirement. On a browser without a
 * barcode detector — or on a plain-HTTP address, where the browser refuses
 * camera access outright — the screen says so and the manual path carries
 * on working. The manual path is always visible, from the first second.
 *
 * The client never sends a calorie or a macro. It sends the barcode and
 * the number of packs; the server reads the label out of its own database
 * and computes the numbers through the normal meal pipeline.
 */
export function BarcodeScanner() {
  const [stage, setStage] = useState<Stage>("scan");
  const [manualCode, setManualCode] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [mealType, setMealType] = useState<MealType>("lunch");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The camera state.
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const lastCodeRef = useRef<string | null>(null);

  // The camera is only checked once, on the client.
  const [support, setSupport] = useState<ReturnType<typeof checkCameraSupport> | null>(null);
  useEffect(() => {
    setSupport(checkCameraSupport());
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    detectorRef.current = null;
    setCameraOn(false);
  }, []);

  // The camera is ALWAYS stopped when the screen goes away.
  useEffect(() => stopCamera, [stopCamera]);

  /* ------------------------------------------------------------- lookup */

  const lookup = useCallback(
    async (code: string) => {
      const validation = validateBarcode(code);
      if (!validation.valid) {
        setError(validation.messageFa ?? "بارکد معتبر نیست.");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/v1/meals/barcode-lookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ barcode: validation.digits }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.messageFa || "محصول پیدا نشد.");
        setProduct(data.product as Product);
        setStage("label");
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  /* ------------------------------------------------------------- camera */

  const startCamera = useCallback(async () => {
    setCameraNote(null);
    setError(null);
    const current = checkCameraSupport();
    setSupport(current);
    if (!current.canScan) {
      setCameraNote(current.messageFa);
      return;
    }
    try {
      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (options: { formats: readonly string[] }) => BarcodeDetectorLike;
        }
      ).BarcodeDetector;
      if (!DetectorCtor) {
        setCameraNote(cameraProblemMessageFa("unsupported"));
        return;
      }
      const detector = new DetectorCtor({ formats: SUPPORTED_BARCODE_FORMATS });
      const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints());
      streamRef.current = stream;
      detectorRef.current = detector;

      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setCameraOn(true);

      // The scan loop: read a frame, look for a code, look it up once.
      const tick = async () => {
        const live = videoRef.current;
        const activeDetector = detectorRef.current;
        if (live && activeDetector && live.readyState >= 2) {
          const found = await detectBarcode(activeDetector, live);
          if (found && found.rawValue !== lastCodeRef.current) {
            lastCodeRef.current = found.rawValue;
            stopCamera();
            await lookup(found.rawValue);
            return;
          }
        }
        rafRef.current = requestAnimationFrame(() => {
          void tick();
        });
      };
      rafRef.current = requestAnimationFrame(() => {
        void tick();
      });
    } catch (e) {
      const problem = cameraProblemFromError(e);
      setCameraNote(cameraProblemMessageFa(problem));
      stopCamera();
    }
  }, [lookup, stopCamera]);

  /* -------------------------------------------------------------- commit */

  async function confirm() {
    if (!product) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/meals/barcode-lookup/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcode: product.barcode,
          quantity,
          mealType,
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
        <p className={styles.addDone}>وعده با بارکد ثبت شد ✓</p>
        <p className={styles.pickerHint}>
          ارزش غذایی از روی همان اعداد برچسب محصول و از دیتابیس مرجع حساب شد. برای دیدن
          جزئیات، به صفحهٔ تغذیه بروید.
        </p>
        <div className={styles.pickerActions}>
          <Button onClick={() => window.location.assign("/nutrition")}>برگشت به تغذیه</Button>
          <Button
            variant="ghost"
            onClick={() => {
              setStage("scan");
              setProduct(null);
              setError(null);
              lastCodeRef.current = null;
            }}
          >
            ثبت محصول دیگر
          </Button>
        </div>
      </Card>
    );
  }

  if (stage === "label" && product) {
    return (
      <div className={styles.stack}>
        <Card className={styles.addCard}>
          <h2 className={styles.pickerTitle}>
            {product.brandFa ?? ""} {product.productNameFa ?? product.nameFa}
          </h2>
          <div className={styles.resultMeta}>
            <Chip tone="neutral">بارکد: {toFaDigits(product.barcode)}</Chip>
            {product.packageSizeG ? (
              <Chip tone="water">وزن بسته: {toFaDigits(product.packageSizeG)} گرم</Chip>
            ) : null}
          </div>
          {product.nameEn ? (
            <p className={styles.pickerHint}>{product.nameEn}</p>
          ) : null}
        </Card>

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>برچسب تغذیه</h3>
          <p className={styles.pickerHint}>
            مقادیر در ۱۰۰ گرم و در یک {product.label.unitLabelFa} (
            {toFaDigits(product.label.unitGrams)} گرم)
          </p>
          <div className={styles.nutrientList}>
            {product.label.per100g.map((line, index) => {
              const perUnit = product.label.perUnit[index];
              return (
                <div key={line.nameFa} className={styles.nutrientRow}>
                  <span className={styles.nutrientName}>{line.nameFa}</span>
                  <span className={styles.nutrientValue}>
                    {toFaDigits(line.amount)} {line.unit}
                    <span className={styles.muted}>
                      {" "}
                      · یک {product.label.unitLabelFa}:{" "}
                      {toFaDigits(perUnit?.amount ?? 0)} {perUnit?.unit ?? line.unit}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>مواد حساسیت‌زا</h3>
          {product.allergens.length > 0 ? (
            <div className={styles.chipRow}>
              {product.allergensFa.map((label) => (
                <Chip
                  key={label}
                  tone={product.allergenConflictsFa.includes(label) ? "coral" : "neutral"}
                >
                  {label}
                </Chip>
              ))}
            </div>
          ) : (
            <p className={styles.pickerHint}>
              روی برچسب این محصول مادهٔ حساسیت‌زا اعلام نشده است — این به معنی بی‌خطر بودن آن
              نیست.
            </p>
          )}
          <p className={styles.pickerHint}>⚠️ {product.allergenWarning}</p>
        </Card>

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>چند بسته خوردید؟</h3>
          <div className={styles.mealTypeRow}>
            {[0.5, 1, 2, 3].map((choice) => (
              <button
                key={choice}
                type="button"
                className={`${styles.filterChip} ${quantity === choice ? styles.filterChipActive : ""}`}
                onClick={() => setQuantity(choice)}
              >
                {toFaDigits(choice)}
              </button>
            ))}
          </div>
          <div className={styles.pickerRow}>
            <div className={styles.pickerField}>
              <FaNumberInput
                label="تعداد بسته"
                value={quantity}
                onValueChange={(v) => setQuantity(v ?? 1)}
              />
            </div>
          </div>
        </Card>

        <Card className={styles.addCard}>
          <h3 className={styles.pickerTitle}>نوع وعده</h3>
          <div className={styles.mealTypeRow}>
            {MEAL_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className={`${styles.filterChip} ${mealType === type ? styles.filterChipActive : ""}`}
                onClick={() => setMealType(type)}
              >
                {MEAL_TYPE_LABELS_FA[type]}
              </button>
            ))}
          </div>
        </Card>

        {error ? <p className={styles.errorBox}>{error}</p> : null}

        <div className={styles.pickerActions}>
          <Button variant="warm" onClick={confirm} disabled={busy}>
            {busy ? "در حال ثبت…" : "تأیید و ثبت وعده"}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              stopCamera();
              setStage("scan");
              setProduct(null);
              setError(null);
              lastCodeRef.current = null;
            }}
          >
            اسکن دوباره
          </Button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------- scan view */

  const manualValidation = useMemo(
    () => (manualCode.trim() ? validateBarcode(manualCode) : null),
    [manualCode],
  );

  return (
    <div className={styles.stack}>
      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۱. اسکن با دوربین</h2>
        <p className={styles.pickerHint}>
          دوربین پشت دستگاه را روی بارکد بگیرید. اگر مرورگر شما خوانندهٔ بارکد ندارد یا
          دوربین در دسترس نیست، کد را در قدم ۲ وارد کنید — نتیجه دقیقاً یکی است.
        </p>

        <video
          ref={videoRef}
          className={styles.resultCard}
          playsInline
          muted
          aria-label="پیش‌نمایش دوربین برای اسکن بارکد"
        />

        {cameraNote ? <p className={styles.pickerHint}>⚠️ {cameraNote}</p> : null}
        {support && !support.canScan && !cameraNote ? (
          <p className={styles.pickerHint}>⚠️ {support.messageFa}</p>
        ) : null}

        <div className={styles.pickerActions}>
          {cameraOn ? (
            <Button variant="ghost" onClick={stopCamera}>
              توقف دوربین
            </Button>
          ) : (
            <Button onClick={() => void startCamera()} disabled={busy}>
              روشن کردن دوربین
            </Button>
          )}
        </div>
      </Card>

      <Card className={styles.addCard}>
        <h2 className={styles.pickerTitle}>۲. یا کد را دستی وارد کنید</h2>
        <p className={styles.pickerHint}>
          عدد زیر بارکد روی بسته را وارد کنید. فاصله و خط تیره مهم نیستند؛ فقط رقم‌ها را
          بنویسید.
        </p>
        <input
          className={styles.searchInput}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          value={manualCode}
          onChange={(e) => setManualCode(e.target.value)}
          placeholder="۶۲۷۴۰۰۰۰۱۴۶۹۳"
          aria-label="بارکد محصول"
        />
        {manualValidation && !manualValidation.valid ? (
          <p className={styles.pickerHint}>⚠️ {manualValidation.messageFa}</p>
        ) : null}
        {manualValidation && manualValidation.valid ? (
          <p className={styles.pickerHint}>بارکد معتبر است.</p>
        ) : null}
      </Card>

      {error ? <p className={styles.errorBox}>{error}</p> : null}

      <div className={styles.pickerActions}>
        <Button
          onClick={() => void lookup(manualCode)}
          disabled={busy || !manualValidation?.valid}
        >
          {busy ? "در حال جست‌وجو…" : "جست‌وجوی محصول"}
        </Button>
      </div>
    </div>
  );
}
