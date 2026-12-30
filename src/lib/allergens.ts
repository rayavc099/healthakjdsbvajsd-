/**
 * The allergen vocabulary (P2-T02 + P2-T06).
 *
 * The vocabulary is SHARED: a recipe declares its allergens, a packaged
 * product declares its own, and the user's free-text allergy entries are
 * mapped onto the same nine keys. One vocabulary means one warning can be
 * written once and reused everywhere.
 *
 * Two rules that must not be broken:
 *
 *   - The match is on WHOLE WORDS, ADJACENT and in order, not on a
 *     substring: «ترشیجات» must not be read as a sesame allergy just
 *     because some word contains the letters of «زیره».
 *   - An entry that matches nothing is simply UNKNOWN. We never guess a
 *     conflict we cannot name, and we never claim a product is safe when
 *     we do not know.
 */

/** The nine allergens the product knows how to name. */
export const ALLERGENS = [
  "gluten",
  "dairy",
  "egg",
  "nuts",
  "peanut",
  "soy",
  "sesame",
  "fish",
  "shellfish",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

/** The Persian name of each allergen — what the user reads. */
export const ALLERGENS_FA: Record<Allergen, string> = {
  gluten: "گلوتن",
  dairy: "لبنیات",
  egg: "تخم‌مرغ",
  nuts: "مغزها",
  peanut: "بادام‌زمینی",
  soy: "سویا",
  sesame: "کنجد",
  fish: "ماهی",
  shellfish: "صدف",
};

/**
 * The user's own allergy entries are free text (the onboarding offers
 * Persian labels such as «شیر» or «مغزها (بادام، گردو…)», and the user can
 * type anything). These synonyms map such an entry onto the allergen
 * vocabulary so a product can warn about a real conflict.
 *
 * An entry that matches nothing is simply unknown — we never guess a
 * conflict that we cannot name, and we never claim the product is safe.
 */
const ALLERGY_SYNONYMS: Record<Allergen, readonly string[]> = {
  gluten: ["gluten", "گلوتن", "خمیر"],
  dairy: ["dairy", "milk", "شیر", "لبنیات", "لبنی", "ماست", "پنیر", "خامه", "دوغ"],
  egg: ["egg", "تخم مرغ"],
  nuts: ["nuts", "nut", "مغزها", "مغز", "آجیل", "بادام", "گردو", "پسته", "فندق"],
  peanut: ["peanut", "بادام زمینی"],
  soy: ["soy", "سویا"],
  sesame: ["sesame", "کنجد", "زیره"],
  fish: ["fish", "ماهی"],
  shellfish: ["shellfish", "میگو", "صدف", "خارچنگ"],
};

/**
 * The order the synonyms are tried in. It matters: the first match wins, so
 * the more specific allergens come first. «بادام زمینی» must become
 * `peanut`, not `nuts`.
 */
const ALLERGY_MATCH_ORDER: readonly Allergen[] = [
  "peanut",
  "shellfish",
  "fish",
  "sesame",
  "soy",
  "egg",
  "dairy",
  "gluten",
  "nuts",
];

/**
 * Split a free-text allergy entry into comparable words.
 *
 * The ZWNJ («بادام‌زمینی») and the RTL marks are turned into spaces so that
 * «بادام‌زمینی» and «بادام زمینی» are the same two words, and the Arabic
 * letter forms are folded onto the Persian ones.
 */
function allergyWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[‌‏‎]/g, " ")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Does the word list contain this synonym's words, in order and adjacent? */
function containsWords(words: readonly string[], synonym: readonly string[]): boolean {
  if (synonym.length === 0 || synonym.length > words.length) return false;
  for (let start = 0; start + synonym.length <= words.length; start += 1) {
    let matches = true;
    for (let offset = 0; offset < synonym.length; offset += 1) {
      if (words[start + offset] !== synonym[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

/**
 * Map the user's free-text allergy entries onto the allergen vocabulary.
 * Only allergens we can actually name are returned.
 */
export function matchUserAllergens(userAllergens: readonly string[]): Allergen[] {
  const matched = new Set<Allergen>();
  for (const raw of userAllergens) {
    const words = allergyWords(raw);
    if (words.length === 0) continue;
    for (const allergen of ALLERGY_MATCH_ORDER) {
      const synonyms = ALLERGY_SYNONYMS[allergen];
      const hit = synonyms.some((synonym) => containsWords(words, allergyWords(synonym)));
      if (hit) {
        matched.add(allergen);
        break; // one entry names at most one allergen
      }
    }
  }
  return [...matched];
}

/**
 * The allergens a product actually conflicts with, given the user's
 * allergens. The product's declared allergens are the source of truth; this
 * only intersects them with the user's list.
 */
export function allergenConflicts(
  productAllergens: readonly string[],
  userAllergens: readonly string[],
): Allergen[] {
  const user = new Set(userAllergens);
  return productAllergens.filter((a) => user.has(a)) as Allergen[];
}

/** Is this a key of the vocabulary? (Never trust a stored value blindly.) */
export function isAllergen(value: unknown): value is Allergen {
  return typeof value === "string" && (ALLERGENS as readonly string[]).includes(value);
}

/**
 * The allergens of a product, in the vocabulary's order, with their Persian
 * names. Anything unknown is DROPPED — a product must never claim an
 * allergen the app cannot name.
 */
export function normalizeAllergens(values: readonly string[]): Allergen[] {
  const seen = new Set<Allergen>();
  for (const value of values) {
    if (isAllergen(value)) seen.add(value);
  }
  return ALLERGENS.filter((a) => seen.has(a));
}

/** The Persian names of a list of allergens, for the label. */
export function allergenLabelsFa(allergens: readonly string[]): string[] {
  return normalizeAllergens(allergens).map((a) => ALLERGENS_FA[a]);
}
