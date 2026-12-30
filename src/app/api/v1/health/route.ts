import { NextResponse } from "next/server";
import { brand } from "@/lib/brand";

/**
 * Liveness + skeleton info for /api/v1.
 * Health-calculation endpoints (BMI/BMR/...) arrive with the health engine in P0-T08/P1.
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      app: brand.nameLatin,
      version: "0.1.0",
      phase: "P0",
      timeUtc: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
