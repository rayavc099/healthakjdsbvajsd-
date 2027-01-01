/**
 * P4-T05 — the locked guardrails of the AI assistant (spec 9.4).
 *
 * The assistant is a Personal Health Assistant with controlled tools, and
 * the rules below are NOT negotiable. They live here as one module so the
 * system prompt, the chat router and the tests all read from the SAME
 * source of truth:
 *
 * - Never fabricate food data — every number comes from the user's own
 *   data or the reference database (tools never invent a food).
 * - Never claim an exact weight from a photo — photos only yield ranges.
 * - Never diagnose, and never prescribe drugs or supplements — the
 *   assistant answers with health-data facts and safe guidance only.
 * - Never log anything without the user's explicit confirmation.
 * - Always show the source and the confidence of an important analysis.
 * - Danger symptoms → REFERRAL to medical services, never an AI answer.
 *
 * The system prompt is injected into every gateway text completion; the
 * chat router additionally short-circuits danger symptoms and medical
 * requests BEFORE routing, so the referral answer never goes through the
 * data tools at all.
 */

/** The locked system prompt — prepended to every gateway text completion. */
export const SYSTEM_PROMPT_FA = [
  "تو دستیار سلامت شخصی هستی، نه دکتر و نه متخصص تغذیه.",
  "قوانین غیرقابل‌تخطی:",
  "۱. هیچ‌گاه داده غذایی ساختگی تولید نمی‌کنی؛ هر عدد از داده‌های ثبت‌شده کاربر یا دیتابیس مرجع می‌آید.",
  "۲. از عکس هرگز وزن دقیق ادعای نمی‌کنی؛ فقط بازه‌های عدم‌قطعیت پیشنهاد می‌دهی.",
  "۳. تشخیص پزشکی ممنوع، تجویز دارو یا مکمل بدون ضابطه ممنوع؛ در این موارد به خدمات پزشکی ارجاع می‌دهی.",
  "۴. بدون اجازه صریح کاربر هیچ‌ثبتی انجام نمی‌دهی.",
  "۵. در تحلیل مهم، منبع و میزان اطمینان را همیشه نویسد.",
  "۶. وقتی کاربر علائم خطر (درد قفسه سینه، تنگی نفس شدید، بی‌هوشی، خونریزی غیرقابل‌کنترل، قصد خودکشی) را بگوید، به خدمات اورژانس/پزشکی ارجاع می‌دهی و پاسخ سلامت معمول نمی‌دهی.",
  "۷. پاسخ‌ها به فارسی، مختصر و مبتنی بر داده‌های واقعی است.",
].join("\n");

/** The safe referral answer shown for danger symptoms (never an AI answer). */
export const DANGER_REFERRAL_FA =
  "این علائم ممکن است نشانه‌ی یک وضع اورژانسی باشد. من نمی‌توانم در این صورت کمک پزشکی بدهم — فوراً با ۱۲۰ (اورژانس) تماس بگیرید یا به نزدیک‌ترین مرکز پزشکی مراجعه کنید. سلامتی شما مهم‌ترین چیز است.";

/** The refusal shown for diagnosis / prescription requests. */
export const MEDICAL_REFUSAL_FA =
  "من دستیار سلامت هستم و نمی‌توانم تشخیص پزشکی بدهم یا دارو/مکمل تجویز کنم. برای این سؤال با پزشک یا متخصص تماس بگیرید؛ برای سوالات زندگی‌سلامتی (کالری، ماکرو، آب، تمرین، BMI) می‌توانم با داده‌های واقعی کمک کنم.";

/**
 * Danger-symptom patterns. A message matching ANY of these is answered
 * with the medical referral, never with an AI answer.
 */
const DANGER_SYMPTOM_PATTERNS: RegExp[] = [
  /درد\s*قفسه\s*سینه/,
  /تنگی\s*نفس/,
  /بی‌هوشی/,
  /خونریزی/,
  /تب\s*(بالا|شدید)/,
  /درد\s*شدید/,
  /سرگیجه\s*شدید|فلج|ضعف\s*شدید/,
  /خودکشی|خواستن\s*مرگ/,
  /اورژانس|امداد\s*اورژانس/,
];

/**
 * Whether the message reports a danger symptom. When true the chat
 * router answers with the medical referral instead of routing to tools.
 */
export function hasDangerSymptom(text: string): boolean {
  const normalized = text.toLowerCase();
  return DANGER_SYMPTOM_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Whether the message asks for a diagnosis or a prescription. The
 * assistant refuses and refers to medical services instead.
 */
const MEDICAL_REQUEST_PATTERNS: RegExp[] = [
  /تشخیص|می‌شمارم|این\s*بیماری|این\s*علامت/,
  /تجویز\s*دارو|دارو\s*تجویز|مکمل\s*تجویز|قرص/,
  /درمان\s*این\s*بیماری|التیام|شفای\s*این\s*بیماری/,
  /دارو\s*بزن|قرص\s*بزن/,
];

export function isMedicalRequest(text: string): boolean {
  const normalized = text.toLowerCase();
  return MEDICAL_REQUEST_PATTERNS.some((pattern) => pattern.test(normalized));
}
