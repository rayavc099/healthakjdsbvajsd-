import { getCurrentUser } from "@/server/auth";
import { jsonError, readJsonBody } from "@/server/http";
import { getUserBarcodeAllergens, lookupBarcode } from "@/server/barcode-service";

/**
 * POST /api/v1/meals/barcode-lookup
 *
 * «ثبت با بارکد» (P2-T06) — the lookup half of the flow.
 *
 * The body carries the barcode the user scanned or typed. The answer is
 * the product's LABEL: the nutrition per 100 g and per the pack's own unit,
 * and the allergens the pack declares — plus the warning when one of them
 * is one of the user's own declared allergies.
 *
 * The lookup reads the application's OWN database. It never calls an
 * external API: the packaged products are seeded into the database, so the
 * feature works offline (spec 5.2 / 6.4).
 *
 * Nothing is logged here. Logging is a separate, explicit step — the user
 * first sees the label and confirms.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const body = await readJsonBody<{ barcode?: string }>(request);
  if (!body) return jsonError("VALIDATION_ERROR", "بدنه درخواست نامعتبر است.", 422);
  if (typeof body.barcode !== "string" || !body.barcode.trim()) {
    return jsonError("VALIDATION_ERROR", "بارکد را وارد کنید یا جلوی دوربین بگیرید.", 422);
  }

  const userAllergens = await getUserBarcodeAllergens(user.id);
  const result = await lookupBarcode(body.barcode, userAllergens);

  if (!result.found) {
    // A malformed barcode is the caller's mistake (422); a well-formed
    // barcode we do not know is a plain miss (404).
    const status = result.reason === "invalid-barcode" ? 422 : 404;
    const code = result.reason === "invalid-barcode" ? "INVALID_BARCODE" : "BARCODE_NOT_FOUND";
    return jsonError(code, result.messageFa, status, {
      barcode: result.barcode,
      reason: result.reason,
    });
  }

  return Response.json({ ok: true, product: result.product });
}
