"use client";

import { useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import { ACTIVITY_LEVELS_FA, GOALS_FA } from "@/lib/profile";
import { formatMicroUsd, VOLUME_UNIT_LABELS_FA, WEIGHT_UNIT_LABELS_FA } from "@/lib/privacy";
import styles from "./settings.module.css";

interface ConsentView {
  key: string;
  titleFa: string;
  descriptionFa: string;
  required: boolean;
  granted: boolean;
  grantedAt: string | null;
  revokedAt: string | null;
  policyVersion: string;
}

interface UsageView {
  requestsToday: number;
  requestsLast30Days: number;
  tokensInLast30Days: number;
  tokensOutLast30Days: number;
  costMicroUsdLast30Days: number;
  dailyLimit: number | null;
  remainingToday: number | null;
  byFeature: Array<{ feature: string; requests: number }>;
}

export interface SettingsPayload {
  settings: { weightUnit: "kg" | "lb"; volumeUnit: "ml" | "l" };
  consents: ConsentView[];
  usage: UsageView;
  profile: {
    heightCm: number;
    currentWeightKg: number | null;
    waistCm: number | null;
    activityLevel: string;
  } | null;
  goal: {
    goalType: string;
    targetWeightKg: number | null;
    activityLevel: string;
    sessionsPerWeek: number;
  } | null;
}

/**
 * Settings & privacy client (P1-T09).
 *
 * The screen never invents a number: the goal snapshot, the AI usage and the
 * plan cap all come from the server, and every change is validated there.
 */
export function SettingsClient({ initial }: { initial: SettingsPayload }) {
  const [settings, setSettings] = useState(initial.settings);
  const [consents, setConsents] = useState(initial.consents);
  const [usage] = useState(initial.usage);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function callApi(
    key: string,
    url: string,
    method: string,
    body?: unknown,
  ): Promise<{ ok: boolean; json: any }> {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.messageFa || "انجام نشد.");
      return { ok: true, json };
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
      return { ok: false, json: null };
    } finally {
      setBusy(null);
    }
  }

  async function changeUnit(field: "weightUnit" | "volumeUnit", value: string) {
    const res = await callApi(field, "/api/v1/settings", "PATCH", { [field]: value });
    if (!res.ok) return;
    setSettings(res.json.settings);
    setMessage({ tone: "ok", text: "واحد نمایش ذخیره شد." });
  }

  async function toggleConsent(consent: ConsentView, granted: boolean) {
    const res = await callApi(consent.key, "/api/v1/settings", "PUT", {
      key: consent.key,
      granted,
    });
    if (!res.ok) return;
    setConsents(res.json.consents);
    const updated = (res.json.consents as ConsentView[]).find((c) => c.key === consent.key);
    setMessage({
      tone: "ok",
      text: updated?.granted
        ? `«${updated.titleFa}» فعال شد.`
        : `«${updated?.titleFa ?? consent.titleFa}» غیرفعال شد.`,
    });
  }

  async function downloadExport() {
    setBusy("export");
    setMessage(null);
    try {
      const res = await fetch("/api/v1/privacy/export");
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json?.messageFa || "خروجی گرفتن نشد.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "health-data-export.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage({ tone: "ok", text: "فایل داده‌های شما آماده شد." });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount() {
    const confirmed = window.confirm(
      "با حذف حساب، همه داده‌های سلامت شما (وزن، وعده‌ها، آب و اندازه‌ها) پاک می‌شود و دیگر قابل بازگشت نیست. ادامه می‌دهید؟",
    );
    if (!confirmed) return;
    const res = await callApi("delete", "/api/v1/privacy/delete", "DELETE", { confirm: true });
    if (!res.ok) return;
    setMessage({
      tone: "ok",
      text: `حساب و داده‌های سلامت شما حذف شد (${toFaDigits(
        res.json.purged?.weightLogs ?? 0,
      )} وزن‌کشی، ${toFaDigits(res.json.purged?.mealLogs ?? 0)} وعده).`,
    });
    // The session is no longer valid; send the user back to the start.
    setTimeout(() => {
      window.location.href = "/login";
    }, 1200);
  }

  return (
    <div className={styles.wrap}>
      {message ? (
        <p className={message.tone === "ok" ? styles.okMessage : styles.errorMessage}>{message.text}</p>
      ) : null}

      {/* ------------------------------------------------ units */}
      <Card className={styles.card}>
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>واحد نمایش</h2>
          <Chip tone="mint">پیش‌فرض: متریک</Chip>
        </div>
        <p className={styles.cardHint}>
          این فقط واحد نمایش است. تبدیل واحدهای غذا هرگز سراسری نیست و برای هر غذا جداگانه از
          جدول واحدهای همان غذا خوانده می‌شود.
        </p>

        <div className={styles.unitRow}>
          <span className={styles.unitLabel}>وزن</span>
          <div className={styles.segment}>
            {(["kg", "lb"] as const).map((u) => (
              <button
                key={u}
                type="button"
                className={settings.weightUnit === u ? styles.segmentActive : styles.segmentItem}
                onClick={() => changeUnit("weightUnit", u)}
                disabled={busy !== null}
              >
                {WEIGHT_UNIT_LABELS_FA[u]}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.unitRow}>
          <span className={styles.unitLabel}>حجم</span>
          <div className={styles.segment}>
            {(["ml", "l"] as const).map((u) => (
              <button
                key={u}
                type="button"
                className={settings.volumeUnit === u ? styles.segmentActive : styles.segmentItem}
                onClick={() => changeUnit("volumeUnit", u)}
                disabled={busy !== null}
              >
                {VOLUME_UNIT_LABELS_FA[u]}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* ------------------------------------------------ consents */}
      <Card className={styles.card}>
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>رضایت‌ها</h2>
          <Chip tone="warm">قابل لغو</Chip>
        </div>
        <p className={styles.cardHint}>
          هر رضایت صریح است و هر وقت بخواهید می‌توانید آن را لغو کنید. رضایت «داده‌های سلامت» برای
          کارکرد سرویس لازم است؛ اگر می‌خواهید داده‌هایتان پاک شود، حساب را حذف کنید.
        </p>

        <ul className={styles.consentList}>
          {consents.map((consent) => (
            <li key={consent.key} className={styles.consentItem}>
              <div className={styles.consentBody}>
                <div className={styles.consentTitleRow}>
                  <span className={styles.consentTitle}>{consent.titleFa}</span>
                  {consent.required ? <Chip tone="mint">لازم</Chip> : null}
                </div>
                <p className={styles.consentDesc}>{consent.descriptionFa}</p>
                <p className={styles.consentMeta}>
                  نسخه سیاست: {toFaDigits(consent.policyVersion)}
                  {consent.granted && consent.grantedAt
                    ? ` · فعال از ${new Date(consent.grantedAt).toLocaleDateString("fa-IR")}`
                    : ""}
                  {consent.revokedAt
                    ? ` · لغو شده در ${new Date(consent.revokedAt).toLocaleDateString("fa-IR")}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={consent.granted}
                aria-label={consent.titleFa}
                className={consent.granted ? styles.switchOn : styles.switchOff}
                onClick={() => toggleConsent(consent, !consent.granted)}
                disabled={busy !== null || consent.required}
              >
                <span className={styles.switchKnob} />
              </button>
            </li>
          ))}
        </ul>
      </Card>

      {/* ------------------------------------------------ AI usage */}
      <Card className={styles.card}>
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle}>مصرف هوش مصنوعی</h2>
          <Chip tone="mint">
            {usage.dailyLimit == null
              ? "بدون سقف روزانه"
              : `سقف روزانه: ${formatFaNumber(usage.dailyLimit)}`}
          </Chip>
        </div>
        <div className={styles.usageGrid}>
          <div className={styles.usageItem}>
            <span className={styles.usageNum}>{formatFaNumber(usage.requestsToday)}</span>
            <span className={styles.usageLabel}>درخواست امروز</span>
          </div>
          <div className={styles.usageItem}>
            <span className={styles.usageNum}>
              {usage.remainingToday == null ? "—" : formatFaNumber(usage.remainingToday)}
            </span>
            <span className={styles.usageLabel}>باقی‌مانده امروز</span>
          </div>
          <div className={styles.usageItem}>
            <span className={styles.usageNum}>{formatFaNumber(usage.requestsLast30Days)}</span>
            <span className={styles.usageLabel}>درخواست ۳۰ روز</span>
          </div>
          <div className={styles.usageItem}>
            <span className={styles.usageNum}>
              {formatFaNumber(usage.tokensInLast30Days + usage.tokensOutLast30Days)}
            </span>
            <span className={styles.usageLabel}>توکن ۳۰ روز</span>
          </div>
        </div>
        <p className={styles.cardHint}>
          هزینه تقریبی ۳۰ روز گذشته: {formatMicroUsd(usage.costMicroUsdLast30Days)}
        </p>
      </Card>

      {/* ------------------------------------------------ data rights */}
      <Card className={styles.card}>
        <h2 className={styles.cardTitle}>داده‌های شما</h2>
        <p className={styles.cardHint}>
          خروجی داده حق شماست: یک فایل JSON شامل همه چیزی که درباره شما ذخیره شده (پروفایل، هدف،
          وزن‌کشی‌ها، وعده‌ها، آب، رضایت‌ها و تنظیمات).
        </p>
        <Button variant="secondary" onClick={downloadExport} disabled={busy !== null}>
          {busy === "export" ? "در حال آماده‌سازی…" : "گرفتن خروجی داده"}
        </Button>

        <div className={styles.dangerBox}>
          <h3 className={styles.dangerTitle}>حذف حساب</h3>
          <p className={styles.dangerText}>
            با حذف حساب، همه داده‌های سلامت شما برای همیشه پاک می‌شود و حساب غیرفعال می‌شود. این کار
            برگشت‌پذیر نیست.
          </p>
          <Button variant="danger" onClick={deleteAccount} disabled={busy !== null}>
            {busy === "delete" ? "در حال حذف…" : "حذف حساب و داده‌ها"}
          </Button>
        </div>
      </Card>

      {/* ------------------------------------------------ profile & goal */}
      {initial.profile && initial.goal ? (
        <ProfileGoalSection
          profile={initial.profile}
          goal={initial.goal}
          onMessage={(tone, text) => setMessage({ tone, text })}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------- profile & goal */

function ProfileGoalSection({
  profile,
  goal,
  onMessage,
}: {
  profile: NonNullable<SettingsPayload["profile"]>;
  goal: NonNullable<SettingsPayload["goal"]>;
  onMessage: (tone: "ok" | "error", text: string) => void;
}) {
  const [heightCm, setHeightCm] = useState(String(profile.heightCm));
  const [weightKg, setWeightKg] = useState(
    profile.currentWeightKg == null ? "" : String(profile.currentWeightKg),
  );
  const [waistCm, setWaistCm] = useState(profile.waistCm == null ? "" : String(profile.waistCm));
  const [goalType, setGoalType] = useState(goal.goalType);
  const [targetWeightKg, setTargetWeightKg] = useState(
    goal.targetWeightKg == null ? "" : String(goal.targetWeightKg),
  );
  const [activityLevel, setActivityLevel] = useState(goal.activityLevel);
  const [sessionsPerWeek, setSessionsPerWeek] = useState(String(goal.sessionsPerWeek));
  const [busy, setBusy] = useState(false);

  async function saveProfile() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          heightCm: Number(heightCm),
          currentWeightKg: weightKg === "" ? undefined : Number(weightKg),
          waistCm: waistCm === "" ? null : Number(waistCm),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.messageFa || "ذخیره پروفایل نشد.");
      onMessage("ok", "پروفایل به‌روزرسانی شد.");
    } catch (e) {
      onMessage("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveGoal() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: {
            goalType,
            targetWeightKg: targetWeightKg === "" ? null : Number(targetWeightKg),
            activityLevel,
            sessionsPerWeek: Number(sessionsPerWeek),
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.messageFa || "ذخیره هدف نشد.");
      onMessage(
        "ok",
        `هدف ذخیره شد. هدف کالری جدید: ${formatFaNumber(Math.round(json.summary?.goalKcal ?? 0))} کالری.`,
      );
    } catch (e) {
      onMessage("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className={styles.card}>
        <h2 className={styles.cardTitle}>پروفایل سلامت</h2>
        <div className={styles.fieldGrid}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>قد (سانتی‌متر)</span>
            <input
              className={styles.input}
              inputMode="numeric"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>وزن فعلی (کیلوگرم)</span>
            <input
              className={styles.input}
              inputMode="numeric"
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>دور کمر (سانتی‌متر)</span>
            <input
              className={styles.input}
              inputMode="numeric"
              value={waistCm}
              onChange={(e) => setWaistCm(e.target.value)}
            />
          </label>
        </div>
        <Button onClick={saveProfile} disabled={busy}>
          {busy ? "در حال ذخیره…" : "ذخیره پروفایل"}
        </Button>
      </Card>

      <Card className={styles.card}>
        <h2 className={styles.cardTitle}>هدف</h2>
        <p className={styles.cardHint}>
          با هر تغییر هدف، یک ردیف هدف جدید ساخته می‌شود و هدف قبلی بایگانی می‌ماند تا توصیه‌های
          گذشته قابل بازتولید باشند. اعداد از موتور سلامت می‌آیند.
        </p>

        <div className={styles.fieldGrid}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>نوع هدف</span>
            <select
              className={styles.input}
              value={goalType}
              onChange={(e) => setGoalType(e.target.value)}
            >
              {GOALS_FA.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>وزن هدف (کیلوگرم)</span>
            <input
              className={styles.input}
              inputMode="numeric"
              value={targetWeightKg}
              onChange={(e) => setTargetWeightKg(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>سطح فعالیت</span>
            <select
              className={styles.input}
              value={activityLevel}
              onChange={(e) => setActivityLevel(e.target.value)}
            >
              {ACTIVITY_LEVELS_FA.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>جلسات ورزش در هفته</span>
            <input
              className={styles.input}
              inputMode="numeric"
              value={sessionsPerWeek}
              onChange={(e) => setSessionsPerWeek(e.target.value)}
            />
          </label>
        </div>
        <Button onClick={saveGoal} disabled={busy}>
          {busy ? "در حال ذخیره…" : "ذخیره هدف"}
        </Button>
      </Card>
    </>
  );
}
