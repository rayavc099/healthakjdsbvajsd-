/**
 * Privacy & settings domain rules (P1-T09).
 *
 * Pure functions — no DB, no DOM. Persian messages for the UI.
 *
 * Design rules that come straight from the spec:
 * - Consent is EXPLICIT and REVOCABLE (spec 15 «مدیریت رضایت»). Optional
 *   consents default to DENIED; the user's data is never used to train AI
 *   without an explicit grant (spec 11).
 * - `health_data` is REQUIRED for the core service, so it cannot be
 *   revoked while the account is active — the user is told to delete the
 *   account instead of silently keeping health data.
 * - Data export is a user right (spec 15 «خروجی داده کاربر»): the export
 *   contains everything we hold about that user, in one JSON document.
 */
import { toFaDigits } from "./fa";

export const WEIGHT_UNITS = ["kg", "lb"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

export const VOLUME_UNITS = ["ml", "l"] as const;
export type VolumeUnit = (typeof VOLUME_UNITS)[number];

export const WEIGHT_UNIT_LABELS_FA: Record<WeightUnit, string> = {
  kg: "کیلوگرم",
  lb: "پوند",
};

export const VOLUME_UNIT_LABELS_FA: Record<VolumeUnit, string> = {
  ml: "میلی‌لیتر",
  l: "لیتر",
};

/** Exact physical constants (never a scientific estimate). */
export const LB_PER_KG = 2.2046226218;
export const ML_PER_L = 1000;

export function isWeightUnit(value: unknown): value is WeightUnit {
  return typeof value === "string" && (WEIGHT_UNITS as readonly string[]).includes(value);
}

export function isVolumeUnit(value: unknown): value is VolumeUnit {
  return typeof value === "string" && (VOLUME_UNITS as readonly string[]).includes(value);
}

export function kgToLb(kg: number): number {
  return kg * LB_PER_KG;
}

export function lbToKg(lb: number): number {
  return lb / LB_PER_KG;
}

export function mlToL(ml: number): number {
  return ml / ML_PER_L;
}

export function lToMl(l: number): number {
  return l * ML_PER_L;
}

/* ------------------------------------------------------------- consents */

export const CONSENT_KEYS = [
  "health_data",
  "ai_personalization",
  "ai_training",
  "analytics",
  "marketing",
] as const;
export type ConsentKey = (typeof CONSENT_KEYS)[number];

export interface ConsentDefinition {
  key: ConsentKey;
  titleFa: string;
  descriptionFa: string;
  /** Required consents cannot be revoked while the account exists. */
  required: boolean;
  /** Optional consents start DENIED (opt-in), required ones start granted. */
  defaultGranted: boolean;
}

export const CONSENT_DEFINITIONS: ConsentDefinition[] = [
  {
    key: "health_data",
    titleFa: "داده‌های سلامت",
    descriptionFa:
      "ذخیره و پردازش داده‌های سلامت شما (قد، وزن، وعده‌ها و آب) برای محاسبه هدف و روند. بدون این رضایت، سرویس اصلی کار نمی‌کند.",
    required: true,
    defaultGranted: true,
  },
  {
    key: "ai_personalization",
    titleFa: "شخصی‌سازی دستیار هوشمند",
    descriptionFa:
      "اجازه می‌دهید دستیار از داده‌های ثبت‌شده خودتان (غذاهای پرتکرار، اهداف) برای پاسخ دقیق‌تر استفاده کند.",
    required: false,
    defaultGranted: false,
  },
  {
    key: "ai_training",
    titleFa: "استفاده برای بهبود هوش مصنوعی",
    descriptionFa:
      "اجازه می‌دهید داده‌های شما برای آموزش و بهبود مدل‌های هوش مصنوعی استفاده شود. پیش‌فرض این رضایت فعال نیست.",
    required: false,
    defaultGranted: false,
  },
  {
    key: "analytics",
    titleFa: "آمار ناشناس محصول",
    descriptionFa:
      "اجازه می‌دهید آمار ناشناس از استفاده اپ برای بهبود محصول جمع‌آوری شود. داده سلامت شما در این آمار نیست.",
    required: false,
    defaultGranted: false,
  },
  {
    key: "marketing",
    titleFa: "پیام‌های تبلیغاتی",
    descriptionFa: "اجازه می‌دهید پیام‌های تبلیغاتی و پیشنهادهای ویژه دریافت کنید.",
    required: false,
    defaultGranted: false,
  },
];

export function isConsentKey(value: unknown): value is ConsentKey {
  return typeof value === "string" && (CONSENT_KEYS as readonly string[]).includes(value);
}

export function consentDefinition(key: ConsentKey): ConsentDefinition {
  const def = CONSENT_DEFINITIONS.find((d) => d.key === key);
  if (!def) throw new Error(`unknown consent key: ${key}`);
  return def;
}

/** The consent state a user starts from (before any explicit choice). */
export function defaultConsentStates(): Record<ConsentKey, boolean> {
  const states = {} as Record<ConsentKey, boolean>;
  for (const def of CONSENT_DEFINITIONS) states[def.key] = def.defaultGranted;
  return states;
}

/* ------------------------------------------------------- settings input */

export interface SettingsInput {
  weightUnit?: WeightUnit;
  volumeUnit?: VolumeUnit;
}

export interface UserSettings {
  weightUnit: WeightUnit;
  volumeUnit: VolumeUnit;
}

export interface SettingsIssue {
  path: string;
  messageFa: string;
}

export function defaultUserSettings(): UserSettings {
  return { weightUnit: "kg", volumeUnit: "ml" };
}

/** Validate a settings patch. Only provided fields are validated. */
export function validateSettings(input: SettingsInput): {
  valid: boolean;
  settings: UserSettings | null;
  issues: SettingsIssue[];
} {
  const issues: SettingsIssue[] = [];
  const settings = defaultUserSettings();

  if (input.weightUnit !== undefined) {
    if (!isWeightUnit(input.weightUnit)) {
      issues.push({ path: "weightUnit", messageFa: "واحد وزن معتبر نیست." });
    } else {
      settings.weightUnit = input.weightUnit;
    }
  }

  if (input.volumeUnit !== undefined) {
    if (!isVolumeUnit(input.volumeUnit)) {
      issues.push({ path: "volumeUnit", messageFa: "واحد حجم معتبر نیست." });
    } else {
      settings.volumeUnit = input.volumeUnit;
    }
  }

  return { valid: issues.length === 0, settings: issues.length === 0 ? settings : null, issues };
}

/* ------------------------------------------------------ consent changes */

export interface ConsentChangeInput {
  key: ConsentKey;
  granted: boolean;
}

export interface ConsentChangeResult {
  ok: boolean;
  /** Persian explanation, ready to show to the user. */
  messageFa: string;
}

export const CONSENT_POLICY_VERSION = "v1";

/**
 * Decide whether a consent change is allowed.
 * Revoking a REQUIRED consent is rejected: keeping health data without
 * consent is not an option, so the only honest path is deleting the account.
 */
export function evaluateConsentChange(change: ConsentChangeInput): ConsentChangeResult {
  const def = consentDefinition(change.key);
  if (change.granted) {
    return {
      ok: true,
      messageFa: `«${def.titleFa}» فعال شد.`,
    };
  }
  if (def.required) {
    return {
      ok: false,
      messageFa:
        "«داده‌های سلامت» برای کارکرد سرویس لازم است و قابل غیرفعال‌کردن نیست. اگر می‌خواهید داده‌هایتان حذف شود، حساب را حذف کنید.",
    };
  }
  return {
    ok: true,
    messageFa: `«${def.titleFa}» غیرفعال شد.`,
  };
}

/* --------------------------------------------------------- AI usage view */

export interface AiUsageSummary {
  /** Requests today (user-local day). */
  requestsToday: number;
  requestsLast30Days: number;
  tokensInLast30Days: number;
  tokensOutLast30Days: number;
  /** Estimated cost in micro-USD (stored as integers, never floats). */
  costMicroUsdLast30Days: number;
  /** The plan's daily AI request cap (null = unlimited / unknown). */
  dailyLimit: number | null;
  /** How many of today's requests are left (null = unlimited). */
  remainingToday: number | null;
  /** Per-feature breakdown for the last 30 days. */
  byFeature: Array<{ feature: string; requests: number }>;
}

export function formatMicroUsd(microUsd: number): string {
  if (!Number.isFinite(microUsd) || microUsd <= 0) return "۰";
  const dollars = microUsd / 1_000_000;
  if (dollars < 0.01) return "کمتر از ۰٫۰۱ دلار";
  return `${toFaDigits(dollars.toFixed(2))} دلار`;
}

/**
 * Compute the AI usage summary from raw usage rows.
 * `limits` comes from the subscription plan (never hard-coded here).
 */
export function summarizeAiUsage(input: {
  usage: Array<{
    feature: string;
    tokensIn: number;
    tokensOut: number;
    costMicroUsd: number;
    createdAt: Date;
  }>;
  now: Date;
  dailyLimit: number | null;
}): AiUsageSummary {
  const { usage, now, dailyLimit } = input;
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  let requestsToday = 0;
  let requestsLast30Days = 0;
  let tokensInLast30Days = 0;
  let tokensOutLast30Days = 0;
  let costMicroUsdLast30Days = 0;
  const featureCounts = new Map<string, number>();

  for (const row of usage) {
    if (row.createdAt >= dayStart) requestsToday += 1;
    if (row.createdAt < thirtyDaysAgo) continue;
    requestsLast30Days += 1;
    tokensInLast30Days += row.tokensIn;
    tokensOutLast30Days += row.tokensOut;
    costMicroUsdLast30Days += row.costMicroUsd;
    featureCounts.set(row.feature, (featureCounts.get(row.feature) ?? 0) + 1);
  }

  return {
    requestsToday,
    requestsLast30Days,
    tokensInLast30Days,
    tokensOutLast30Days,
    costMicroUsdLast30Days,
    dailyLimit,
    remainingToday: dailyLimit == null ? null : Math.max(0, dailyLimit - requestsToday),
    byFeature: Array.from(featureCounts.entries())
      .map(([feature, requests]) => ({ feature, requests }))
      .sort((a, b) => b.requests - a.requests),
  };
}
