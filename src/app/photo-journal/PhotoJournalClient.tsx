"use client";

/**
 * P5-T03 — private body-progress photo journal.
 *
 * - Registration: photo + optional caption/weight/date, always private.
 * - Private & locked: thumbnails only load through the owner-only image
 *   route; the gallery itself shows metadata until the user opens a photo.
 * - Side-by-side compare: select 2–4 entries, oldest → newest.
 * - Permanent deletion: explicit confirm step.
 * - Separate AI-training consent: an explicit checkbox, default OFF.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { formatFaDateJalali, formatFaNumber, toFaDigits } from "@/lib/fa";
import styles from "./photo-journal.module.css";

interface PhotoEntry {
  id: string;
  imageMime: string;
  imageByteSize: number;
  caption: string | null;
  weightKg: number | null;
  date: string;
  aiTrainingConsent: boolean;
  aiTrainingEligible: boolean;
}

function thumbUrl(id: string) {
  return `/api/v1/photo-journal/${id}/image`;
}

export function PhotoJournalClient() {
  const [entries, setEntries] = useState<PhotoEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // registration form
  const [caption, setCaption] = useState("");
  const [weight, setWeight] = useState("");
  const [date, setDate] = useState("");
  const [consentAi, setConsentAi] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);

  // compare selection
  const [selected, setSelected] = useState<string[]>([]);
  const [compareResult, setCompareResult] = useState<PhotoEntry[] | null>(null);
  const [comparing, setComparing] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/photo-journal");
    if (res.status === 401) {
      window.location.href = "/login?next=/photo-journal";
      return;
    }
    setLoading(false);
    if (!res.ok) {
      setError("ژورنال تصویری leer شد.");
      return;
    }
    const body = await res.json();
    setEntries(body.entries ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("لطفاً یک تصویر انتخاب کنید.");
      return;
    }
    const form = new FormData();
    form.set("image", file);
    if (caption.trim()) form.set("caption", caption.trim());
    if (weight.trim()) form.set("weightKg", weight.trim());
    form.set("date", date || new Date().toISOString().slice(0, 10));
    if (consentAi) form.set("consentToAiTraining", "true");

    const res = await fetch("/api/v1/photo-journal", {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.messageFa ?? "ثبت ناموفق بود.");
      return;
    }
    setFile(null);
    setCaption("");
    setWeight("");
    setDate("");
    setConsentAi(false);
    if (fileRef.current) fileRef.current.value = "";
    await load();
  }

  function toggleSelect(id: string) {
    setCompareResult(null);
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 4 ? [...prev, id] : prev,
    );
  }

  async function compare() {
    setError(null);
    setComparing(true);
    const res = await fetch("/api/v1/photo-journal/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: selected }),
    });
    setComparing(false);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.messageFa ?? "مقایسه ناموفق بود.");
      return;
    }
    const body = await res.json();
    setCompareResult(body.entries ?? []);
  }

  async function remove(id: string) {
    if (!window.confirm("این تصویر از همیشه حذف می‌شود و برگرداندن آن ممکن نیست. ادامه؟")) {
      return;
    }
    const res = await fetch(`/api/v1/photo-journal/${id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmPermanent: true }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.messageFa ?? "حذف ناموفق بود.");
      return;
    }
    setSelected((prev) => prev.filter((x) => x !== id));
    setCompareResult(null);
    await load();
  }

  if (loading) {
    return (
      <Card className={styles.card}>
        <p className={styles.hint}>در حال بارگذاری ژورنال…</p>
      </Card>
    );
  }

  return (
    <div className={styles.wrap}>
      <Card className={styles.card}>
        <h2 className={styles.label}>ثبت تصویر پیشرفت</h2>
        <form onSubmit={register} className={styles.card}>
          <button
            type="button"
            className={styles.thumbBtn}
            onClick={() => fileRef.current?.click()}
          >
            {file ? file.name : "انتخاب تصویر از دستگاه"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            style={{ display: "none" }}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <div style={{ display: "flex", gap: "0.75rem" }}>
            <div className={styles.field} style={{ flex: "1 1 auto" }}>
              <label className={styles.label}>تاریخ</label>
              <input
                className={styles.textInput}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className={styles.field} style={{ flex: "1 1 auto" }}>
              <label className={styles.label}>وزن (کیلوگرم)</label>
              <input
                className={styles.textInput}
                type="number"
                step="0.1"
                min="0"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                placeholder="اختیاری"
              />
            </div>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>توضیح</label>
            <input
              className={styles.textInput}
              value={caption}
              maxLength={120}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="اختیاری"
            />
          </div>
          <label className={styles.consentRow}>
            <input
              type="checkbox"
              checked={consentAi}
              onChange={(e) => setConsentAi(e.target.checked)}
            />
            <span>
              صریح و جداگانه: اجازه استفاده از این تصویر برای آموزش هوش مصنوعی.
              <strong>پیش‌فرض: استفاده نکنید.</strong> بدون این گزینه، تصویر هرگز برای آموزش AI در نظر گرفته نمی‌شود.
            </span>
          </label>
          <Button type="submit" variant="primary">
            ثبت تصویر خصوصی
          </Button>
          {error && <p className={styles.errorText}>{error}</p>}
        </form>
      </Card>

      <Card className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 className={styles.label}>گالری خصوصی</h2>
          <Chip tone="neutral">{toFaDigits(formatFaNumber(entries.length))} عکس</Chip>
        </div>
        <p className={styles.hint}>
          تصاویر خصوصی و قفل‌شده‌اند؛ تنها شما (پس از ورود) می‌توانید آن‌ها را ببینید.
        </p>

        {selected.length > 0 && (
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
            <Button variant="secondary" size="md" onClick={() => void compare()} disabled={comparing}>
              {comparing ? "در حال مقایسه…" : `مقایسه کنار هم (${selected.length})`}
            </Button>
            <Button variant="ghost" size="md" onClick={() => { setSelected([]); setCompareResult(null); }}>
              انصراف
            </Button>
          </div>
        )}

        {compareResult && (
          <div className={styles.compareRow}>
            {compareResult.map((entry) => (
              <div key={entry.id} className={styles.compareCell}>
                <img className={styles.compareImg} src={thumbUrl(entry.id)} alt={entry.caption ?? "عکس پیشرفت"} />
                <div className={styles.metaLine}>{formatFaDateJalali(new Date(`${entry.date}T00:00:00.000Z`))}</div>
                {entry.weightKg != null && (
                  <div className={styles.metaLine}>وزن: {formatFaNumber(entry.weightKg)} کیلوگرم</div>
                )}
                {entry.caption && <div className={styles.metaLine}>{entry.caption}</div>}
              </div>
            ))}
          </div>
        )}

        <div className={styles.card} style={{ gap: "0.75rem" }}>
          {entries.length === 0 && <p className={styles.hint}>هنوز تصویری ثبت نکرده‌اید.</p>}
          {entries.map((entry) => (
            <div key={entry.id} className={styles.card} style={{ gap: "0.5rem" }}>
              <img className={styles.thumb} src={thumbUrl(entry.id)} alt={entry.caption ?? "عکس پیشرفت"} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                <div>
                  <div className={styles.metaLine}>{formatFaDateJalali(new Date(`${entry.date}T00:00:00.000Z`))}</div>
                  {entry.weightKg != null && (
                    <div className={styles.metaLine}>وزن: {formatFaNumber(entry.weightKg)} کیلوگرم</div>
                  )}
                  {entry.caption && <div className={styles.metaLine}>{entry.caption}</div>}
                </div>
                <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                  {entry.aiTrainingEligible ? (
                    <Chip tone="warm">استفاده برای آموزش AI</Chip>
                  ) : (
                    <Chip tone="neutral">عدم استفاده برای آموزش AI</Chip>
                  )}
                  <Button variant="ghost" size="md" onClick={() => toggleSelect(entry.id)}>
                    {selected.includes(entry.id) ? "علامت‌گذاری" : "انتخاب برای مقایسه"}
                  </Button>
                  <Button variant="danger" size="md" onClick={() => void remove(entry.id)}>
                    حذف دائمی
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
