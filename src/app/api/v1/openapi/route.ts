import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

/** Serves the canonical contract file (docs/openapi.yaml) at GET /api/v1/openapi. */
export async function GET() {
  try {
    const yaml = await readFile(path.join(process.cwd(), "docs/openapi.yaml"), "utf-8");
    return new NextResponse(yaml, {
      headers: {
        "Content-Type": "application/yaml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch {
    return NextResponse.json(
      { code: "OPENAPI_UNAVAILABLE", messageFa: "قرارداد API در دسترس نیست" },
      { status: 500 },
    );
  }
}
