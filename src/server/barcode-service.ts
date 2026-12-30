/**
 * The barcode service (P2-T06 — «بارکد»).
 *
 * WHAT THIS SERVICE DOES: takes a barcode the user scanned or typed and
 * answers three questions:
 *
 *   1. Is the barcode well-formed? (digits, a real length, a right check
 *      digit) — checked BEFORE any database work.
 *   2. Do we know this product? The lookup reads the application's OWN
 *      database (`packaged_products`), never an external API — that is the
 *      internal-data rule of spec 5.2 / 6.4. The packaged products are
 *      seeded into the database at build/deploy time, so the feature works
 *      offline and never depends on a third party being up.
 *   3. What does its label say? The nutrition (per 100 g and per the
 *      pack's own unit) and the allergens the pack declares.
 *
 * WHAT IT REFUSES TO DO: it never guesses a product from a number it does
 * not know, and it never claims a product is allergen-free when the label
 * simply said nothing.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { foodItems, foodNutrients, foodPortions, foodSources, packagedProducts } from "@/data/schema";
import { ALLERGENS_FA, matchUserAllergens, type Allergen } from "@/lib/allergens";
import {
  allergenWarningFa,
  buildNutritionLabel,
  normalizeBarcode,
  productAllergenConflicts,
  productAllergenLabelsFa,
  productAllergens,
  validateBarcode,
  type NutritionLabel,
} from "@/lib/barcode";
import type { PortionUnit } from "@/lib/health-engine";
import { getUserAllergies } from "./profile-service";

/** The answer of a lookup: either a product, or a plain reason it failed. */
export type BarcodeLookupResult =
  | { found: true; product: BarcodeProduct }
  | { found: false; reason: BarcodeLookupFailure; messageFa: string; barcode: string };

/** Why a lookup did not produce a product. */
export type BarcodeLookupFailure = "invalid-barcode" | "not-found";

/** The product, as the user sees it on the label. */
export interface BarcodeProduct {
  /** The barcode, normalized to digits only. */
  barcode: string;
  /** The brand on the pack. */
  brandFa: string | null;
  /** The product's own name on the pack. */
  productNameFa: string | null;
  /** The food's own name in the reference database. */
  nameFa: string;
  nameEn: string | null;
  /** The whole package's weight in grams. */
  packageSizeG: number | null;
  /** The nutrition label — per 100 g and per the pack's own unit. */
  label: NutritionLabel;
  /** The allergens the pack's label declares, in the shared vocabulary. */
  allergens: string[];
  /** The same allergens, in Persian. */
  allergensFa: string[];
  /** The allergens that conflict with the user's declared allergies. */
  allergenConflicts: string[];
  /** The conflict allergens, in Persian. */
  allergenConflictsFa: string[];
  /** The warning to show — always Persian, never a false reassurance. */
  allergenWarning: string;
  /** The food the product maps to — this is what gets logged. */
  foodId: string;
  /** The food's own unit for one pack («بسته», «بطری», …). */
  unit: PortionUnit;
  unitLabelFa: string;
  /** Where the product's data came from. */
  source: {
    key: string;
    nameFa: string;
    license: string | null;
    homepageUrl: string | null;
    attributionRequired: boolean;
  } | null;
}

/**
 * Look a barcode up in the application's own database.
 *
 * The barcode is validated FIRST: a malformed code must never reach the
 * database, and the user gets a precise reason instead of «not found».
 */
export async function lookupBarcode(
  rawBarcode: string,
  userAllergens: readonly string[] = [],
): Promise<BarcodeLookupResult> {
  const validation = validateBarcode(rawBarcode);
  if (!validation.valid) {
    return {
      found: false,
      reason: "invalid-barcode",
      messageFa: validation.messageFa ?? "بارکد معتبر نیست.",
      barcode: validation.digits,
    };
  }

  const barcode = validation.digits;
  const db = getDb();
  const [row] = await db
    .select()
    .from(packagedProducts)
    .where(eq(packagedProducts.barcode, barcode))
    .limit(1);

  if (!row) {
    return {
      found: false,
      reason: "not-found",
      messageFa:
        "این بارکد در پایگاه دادهٔ محصولات ما نیست. می‌توانید غذا را دستی وارد کنید یا نام محصول را جست‌وجو کنید.",
      barcode,
    };
  }

  const product = await buildBarcodeProduct(row, userAllergens);
  return { found: true, product };
}

/** Assemble the product's label from its row and the food it points at. */
async function buildBarcodeProduct(
  row: typeof packagedProducts.$inferSelect,
  userAllergens: readonly string[],
): Promise<BarcodeProduct> {
  const db = getDb();
  const [item, nutrientRows, portionRows, sourceRows] = await Promise.all([
    db.select().from(foodItems).where(eq(foodItems.id, row.foodItemId)).limit(1),
    db.select().from(foodNutrients).where(eq(foodNutrients.foodItemId, row.foodItemId)),
    db.select().from(foodPortions).where(eq(foodPortions.foodItemId, row.foodItemId)),
    row.sourceId
      ? db.select().from(foodSources).where(eq(foodSources.id, row.sourceId)).limit(1)
      : Promise.resolve([]),
  ]);

  const [food] = item;
  const nutrientMap = new Map(nutrientRows.map((n) => [n.nutrientKey, n.amountPer100g]));
  const per100g: Record<string, number> = {};
  for (const [key, value] of nutrientMap) per100g[key] = value;

  // The pack's own unit — the default portion of the food. This is what
  // «یک بسته» means for this product.
  const defaultPortion =
    portionRows.find((p) => p.isDefault) ?? portionRows[0] ?? null;
  const unit: PortionUnit = (defaultPortion?.unit as PortionUnit | undefined) ?? "piece";
  const unitLabelFa = defaultPortion?.labelFa ?? "بسته";
  const unitGrams =
    defaultPortion?.gramsPerUnit ?? row.packageSizeG ?? 100;

  const label = buildNutritionLabel({
    per100g,
    grams: unitGrams,
    unit,
    unitLabelFa,
  });

  const declared = parseAllergens(row.allergensJson);
  const allergens = productAllergens(declared);
  const conflicts = productAllergenConflicts(declared, userAllergens);

  const [source] = sourceRows;

  return {
    barcode: row.barcode,
    brandFa: row.brandFa,
    productNameFa: row.productNameFa,
    nameFa: food?.nameFa ?? row.productNameFa ?? "محصول",
    nameEn: food?.nameEn ?? null,
    packageSizeG: row.packageSizeG,
    label,
    allergens,
    allergensFa: productAllergenLabelsFa(declared),
    allergenConflicts: conflicts,
    allergenConflictsFa: conflicts.map((a) => ALLERGENS_FA[a as Allergen]),
    allergenWarning: allergenWarningFa({ declared, conflicts }),
    foodId: row.foodItemId,
    unit,
    unitLabelFa,
    source: source
      ? {
          key: source.key,
          nameFa: source.nameFa,
          license: source.license,
          homepageUrl: source.homepageUrl,
          attributionRequired: source.attributionRequired,
        }
      : null,
  };
}

/** Read the stored allergen list, tolerating a damaged row. */
function parseAllergens(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

/**
 * The allergens that would conflict with THIS user's profile.
 *
 * The user's own allergy entries are free text, so they are mapped onto the
 * shared vocabulary first — the same mapping the recipes use.
 */
export async function getUserBarcodeAllergens(userId: string): Promise<string[]> {
  return matchUserAllergens(await getUserAllergies(userId));
}

/** The products in the database — used by the admin/verification screens. */
export async function listPackagedProducts(limit = 50): Promise<
  Array<{
    id: string;
    barcode: string;
    brandFa: string | null;
    productNameFa: string | null;
    packageSizeG: number | null;
    allergens: string[];
    foodId: string;
  }>
> {
  const db = getDb();
  const rows = await db
    .select()
    .from(packagedProducts)
    .orderBy(packagedProducts.brandFa)
    .limit(Math.min(Math.max(limit, 1), 200));

  return rows.map((row) => ({
    id: row.id,
    barcode: row.barcode,
    brandFa: row.brandFa,
    productNameFa: row.productNameFa,
    packageSizeG: row.packageSizeG,
    allergens: parseAllergens(row.allergensJson),
    foodId: row.foodItemId,
  }));
}

/**
 * Search the packaged products by name or brand — the text path, for a user
 * who knows what they bought but not the barcode.
 */
export async function searchPackagedProducts(
  query: string,
  limit = 20,
): Promise<Array<{ barcode: string; brandFa: string | null; productNameFa: string | null; nameFa: string; packageSizeG: number | null; allergens: string[] }>> {
  const db = getDb();
  const key = query.trim().toLowerCase();
  if (!key) return [];

  const rows = await db
    .select({
      barcode: packagedProducts.barcode,
      brandFa: packagedProducts.brandFa,
      productNameFa: packagedProducts.productNameFa,
      packageSizeG: packagedProducts.packageSizeG,
      allergensJson: packagedProducts.allergensJson,
      nameFa: foodItems.nameFa,
    })
    .from(packagedProducts)
    .innerJoin(foodItems, eq(packagedProducts.foodItemId, foodItems.id))
    .limit(400);

  const needle = key.replace(/[\s‌]/g, "");
  const matches = rows.filter((row) => {
    const haystack = [row.brandFa, row.productNameFa, row.nameFa]
      .filter((v): v is string => typeof v === "string")
      .join(" ")
      .toLowerCase()
      .replace(/[\s‌]/g, "");
    return haystack.includes(needle);
  });

  return matches.slice(0, Math.min(Math.max(limit, 1), 50)).map((row) => ({
    barcode: row.barcode,
    brandFa: row.brandFa,
    productNameFa: row.productNameFa,
    nameFa: row.nameFa,
    packageSizeG: row.packageSizeG,
    allergens: parseAllergens(row.allergensJson),
  }));
}
