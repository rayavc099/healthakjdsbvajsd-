/**
 * Persian formatting/parsing helpers.
 * Display: Persian digits (۰۱۲۳…), Persian thousand/decimal separators.
 * Input: accepts Persian or Latin digits, returns a Latin number string/value.
 * Dates: Intl fa-IR renders the Jalali calendar with Persian month names.
 */

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩"; // Arabic-Indic digits some keyboards produce

export function toFaDigits(input: string | number): string {
  return String(input)
    .replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)])
    .replace(/\./g, "٫") // decimal separator
    .replace(/,/g, "٬"); // thousand separator
}

export function formatFaNumber(
  value: number,
  options: { decimals?: number; thousandSeparator?: boolean } = {},
): string {
  const decimals = options.decimals ?? 0;
  const fixed = value.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const negative = intPart.startsWith("-");
  const intDigits = negative ? intPart.slice(1) : intPart;
  const grouped =
    options.thousandSeparator === false
      ? intDigits
      : intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const latin = `${negative ? "-" : ""}${grouped}${decPart ? `.${decPart}` : ""}`;
  return toFaDigits(latin);
}

/** Parse user-typed numbers: Persian/Arabic/Latin digits, ٫ or ٬ or . or , separators. */
export function parseFaNumber(input: string): number | null {
  if (input == null) return null;
  let s = String(input).trim();
  if (s === "") return null;
  s = s
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/٬/g, "") // thousand separator
    .replace(/٫/g, ".") // decimal separator
    .replace(/,/g, ""); // latin thousand separator typed by user
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** e.g. «شنبه، ۶ دی» — Jalali via Intl. */
export function formatFaDateJalali(date: Date): string {
  return new Intl.DateTimeFormat("fa-IR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

/** e.g. «دی ۱۴۰۴» */
export function formatFaMonthJalali(date: Date): string {
  return new Intl.DateTimeFormat("fa-IR", {
    month: "long",
    year: "numeric",
  }).format(date);
}

/**
 * Normalize Persian text for search matching (food names/aliases, P1-T04):
 * Arabic ي/ك -> ی/ک, ة -> ه, ZWNJ/NBSP -> space, tatweel & diacritics removed,
 * Latin lowercased, whitespace collapsed. «نیم‌فاصله» and «نیم فاصله» match.
 */
export function normalizeFaText(input: string): string {
  return input
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ة/g, "ه")
    .replace(/ـ/g, "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/[‌ ]/g, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Compact search key for Persian food search (P1-T04).
 * Like normalizeFaText but ALSO drops the spaces, so «برنج پخته»,
 * «برنج‌پخته» and «برنجپخته» all collapse to the same key and match.
 * Used as the indexed LIKE target in food_items.search_key / food_aliases.search_key.
 */
export function faSearchKey(input: string): string {
  return normalizeFaText(input).replace(/\s+/g, "");
}

/**
 * P4-T07 — display-time "character smoothing" for AI-generated Persian.
 * Unlike normalizeFaText (which strips ZWNJ for search keys), this PRESERVES
 * ZWNJ inside words (e.g. «عدس‌پلو») and only tidies presentation so the
 * assistant's text reads naturally:
 *   - ASCII double quotes -> alternating Persian « »
 *   - ASCII single quotes -> alternating Persian ' '
 *   - collapses stray whitespace (spaces/tabs/newlines) to a single space
 *   - removes the space before closing punctuation and keeps one after
 *     opening quotes, so «انرژی» و 'وعده' render correctly
 * Digits, units and food names are left intact.
 */
export function smoothFaText(input: string): string {
  if (!input) return "";
  let out = input.trim();
  // Normalise Arabic-letter variants to Persian for clean display.
  out = out.replace(/[يى]/g, "ی").replace(/ك/g, "ک");
  // Alternating Persian double quotes.
  let openDouble = true;
  out = out
    .split("")
    .map((ch) => {
      if (ch === '"') {
        const replacement = openDouble ? "«" : "»";
        openDouble = !openDouble;
        return replacement;
      }
      return ch;
    })
    .join("");
  // Alternating Persian single quotes.
  let openSingle = true;
  out = out
    .split("")
    .map((ch) => {
      if (ch === "'") {
        const replacement = openSingle ? "‘" : "’";
        openSingle = !openSingle;
        return replacement;
      }
      return ch;
    })
    .join("");
  // Collapse all whitespace to a single space (ZWNJ preserved as-is).
  out = out.replace(/[ \t\r\n]+/g, " ");
  // No space before closing punctuation / quotes.
  out = out.replace(/\s+([»’‘،؛؟.!])/g, "$1");
  // No space after opening quotes (e.g. «کالری», not « کالری»).
  out = out.replace(/([«‘])\s+/g, "$1");
  // Ensure a space before an opening quote that directly follows a word.
  out = out.replace(/([^\s«‘’])([«‘])/g, "$1 $2");
  return out.trim();
}
