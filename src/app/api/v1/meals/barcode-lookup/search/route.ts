import { getCurrentUser } from "@/server/auth";
import { searchPackagedProducts } from "@/server/barcode-service";

/**
 * GET /api/v1/meals/barcode-lookup/search?q=
 *
 * The TEXT path of the packaged database: the user knows what they bought
 * but not the number under the barcode.
 *
 * The search reads the application's OWN database — the same rows the
 * barcode lookup reads — so a product found by name and a product found by
 * barcode are the same product, with the same label.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ code: "UNAUTHORIZED", messageFa: "وارد نشده‌ای." }, { status: 401 });

  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";
  const items = await searchPackagedProducts(query);
  return Response.json({ ok: true, count: items.length, items });
}
