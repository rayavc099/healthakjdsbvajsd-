/**
 * P4-T07 — the AI error strategy.
 *
 * When the gateway or a tool fails, the assistant must NOT crash, fabricate,
 * or silently degrade into a misleading answer. Every AI failure code is
 * mapped to one honest, safe Persian reply that:
 *   - states the AI is temporarily unavailable (or which stage failed),
 *   - points the user to the always-available manual path,
 *   - carries no data card and no tool, so nothing looks like a real answer.
 *
 * The same messages back the gateway's provider errors, so the wording is
 * consistent whether the failure is a kill switch, a daily cap, an
 * unreachable provider, a timeout, or a non-2xx provider response.
 */

/** Machine codes the AI layer can fail with. */
export type AiErrorCode =
  | "AI_DISABLED"
  | "AI_LIMIT_EXCEEDED"
  | "AI_PROVIDER_NOT_CONFIGURED"
  | "AI_PROVIDER_TIMEOUT"
  | "AI_PROVIDER_UNREACHABLE"
  | "AI_PROVIDER_ERROR"
  | "AI_ERROR"
  | "UNKNOWN_TOOL"
  | string;

/** One safe, user-facing message per failure code. */
export const AI_ERROR_MESSAGES_FA: Record<string, string> = {
  AI_DISABLED: "هوش مصنوعی موقتاً از پنل ادمین خاموش است. ثبت دستی همیشه در دسترس است.",
  AI_LIMIT_EXCEEDED: "سقفی از مصرف هوش مصنوعی برای امروز به پایان رسیده. از ثبت دستی استفاده کنید.",
  AI_PROVIDER_NOT_CONFIGURED:
    "گیت‌وی Provider مجهز نشده است. کلید Provider باید روی سرور تنظیم شود؛ در این لحظه از ثبت دستی استفاده کنید.",
  AI_PROVIDER_TIMEOUT:
    "Provider هوش مصنوعی زمان‌بند شده است. می‌توانید دوباره تلاش کنید یا مسیر دستی را انتخاب کنید.",
  AI_PROVIDER_UNREACHABLE:
    "به Provider هوش مصنوعی نمی‌توان وصل شد. ثبت دستی همیشه در دسترس است.",
  AI_PROVIDER_ERROR: "خطای Provider هوش مصنوعی. ثبت دستی همیشه در دسترس است.",
  AI_ERROR: "هوش مصنوعی در این لحظه پاسخی نمی‌دهد. از ثبت دستی استفاده کنید.",
  UNKNOWN_TOOL: "ابزاری با این شناسه وجود ندارد. سؤال را دقیق‌تر بنویسید.",
};

/** Human-readable Persian message for any AI failure code. */
export function aiErrorMessageFa(code: string): string {
  if (AI_ERROR_MESSAGES_FA[code]) return AI_ERROR_MESSAGES_FA[code];
  if (code.startsWith("AI_PROVIDER_HTTP_")) {
    return `Provider هوش مصنوعی پاسخ نامناسب داده (${code.slice(-3)}). می‌توانید دوباره تلاش کنید یا مسیر دستی را انتخاب کنید.`;
  }
  return "خطای Provider هوش مصنوعی. ثبت دستی همیشه در دسترس است.";
}

/** Whether a code is an AI-layer failure (so callers can route it to the strategy). */
export function isAiErrorCode(code: string | undefined | null): boolean {
  if (!code) return false;
  return (
    code in AI_ERROR_MESSAGES_FA ||
    code.startsWith("AI_PROVIDER_") ||
    code === "AI_ERROR" ||
    code === "AI_DISABLED" ||
    code === "AI_LIMIT_EXCEEDED"
  );
}

/**
 * Build a graceful ChatReply for a failed AI call. It is labelled as an AI
 * suggestion (not a referral — the guardrail referral is a separate,
 * medically-driven path), carries an info card only, and never exposes a
 * data value or a tool, so a failure can never be mistaken for a real answer.
 */
export function aiErrorReply(code: string): {
  text: string;
  cards: { type: "info"; title: string; noteFa: string; source: null }[];
  actions: never[];
  label: "پیشنهاد AI";
  confidence: null;
  toolsUsed: never[];
  sources: never[];
} {
  const message = aiErrorMessageFa(code);
  return {
    text: message,
    cards: [
      {
        type: "info",
        title: "هوش مصنوعی در دسترس نیست",
        noteFa: "این پاسخ یک خطای نتیجه‌دهی است؛ هیچ داده یا تحلیلی تولید نشده. از ثبت دستی استفاده کنید.",
        source: null,
      },
    ],
    actions: [],
    label: "پیشنهاد AI",
    confidence: null,
    toolsUsed: [],
    sources: [],
  };
}
