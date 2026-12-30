/**
 * P2-T07 — the voice-logging domain (spec 6.1 «ثبت صوتی»).
 *
 * The flow the product promises:
 *
 *   voice (or typed text) → the components the person said, each with an
 *   amount and a CONFIDENCE RANGE → the user corrects what was misheard →
 *   the numbers come from the reference database → the meal is logged.
 *
 * The rules this module owns — and the safety rules that go with them:
 *
 *   - A voice NEVER yields an exact weight. Every component carries a range
 *     (`amountGramsMin … amountGramsMax`), because nobody can weigh a
 *     sentence (spec: «ادعای وزن دقیق از عکس ممنوع» — the same rule for
 *     the ear).
 *   - A word the app does not understand becomes a QUESTION, never a
 *     guess. A wrong food is worse than an honest question.
 *   - A hidden ingredient (oil, sauce) without a stated amount is a
 *     QUESTION too — the person knows how much oil went in, the app does
 *     not.
 *   - This module NEVER invents a nutrient. It produces grams and unit
 *     names; the authoritative nutrition is computed by the meal pipeline
 *     from the reference foods.
 *
 * Until P4 there is no speech-to-text service behind this, so the parser is
 * a DETERMINISTIC SIMULATOR: the app transcribes what was said (or the user
 * types it) and this module reads the Persian sentence.
 */

import { isHiddenCategory } from "./food-category";

/** Where the proposal came from — the UI always shows this. */
export type VoiceAnalysisSource = "simulator" | "model";

/** The simulator's version — a proposal always names its rule set. */
export const VOICE_SIMULATOR_VERSION = "deterministic-rules-v1";

/**
 * How far an amount may be off, as a fraction of the stated value.
 * A spoken number is an estimate, never a scale reading.
 */
export const VOICE_UNCERTAINTY = 0.2;

/**
 * The upper bound of a HIDDEN ingredient (oil, sauce) the app asks about.
 * The lower bound is zero: the dish may have had none at all.
 */
export const HIDDEN_MAX_GRAMS = 15;

/** The largest recording we accept (bytes). */
export const MAX_RECORDING_BYTES = 2 * 1024 * 1024;

/** The audio types a browser `MediaRecorder` produces. */
export const ACCEPTED_AUDIO_TYPES = [
  "audio/webm",
  "audio/webm;codecs=opus",
  "audio/ogg",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

/* ------------------------------------------------- the Persian vocabulary */

/** The Persian digits, and the Arabic-Indic digits people also type. */
const FA_DIGIT_MAP: Record<string, string> = {
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
};

/**
 * Normalize Persian text for matching: Arabic ی/ک become Persian ی/ک,
 * digits become ASCII, «ه»/«ة» collapse, and the ZWNJ disappears so that
 * «تخم‌مرغ» and «تخم مرغ» are the same word.
 */
export function normalizePersian(input: string): string {
  if (!input) return "";
  let out = input;
  // Arabic letters → Persian
  out = out.replace(/ي/g, "ی").replace(/ك/g, "ک");
  out = out.replace(/[ى]/g, "ی").replace(/[ؤ]/g, "و").replace(/[إأآا]/g, "ا");
  out = out.replace(/ة/g, "ه").replace(/[‌‍]/g, " ");
  // Digits → ASCII
  out = out.replace(/[۰-۹٠-٩]/g, (ch) => FA_DIGIT_MAP[ch] ?? ch);
  // Punctuation and spacing
  out = out.replace(/[ً-ْٰ]/g, "");
  out = out.replace(/[.,،؛;:!?؟"«»()\[\]{}/\\\-–—_]/g, " ");
  out = out.replace(/\s+/g, " ").trim();
  return out;
}

/** Is this the same word once normalized? */
export function sameNormalized(a: string, b: string): boolean {
  return normalizePersian(a) === normalizePersian(b);
}

/* ------------------------------------------------- the number vocabulary */

/**
 * The Persian numbers a person says out loud. `key` is the normalized
 * spelling; `value` is the number it means.
 */
export const PERSIAN_NUMBER_WORDS: ReadonlyArray<{ key: string; value: number }> = [
  { key: "نیم", value: 0.5 },
  { key: "نصف", value: 0.5 },
  { key: "یک", value: 1 },
  { key: "یکی", value: 1 },
  { key: "دو", value: 2 },
  { key: "سه", value: 3 },
  { key: "چهار", value: 4 },
  { key: "پنج", value: 5 },
  { key: "شش", value: 6 },
  { key: "هفت", value: 7 },
  { key: "هشت", value: 8 },
  { key: "نه", value: 9 },
  { key: "ده", value: 10 },
  { key: "یازده", value: 11 },
  { key: "دوازده", value: 12 },
  { key: "سیزده", value: 13 },
  { key: "چهارده", value: 14 },
  { key: "پانزده", value: 15 },
  { key: "شانزده", value: 16 },
  { key: "هفده", value: 17 },
  { key: "هجده", value: 18 },
  { key: "نوزده", value: 19 },
  { key: "بیست", value: 20 },
  { key: "سی", value: 30 },
  { key: "چهل", value: 40 },
  { key: "پنجاه", value: 50 },
  { key: "شصت", value: 60 },
  { key: "هفتاد", value: 70 },
  { key: "هشتاد", value: 80 },
  { key: "نود", value: 90 },
];

/** The Persian fractions a person says out loud. */
export const PERSIAN_FRACTION_WORDS: ReadonlyArray<{ key: string; value: number }> = [
  { key: "سی ام", value: 1 / 3 },
  { key: "یک سوم", value: 1 / 3 },
  { key: "دو سوم", value: 2 / 3 },
  { key: "یک چهارم", value: 1 / 4 },
  { key: "یک دوم", value: 1 / 2 },
  { key: "دو چهارم", value: 1 / 2 },
  { key: "سه چهارم", value: 3 / 4 },
];

/**
 * The units a person says out loud, and how they map onto the food's own
 * portion table. The table itself lives in the database — this is only the
 * SPOKEN name of a unit.
 */
export const PERSIAN_UNIT_WORDS: ReadonlyArray<{ key: string; unit: string }> = [
  { key: "عدد", unit: "piece" },
  { key: "حبه", unit: "piece" },
  { key: "دانه", unit: "piece" },
  { key: "پره", unit: "piece" },
  { key: "کف دست", unit: "palm" },
  { key: "کف", unit: "palm" },
  { key: "پیمانه", unit: "cup" },
  { key: "لیوان", unit: "cup" },
  { key: "پارسال", unit: "serving" },
  { key: "بشقه", unit: "bowl" },
  { key: "کاسه", unit: "bowl" },
  { key: "بشقاب", unit: "bowl" },
  { key: "قاشق", unit: "tsp" },
  { key: "قاشق چایخوری", unit: "tsp" },
  { key: "قاشق غذاخوری", unit: "tbsp" },
  { key: "گرم", unit: "g" },
  { key: "کیلو", unit: "kg" },
  { key: "کیلوگرم", unit: "kg" },
  { key: "میلی لیتر", unit: "ml" },
  { key: "میلیلیتر", unit: "ml" },
  { key: "اسلایس", unit: "slice" },
  { key: "برش", unit: "slice" },
  { key: "بسته", unit: "pack" },
  { key: "نصف", unit: "half" },
];

/** Words that carry no meaning for the parser — they are dropped. */
const FILLER_WORDS = new Set([
  "و",
  "با",
  "از",
  "در",
  "برای",
  "که",
  "خوردم",
  "خورد",
  "خوردمش",
  "خوردمم",
  "خورده",
  "خوردن",
  "داشتم",
  "داشتمش",
  "میخوردم",
  "میخوام",
  "میخواهم",
  "خورده_بودم",
  "صبحانه",
  "ناهار",
  "شام",
  "میان",
  "وعده",
  "غذا",
  "چی",
  "چند",
  "مقدار",
  "حدودا",
  "حدود",
  "تقریبا",
  "تقریباً",
  "میشه",
  "شده",
  "بود",
  "بوده",
  "هم",
  "رو",
  "یه",
  "یک",
  "همه",
  "کل",
]);

/**
 * The meal words a person uses. They are a HINT, not a fact: the user
 * confirms the meal type before anything is logged.
 */
export const MEAL_HINTS: ReadonlyArray<{ key: string; mealType: string }> = [
  { key: "صبحانه", mealType: "breakfast" },
  { key: "صبح", mealType: "breakfast" },
  { key: "صبحانه صبح", mealType: "breakfast" },
  { key: "ناهار", mealType: "lunch" },
  { key: "ظهر", mealType: "lunch" },
  { key: "ظهره", mealType: "lunch" },
  { key: "شام", mealType: "dinner" },
  { key: "شام وقت", mealType: "dinner" },
  { key: "میان وعده", mealType: "snack" },
  { key: "میانوعده", mealType: "snack" },
  { key: "عصرانه", mealType: "snack" },
];

/* ------------------------------------------------- the vocabulary lookup */

/**
 * One food the app knows, as a spoken word.
 *
 * `aliases` are the extra names a person may say. They come from the
 * database's own alias table, so the vocabulary stays in step with the
 * reference data.
 */
export interface VoiceFoodEntry {
  /** The database id of the reference food. */
  foodId: string;
  /** The canonical Persian name, as the database spells it. */
  name: string;
  /** The food's category — `oil` marks a hidden ingredient. */
  category: string | null;
  /** Extra spoken names, already normalized. */
  aliases: string[];
  /** How sure the parser is that this food was meant, 0…1. */
  confidence: number;
}

/**
 * Build the lookup table the parser uses.
 *
 * Words are matched LONGEST FIRST, so «تخم مرغ آبپز» wins over «تخم مرغ».
 * When two different foods answer to the same word, the entry with the
 * higher confidence wins and the loser is dropped — but the caller is told
 * the word was ambiguous, so the user is asked instead of the app guessing.
 */
export function buildVoiceVocabulary(
  entries: VoiceFoodEntry[],
): { lookup: Map<string, VoiceFoodEntry>; ambiguous: Map<string, string[]> } {
  const lookup = new Map<string, VoiceFoodEntry>();
  const candidates = new Map<string, VoiceFoodEntry[]>();

  for (const entry of entries) {
    const names = [entry.name, ...entry.aliases];
    for (const raw of names) {
      const key = normalizePersian(raw);
      if (!key) continue;
      const list = candidates.get(key);
      if (list) list.push(entry);
      else candidates.set(key, [entry]);
    }
  }

  const ambiguous = new Map<string, string[]>();
  for (const [key, list] of candidates) {
    const unique = new Map<string, VoiceFoodEntry>();
    for (const item of list) unique.set(item.foodId, item);
    if (unique.size === 1) {
      lookup.set(key, [...unique.values()][0]);
      continue;
    }
    // Several foods answer to this word: the most confident one leads, but
    // the word is remembered as ambiguous so the user is asked.
    const sorted = [...unique.values()].sort((a, b) => b.confidence - a.confidence);
    lookup.set(key, sorted[0]);
    ambiguous.set(key, sorted.map((e) => e.name));
  }

  return { lookup, ambiguous };
}

/**
 * The vocabulary as a sorted list, longest word first.
 *
 * This is the order the matcher walks: at each position the longest
 * matching word wins, so multi-word names are never split up.
 */
export function sortedVocabularyKeys(
  lookup: Map<string, VoiceFoodEntry>,
): string[] {
  return [...lookup.keys()].sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return a.localeCompare(b, "fa");
  });
}

/* ------------------------------------------------- the amount reader */

/** A number the parser read out of the sentence. */
export interface ParsedAmount {
  /** The number itself. */
  value: number;
  /** The spoken unit, if the sentence named one. */
  unit: string | null;
  /** The original text of the number, for showing the user. */
  raw: string;
}

/**
 * Read a number out of a piece of text.
 *
 * Handles Persian digits, Persian number words, Persian fractions
 * («یک و نیم») and the half form («دو و نیم»). Returns null when the
 * text holds no number at all.
 */
export function parseSpokenNumber(text: string): ParsedAmount | null {
  const normalized = normalizePersian(text);
  if (!normalized) return null;

  // A literal number wins: «۲۵ گرم» or «25 گرم».
  const literal = normalized.match(/\d+(?:\.\d+)?/);
  if (literal) {
    const value = Number(literal[0]);
    if (Number.isFinite(value)) {
      const after = normalized.slice(literal.index! + literal[0].length).trim();
      return { value, unit: unitAfter(after), raw: literal[0] };
    }
  }

  // Otherwise a word: try the longest word first («هجده» before «هشت»).
  for (const word of [...PERSIAN_NUMBER_WORDS].sort((a, b) => b.key.length - a.key.length)) {
    const index = normalized.indexOf(word.key);
    if (index === -1) continue;
    // The word must start on a word boundary.
    if (index > 0 && !normalized[index - 1].includes(" ")) continue;
    // A word that follows «و » is a fraction of the preceding integer
    // («یک و نیم» → the «نیم» belongs to «یک», not a standalone 0.5).
    // Skip it here; it is handled by `fractionAfter` for the integer before it.
    if (index > 2 && normalized.slice(index - 2, index) === "و ") continue;
    const after = normalized.slice(index + word.key.length).trim();
    const fraction = fractionAfter(after);
    const value = fraction != null ? word.value + fraction : word.value;
    // The unit, if any, comes after the «و fraction» portion — search there.
    // Consume «و » + the fraction word to find what remains.
    let unitText = after;
    if (fraction != null) {
      unitText = after.slice(2).trim(); // drop «و »
      // Drop the fraction word («نیم», «نصف», «یک سوم», …)
      for (const frac of [
        ...[...PERSIAN_FRACTION_WORDS].sort((a, b) => b.key.length - a.key.length),
        { key: "نیم", value: 0.5 },
        { key: "نصف", value: 0.5 },
      ]) {
        if (unitText.startsWith(frac.key)) {
          unitText = unitText.slice(frac.key.length).trim();
          break;
        }
      }
    }
    return {
      value,
      unit: unitText ? unitAfter(unitText) : null,
      raw: fraction != null ? `${word.key} و ${after}` : word.key,
    };
  }

  // A bare fraction such as «نیم» or «یک سوم» with no leading integer.
  for (const frac of [...PERSIAN_FRACTION_WORDS].sort((a, b) => b.key.length - a.key.length)) {
    if (!normalized.startsWith(frac.key)) continue;
    const after = normalized.slice(frac.key.length).trim();
    return { value: frac.value, unit: unitAfter(after), raw: frac.key };
  }

  return null;
}

/** The fraction that follows an integer, e.g. «و نیم» after «دو». */
function fractionAfter(after: string): number | null {
  if (!after.startsWith("و ")) return null;
  const rest = after.slice(2);
  for (const frac of [...PERSIAN_FRACTION_WORDS].sort((a, b) => b.key.length - a.key.length)) {
    if (!rest.startsWith(frac.key)) continue;
    return frac.value;
  }
  if (rest.startsWith("نیم") || rest.startsWith("نصف")) return 0.5;
  return null;
}

/** The unit named right after a number, if any. */
function unitAfter(after: string): string | null {
  for (const unit of [...PERSIAN_UNIT_WORDS].sort((a, b) => b.key.length - a.key.length)) {
    if (!after.startsWith(unit.key)) continue;
    const next = after[unit.key.length];
    if (next && next !== " ") continue;
    return unit.unit;
  }
  return null;
}

/* ------------------------------------------------- the proposal */

/** What kind of line a component is. */
export type VoiceComponentKind = "visible" | "hidden";

/** One component the app understood. */
export interface VoiceComponent {
  /** The database id of the reference food. */
  foodId: string;
  /** The canonical Persian name of the food. */
  name: string;
  /** The food's category — `oil` marks a hidden ingredient. */
  category: string | null;
  /** The unit the line is edited in — from the FOOD's own portion table. */
  unit: string;
  /** How many of that unit. */
  quantity: number;
  /** How many grams this line comes to, from the food's own portions. */
  amountGrams: number;
  /** The lower end of the spoken uncertainty range. */
  amountGramsMin: number;
  /** The upper end of the spoken uncertainty range. */
  amountGramsMax: number;
  /** How sure the parser is that this food was meant, 0…1. */
  confidence: number;
  /** The kind of line. */
  kind: VoiceComponentKind;
}

/** A question the app must ask before it can log anything. */
export interface VoiceQuestion {
  /** A stable key for the question. */
  id: string;
  /** The question in Persian. */
  text: string;
  /** What the app is unsure about, for the UI. */
  reason: "unresolved" | "ambiguous" | "missing_amount";
  /** The word the app did not understand. */
  term?: string;
  /** The foods the word could mean, when the word was ambiguous. */
  candidates?: string[];
}

/** The proposal the parser produces. */
export interface VoiceProposal {
  /** Where the proposal came from. */
  source: VoiceAnalysisSource;
  /** The simulator's version. */
  version: string;
  /** The transcript the proposal was read from. */
  transcript: string;
  /** The meal type the words hinted at, if any. */
  mealTypeHint: string | null;
  /** The components the app understood. */
  components: VoiceComponent[];
  /** The questions the app must ask. */
  questions: VoiceQuestion[];
  /** The Persian warnings — always shown, never hidden. */
  warnings: string[];
}

/** A food the parser matched, with the amount that was stated for it. */
export interface RawMatch {
  food: VoiceFoodEntry;
  /** The number the parser read, if the sentence stated one. */
  amount: ParsedAmount | null;
  /** The text the food name occupied. */
  matchedText: string;
  /** Where the name sat in the sentence. */
  index: number;
  /** The text that followed the name (where an amount would sit). */
  trailing: string;
}

/**
 * Find the foods in a sentence.
 *
 * The matcher walks the sentence left to right and at each position tries
 * the longest vocabulary word first. A word that is ambiguous is returned
 * as a question, not as a food.
 */
export function findFoodMatches(
  text: string,
  lookup: Map<string, VoiceFoodEntry>,
  ambiguous: Map<string, string[]>,
): { matches: RawMatch[]; unresolved: string[]; ambiguousTerms: { term: string; candidates: string[] }[] } {
  const normalized = normalizePersian(text);
  const keys = sortedVocabularyKeys(lookup);
  const matches: RawMatch[] = [];
  const unresolved: string[] = [];
  const ambiguousTerms: { term: string; candidates: string[] }[] = [];

  let index = 0;
  const claimed = new Set<number>();

  while (index < normalized.length) {
    if (claimed.has(index)) {
      index += 1;
      continue;
    }
    const rest = normalized.slice(index);

    let hit: string | null = null;
    for (const key of keys) {
      if (!rest.startsWith(key)) continue;
      if (index > 0 && !normalized[index - 1].includes(" ")) continue;
      const next = rest[key.length];
      if (next && next !== " ") continue;
      hit = key;
      break;
    }

    if (!hit) {
      index += 1;
      continue;
    }

    for (let i = index; i < index + hit.length; i += 1) claimed.add(i);
    const food = lookup.get(hit)!;
    const ambiguousCandidates = ambiguous.get(hit);
    if (ambiguousCandidates && ambiguousCandidates.length > 1) {
      ambiguousTerms.push({ term: hit, candidates: ambiguousCandidates });
      index += hit.length;
      continue;
    }

    const trailing = normalized.slice(index + hit.length).trim();
    matches.push({
      food,
      amount: parseSpokenNumber(trailing),
      matchedText: hit,
      index,
      trailing,
    });
    index += hit.length;
  }

  // The words that are neither food names nor filler become questions.
  for (const word of normalized.split(" ")) {
    if (!word) continue;
    if (FILLER_WORDS.has(word)) continue;
    if (isNumberWord(word)) continue;
    if (matchedWord(word, matches)) continue;
    if (ambiguousWord(word, ambiguousTerms)) continue;
    if (isUnitWord(word)) continue;
    unresolved.push(word);
  }

  return { matches, unresolved, ambiguousTerms };
}

/** Is this word a number the parser already read? */
function isNumberWord(word: string): boolean {
  if (/^\d+(\.\d+)?$/.test(word)) return true;
  for (const n of PERSIAN_NUMBER_WORDS) if (n.key === word) return true;
  for (const f of PERSIAN_FRACTION_WORDS) if (f.key.startsWith(word)) return true;
  return false;
}

/** Did this word belong to a matched food name? */
function matchedWord(word: string, matches: RawMatch[]): boolean {
  return matches.some((m) => normalizePersian(m.matchedText).includes(word));
}

/** Was this word already reported as ambiguous? */
function ambiguousWord(word: string, ambiguous: { term: string; candidates: string[] }[]): boolean {
  return ambiguous.some((a) => a.term === word || a.term.includes(word));
}

/** Is this word the name of a unit? */
function isUnitWord(word: string): boolean {
  return PERSIAN_UNIT_WORDS.some((u) => u.key === word || u.key.startsWith(`${word} `));
}

/* ------------------------------------------------- the amount → grams */

/** One portion of a food, as the database records it. */
export interface VoicePortion {
  /** The unit's name, e.g. `piece`, `cup`, `serving`. */
  unit: string;
  /** How many grams one unit weighs. */
  gramsPerUnit: number | null;
  /** Is this the food's default unit? */
  isDefault: boolean;
}

/**
 * Turn a spoken amount into grams.
 *
 * The grams ALWAYS come from the food's own portion table (spec 5.4):
 * a "serving" of one food is not a "serving" of another. When the food
 * has no such unit, the amount cannot be turned into grams and the line
 * stays in the unit the food does have — or becomes a question.
 */
export function resolveAmountGrams(
  portions: VoicePortion[],
  unit: string,
  quantity: number,
): { grams: number | null; usedUnit: string; gramsPerUnit: number | null } {
  const usable = portions.filter((p) => p.gramsPerUnit != null && p.gramsPerUnit > 0);
  const exact = usable.find((p) => p.unit === unit);
  if (exact) {
    return { grams: round(exact.gramsPerUnit! * quantity), usedUnit: unit, gramsPerUnit: exact.gramsPerUnit };
  }
  // Grams and kilograms are universal: they need no portion row.
  if (unit === "g") return { grams: round(quantity), usedUnit: "g", gramsPerUnit: 1 };
  if (unit === "kg") return { grams: round(quantity * 1000), usedUnit: "g", gramsPerUnit: 1000 };
  if (unit === "ml") {
    const ml = usable.find((p) => p.unit === "ml");
    if (ml) return { grams: round(ml.gramsPerUnit! * quantity), usedUnit: "ml", gramsPerUnit: ml.gramsPerUnit };
  }
  return { grams: null, usedUnit: unit, gramsPerUnit: null };
}

/**
 * The unit a line should be edited in.
 *
 * The unit must come from the FOOD'S OWN portion table — never a global
 * unit (spec 5.4). Grams are the fallback when the food has no unit.
 */
export function pickEditableUnit(portions: VoicePortion[]): { unit: string; gramsPerUnit: number | null } {
  const usable = portions.find(
    (p) => p.gramsPerUnit != null && p.gramsPerUnit > 0 && p.unit !== "g" && p.unit !== "kg",
  );
  if (usable) return { unit: usable.unit, gramsPerUnit: usable.gramsPerUnit };
  return { unit: "g", gramsPerUnit: null };
}

/** How many portions the proposal is for — a dish may be half a portion. */
export const PORTION_CHOICES = [0.5, 1, 1.5, 2] as const;

export function isValidPortions(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 5;
}

/**
 * The range a spoken amount may have.
 *
 * A spoken number is an estimate: the same plate of rice is «یک پرس»,
 * not 210.4 grams. The range is what the user sees and corrects.
 */
export function spokenAmountRange(
  grams: number,
  uncertainty = VOICE_UNCERTAINTY,
): { min: number; max: number } {
  const min = grams * (1 - uncertainty);
  const max = grams * (1 + uncertainty);
  return { min: round(Math.max(0, min)), max: round(max) };
}

/** The range of a hidden ingredient: it may be nothing at all. */
export function hiddenRange(maxGrams = HIDDEN_MAX_GRAMS): { min: number; max: number } {
  return { min: 0, max: round(maxGrams) };
}

/** Round to a sensible precision — a gram, not a fraction of a gram. */
export function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/* ------------------------------------------------- building the proposal */

/** What the parser needs to know about a food to put it in the proposal. */
export interface VoiceFoodFacts {
  entry: VoiceFoodEntry;
  portions: VoicePortion[];
  /** The amount stated for this food, if the sentence stated one. */
  amount: ParsedAmount | null;
  /** The spoken words that produced the amount. */
  raw: string[];
}

/**
 * Build the proposal from what the parser understood.
 *
 * Rules:
 *   - A food with a stated amount becomes a component with a range.
 *   - A food without a stated amount becomes a question — the app does not
 *     guess how much was eaten.
 *   - A hidden ingredient (oil, sauce) without a stated amount is also a
 *     question, even if it was named.
 *   - A hidden ingredient WITH a stated amount still becomes a question,
 *     because the person said "a bit of oil" more often than "10 grams".
 */
export function buildVoiceProposal(input: {
  transcript: string;
  facts: VoiceFoodFacts[];
  unresolved: string[];
  ambiguousTerms: { term: string; candidates: string[] }[];
}): VoiceProposal {
  const warnings: string[] = [];
  const components: VoiceComponent[] = [];
  const questions: VoiceQuestion[] = [];

  const mealTypeHint = detectMealHint(input.transcript);

  for (const fact of input.facts) {
    const entry = fact.entry;
    const hidden = isHiddenCategory(entry.category);

    // A hidden ingredient (oil, sauce) is always a question — the person
    // knows how much went in, the app does not. This holds whether or not
    // an amount was stated.
    if (hidden) {
      questions.push({
        id: `hidden:${entry.foodId}`,
        text: `چقدر «${entry.name}» بود؟`,
        reason: "missing_amount",
        term: entry.name,
      });
      continue;
    }

    if (!fact.amount) {
      questions.push({
        id: `amount:${entry.foodId}`,
        text: `چقدر «${entry.name}» خوردید؟`,
        reason: "missing_amount",
        term: entry.name,
      });
      continue;
    }

    const unit = fact.amount.unit ?? pickEditableUnit(fact.portions).unit;
    const quantity = fact.amount.value;
    const resolved = resolveAmountGrams(fact.portions, unit, quantity);

    if (resolved.grams == null) {
      questions.push({
        id: `unit:${entry.foodId}`,
        text: `«${entry.name}» را با چه واحدی اندازه بگیریم؟`,
        reason: "missing_amount",
        term: entry.name,
      });
      continue;
    }

    const range = spokenAmountRange(resolved.grams);

    components.push({
      foodId: entry.foodId,
      name: entry.name,
      category: entry.category,
      unit: resolved.usedUnit,
      quantity: round(quantity),
      amountGrams: resolved.grams,
      amountGramsMin: range.min,
      amountGramsMax: range.max,
      confidence: entry.confidence,
      kind: hidden ? "hidden" : "visible",
    });
  }

  for (const term of input.unresolved) {
    questions.push({
      id: `unresolved:${term}`,
      text: `«${term}» را نشناختم — کدام خوراکی است؟`,
      reason: "unresolved",
      term,
    });
  }

  for (const amb of input.ambiguousTerms) {
    questions.push({
      id: `ambiguous:${amb.term}`,
      text: `«${amb.term}» چند گزینه دارد — کدام را خوردید؟`,
      reason: "ambiguous",
      term: amb.term,
      candidates: amb.candidates,
    });
  }

  if (components.length === 0 && questions.length === 0) {
    warnings.push("از این جمله هیچ خوراکی‌ای فهمیده نشد.");
  } else {
    warnings.push("مقدارها از روی گفتار تقریبی است و ممکن است دقیق نباشد.");
  }
  if (questions.length > 0) {
    warnings.push("برای ثبت، به همه پرسش‌ها پاسخ دهید.");
  }

  return {
    source: "simulator",
    version: VOICE_SIMULATOR_VERSION,
    transcript: normalizePersian(input.transcript),
    mealTypeHint,
    components,
    questions,
    warnings,
  };
}

/**
 * Merge the amounts of several mentions of the SAME food.
 *
 * «یک نان و یک نان» is two breads, not one. The unit has to match, or the
 * amounts cannot be added.
 */
export function mergeAmounts(
  amounts: ParsedAmount[],
): { amount: ParsedAmount | null; raw: string[] } {
  if (amounts.length === 0) return { amount: null, raw: [] };
  const units = new Set(amounts.map((a) => a.unit ?? ""));
  if (units.size > 1) {
    // Mixed units: keep the first and report the rest as a conflict.
    return {
      amount: { ...amounts[0], value: round(amounts[0].value) },
      raw: amounts.map((a) => a.raw),
    };
  }
  const total = amounts.reduce((sum, a) => sum + a.value, 0);
  return {
    amount: { ...amounts[0], value: round(total) },
    raw: amounts.map((a) => a.raw),
  };
}

/**
 * The meal type the words hinted at.
 *
 * The hint is only a hint: the user confirms the meal type before the
 * meal is logged.
 */
export function detectMealHint(transcript: string): string | null {
  const normalized = normalizePersian(transcript);
  let best: { type: string; length: number } | null = null;
  for (const hint of MEAL_HINTS) {
    if (!normalized.includes(hint.key)) continue;
    if (!best || hint.key.length > best.length) {
      best = { type: hint.mealType, length: hint.key.length };
    }
  }
  return best?.type ?? null;
}

/* ------------------------------------------------- the user's corrections */

/** One line as the user edited it. */
export interface VoiceCorrection {
  /** The reference food the line is for. */
  foodId: string;
  /** The unit the user chose. */
  unit: string;
  /** How many of that unit. */
  quantity: number;
  /** The grams that result — the server checks them against the portions. */
  grams?: number;
}

/** The result of checking the user's corrections. */
export interface VoiceCorrectionCheck {
  /** Is the correction set usable? */
  ok: boolean;
  /** Why it is not, in Persian. */
  error: string | null;
  /** The lines that were checked. */
  lines: { foodId: string; unit: string; quantity: number; grams: number }[];
}

/**
 * Check the user's corrections before they reach the meal pipeline.
 *
 * The corrections are checked against the FOOD'S OWN portions: a quantity
 * of 2 «پرس» of a food whose serving is 240 g is 480 g, and the server
 * recomputes the grams itself — it never trusts a gram value from the
 * client.
 */
export function validateVoiceCorrections(input: {
  corrections: VoiceCorrection[];
  portionsByFoodId: Map<string, VoicePortion[]>;
}): VoiceCorrectionCheck {
  const lines: { foodId: string; unit: string; quantity: number; grams: number }[] = [];

  for (const correction of input.corrections) {
    if (!correction.foodId) {
      return { ok: false, error: "یکی از ردیف‌ها ماده غذایی ندارد.", lines };
    }
    if (!isValidPortions(correction.quantity)) {
      return { ok: false, error: "مقدار واردشده معتبر نیست.", lines };
    }
    const portions = input.portionsByFoodId.get(correction.foodId) ?? [];
    const resolved = resolveAmountGrams(portions, correction.unit, correction.quantity);
    if (resolved.grams == null) {
      return {
        ok: false,
        error: `برای این ماده غذایی واحد «${correction.unit}» شناخته نشد.`,
        lines,
      };
    }
    lines.push({
      foodId: correction.foodId,
      unit: resolved.usedUnit,
      quantity: round(correction.quantity),
      grams: resolved.grams,
    });
  }

  if (lines.length === 0) {
    return { ok: false, error: "حداقل یک ردیف برای ثبت لازم است.", lines };
  }

  return { ok: true, error: null, lines };
}

/* ------------------------------------------------- the display helpers */

/** Format a number with Persian digits (0-9 → ۰-۹). */
export function toFaDigits(value: string | number): string {
  const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  return String(value).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
}

/** Format grams for the user: «۱۲۰ گرم». */
export function formatGrams(grams: number): string {
  const rounded = round(grams);
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${toFaDigits(text)} گرم`;
}

/** Format a quantity with its unit: «۲ عدد». */
export function formatQuantity(quantity: number, unit: string): string {
  const rounded = round(quantity);
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${toFaDigits(text)} ${unitLabel(unit)}`;
}

/** The Persian name of a unit. */
export function unitLabel(unit: string): string {
  const labels: Record<string, string> = {
    g: "گرم",
    kg: "کیلوگرم",
    ml: "میلی‌لیتر",
    piece: "عدد",
    slice: "برش",
    cup: "پیمانه",
    bowl: "بشقه",
    palm: "کف دست",
    serving: "پرس",
    tbsp: "قاشق غذاخوری",
    tsp: "قاشق چای‌خوری",
    pack: "بسته",
    half: "نصف",
  };
  return labels[unit] ?? unit;
}

/** Format a range for the user: «۱۰۰ تا ۱۴۰ گرم». */
export function formatRange(min: number, max: number): string {
  if (min === max) return formatGrams(min);
  return `${formatGrams(min)} تا ${formatGrams(max)}`;
}
