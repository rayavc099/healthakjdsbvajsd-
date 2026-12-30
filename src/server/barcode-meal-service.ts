/**
 * The barcode-meal service (P2-T06 — «بارکد»).
 *
 * The logging half of the flow: the user scanned a barcode, saw the label,
 * and confirmed. Now the meal is written.
 *
 * Rules that must not be broken:
 *   - The meal is logged with `source: "barcode"`, so the user's history
 *     shows where the entry came from.
 *   - The NUTRITION is not carried over from the lookup. It is computed by
 *     the normal meal pipeline from `food_nutrients`, exactly like every
 *     other meal — the lookup only SHOWED the label.
 *   - The barcode is looked up AGAIN here, server-side. The client cannot
 *     post a food id for a barcode it never verified.
 *   - The amount is a number of PACKS. The pack's own weight comes from the
 *     food's own portion (spec 5.4 — units are per food, never global), so
 *     one pack of chips is one pack of chips.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { foodPortions, packagedProducts } from "@/data/schema";
import { validateBarcode } from "@/lib/barcode";
import { createMeal, type MealResult, type MealView } from "./meal-service";

/** The source recorded on a meal that was logged from a barcode. */
export const BARCODE_MEAL_SOURCE = "barcode";

export interface BarcodeCommitInput {
  barcode?: string | null;
  /** How many packs the user ate. Defaults to 1. */
  quantity?: number | null;
  mealType?: string;
  loggedAt?: string;
  notes?: string | null;
}

/**
 * Log a scanned product as a meal.
 *
 * The barcode is validated, then resolved against the packaged-product
 * database, and the meal is created through the normal pipeline.
 */
export async function commitBarcodeMeal(
  userId: string,
  input: BarcodeCommitInput,
): Promise<MealResult<MealView>> {
  const raw = typeof input.barcode === "string" ? input.barcode : "";
  const validation = validateBarcode(raw);
  if (!validation.valid) {
    return {
      ok: false,
      code: "INVALID_BARCODE",
      messageFa: validation.messageFa ?? "بارکد معتبر نیست.",
      details: [{ path: "barcode", messageFa: validation.messageFa ?? "بارکد معتبر نیست." }],
    };
  }

  const db = getDb();
  const product = await db
    .select()
    .from(packagedProducts)
    .where(eq(packagedProducts.barcode, validation.digits))
    .limit(1);

  const [row] = product;
  if (!row) {
    return {
      ok: false,
      code: "BARCODE_NOT_FOUND",
      messageFa:
        "این بارکد در پایگاه دادهٔ محصولات ما نیست. می‌توانید غذا را دستی وارد کنید یا نام محصول را جست‌وجو کنید.",
      details: [{ path: "barcode", messageFa: "محصولی با این بارکد پیدا نشد." }],
    };
  }

  // The pack's own unit — the food's default portion (spec 5.4).
  const portions = await db
    .select()
    .from(foodPortions)
    .where(eq(foodPortions.foodItemId, row.foodItemId));
  const defaultPortion = portions.find((p) => p.isDefault) ?? portions[0] ?? null;
  const unit = defaultPortion?.unit ?? "piece";
  const unitGrams = defaultPortion?.gramsPerUnit ?? row.packageSizeG ?? 100;

  const quantity = normalizeQuantity(input.quantity);

  const created = await createMeal(userId, {
    mealType: input.mealType,
    loggedAt: input.loggedAt,
    source: BARCODE_MEAL_SOURCE,
    notes: input.notes ?? null,
    items: [
      {
        foodItemId: row.foodItemId,
        quantity,
        unit,
        amountGrams: unitGrams * quantity,
      },
    ],
  });

  return created;
}

/**
 * How many packs the user ate.
 *
 * A pack count is a small whole number in practice — half a pack is not a
 * thing you scan — so the value is rounded and capped rather than accepted
 * as an arbitrary float.
 */
function normalizeQuantity(raw: number | null | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(Math.round(raw * 100) / 100, 20);
}
