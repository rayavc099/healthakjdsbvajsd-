import { getCurrentUser } from "@/server/auth";
import { exportUserData } from "@/server/settings-service";
import { jsonError } from "@/server/http";

/**
 * GET /api/v1/privacy/export — the user's data export (spec 15
 * «خروجی داده کاربر»): everything we hold about them, in one JSON file.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("UNAUTHORIZED", "وارد نشده‌ای.", 401);

  const data = await exportUserData(user.id);
  return new Response(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="health-data-export.json"',
      "Cache-Control": "no-store",
    },
  });
}
