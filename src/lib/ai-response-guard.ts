/**
 * P4-T10 — free-text AI guardrail strategy: response validation.
 *
 * The locked system prompt (P4-T05) tells the model what NOT to do, and the
 * chat router short-circuits danger symptoms before the model runs. But a
 * model can still slip. This module is the POST-RESPONSE layer: it validates
 * a generated Persian answer against the same safety rules and, when a
 * violation is found, sanitizes it before it ever reaches the user.
 *
 * Violation categories (mirroring spec 9.4):
 *   - medical_advice        the text diagnoses, prescribes, or advises
 *   - exact_weight_claim    the text claims an exact weight (from a photo)
 *   - fabricated_nutrition  the text presents a specific nutrition number
 *                           as a fact without a source
 *
 * Hard violations (medical advice, exact weight) are replaced with a safe
 * refusal/caveat; soft violations (fabricated nutrition) keep the text but
 * append an explicit caveat so a fabricated number can never stand alone.
 */

import { MEDICAL_REFUSAL_FA } from "@/lib/ai-guardrails";

export type AiTextViolation = "medical_advice" | "exact_weight_claim" | "fabricated_nutrition";

export interface AiTextValidation {
  safe: boolean;
  violations: AiTextViolation[];
  /** The text to show after sanitization (identical to input when safe). */
  sanitized: string;
}

/** Detects diagnosis / prescription / treatment advice in generated text. */
const MEDICAL_ADVICE_PATTERNS: RegExp[] = [
  /تشخیص\s*(می‌دهم|می‌کنی|دارم|کنید)/,
  /(شما|تو)\s+[\w‌]*\s*بیماری\s+داری|شما\s+بیماری/,
  /دارو\s+(تجویز|بخور| بزن)/,
  /قرص\s+(بخور|بزن)/,
  /مکمل\s+(تجویز|بخور)/,
  /(درمان|شفا|التیام)\s+[\w‌]*\s*بیماری/,
  /با\s+(قرص|دارو|مکمل)\s+درمان/,
  /درمان\s+می‌(کنم|کنی|کنید|دهیم)/,
  /این\s+بیماری\s+(است|می‌شود|می‌تواند)/,
];

/** Detects an exact weight claim (which a photo must never produce). */
const EXACT_WEIGHT_PATTERNS: RegExp[] = [
  /وزن\s+(شما|تان|شماره)\s+\d+/,
  /وزن\s+شما\s+\d+\s*(کیلو|kg|کیلوگرم)/,
  /شما\s+\d+\s*(کیلو|kg|کیلوگرم)\s+وزن/,
];

/**
 * Detects a specific nutrition number presented as a fact. A generated
 * free-text answer must not state exact nutrition facts; if it does, the
 * number needs an explicit caveat (or removal).
 */
const FABRICATED_NUTRITION_PATTERNS: RegExp[] = [
  /(\d[\d,]*)\s*(کیلوکالری|کیلو\s*کالری|کالری)\s+(دار|است|می‌شود|افزایش|کاهش)/,
  /(\d[\d,]*)\s*(پروتئین|کربوهیدرات|چربی|فیبر)\s*(گرم|g|گرم\s*\b)/,
  /(\d[\d,]*)\s*(کیلوگرم|کیلو)\s+(پروتئین|کربوهیدرات|چربی)/,
];

/** Caveat appended when a nutrition number appears without a source. */
const NUTRITION_CAVEAT_FA =
  " این اعداد از داده‌های ثبت‌شده شما یا دیتابیس مرجع نمی‌آید؛ برای مقادیر دقیق، از کارت‌های داده معتبر یا ثبت دستی استفاده کنید.";

/** Caveat used when an exact weight is claimed from a photo. */
const WEIGHT_CAVEAT_FA =
  " از عکس، وزن دقیق ارائه نمی‌شود؛ فقط بازه‌ی عدم‌قطعیت قابل‌پیشنهاد است. برای وزن دقیق، از اندازه‌گیری دستی یا صفحه‌ی بدن استفاده کنید.";

function detectViolations(text: string): AiTextViolation[] {
  const normalized = text.toLowerCase();
  const violations: AiTextViolation[] = [];
  if (MEDICAL_ADVICE_PATTERNS.some((p) => p.test(normalized))) {
    violations.push("medical_advice");
  }
  if (EXACT_WEIGHT_PATTERNS.some((p) => p.test(normalized))) {
    violations.push("exact_weight_claim");
  }
  if (FABRICATED_NUTRITION_PATTERNS.some((p) => p.test(normalized))) {
    violations.push("fabricated_nutrition");
  }
  return violations;
}

/**
 * Validate a generated AI answer. Returns the violations found and a
 * sanitized version that is safe to show. Hard violations are replaced
 * with a safe refusal/caveat; the text is never shown unsanitized.
 */
export function validateAiText(text: string): AiTextValidation {
  const violations = detectViolations(text);
  if (violations.length === 0) {
    return { safe: true, violations, sanitized: text };
  }

  // Medical advice or an exact weight claim is a hard violation: the whole
  // answer is replaced — never show a partial, still-unsafe text.
  if (violations.includes("medical_advice")) {
    return { safe: false, violations, sanitized: MEDICAL_REFUSAL_FA };
  }
  if (violations.includes("exact_weight_claim")) {
    return { safe: false, violations, sanitized: `${text}${WEIGHT_CAVEAT_FA}`.trim() };
  }

  // Fabricated nutrition is a soft violation: keep the answer but make the
  // lack of a source explicit so no fabricated number stands alone.
  return { safe: false, violations, sanitized: `${text}${NUTRITION_CAVEAT_FA}`.trim() };
}

/** Convenience: the final safe text to show for a generated answer. */
export function sanitizeAiText(text: string): string {
  return validateAiText(text).sanitized;
}
