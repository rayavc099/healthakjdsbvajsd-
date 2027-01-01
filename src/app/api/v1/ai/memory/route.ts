/**
 * P4-T05 — the user's allowed AI memory (spec 9).
 *
 *   GET  /api/v1/ai/memory   → the user's entries + derived suggestions
 *   POST /api/v1/ai/memory   → add a manual entry (or accept a suggestion)
 *
 * Every row belongs to the caller; another user's entries are invisible.
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import {
  addMemoryEntry,
  deriveMemorySuggestions,
  isMemoryKind,
  listMemory,
} from "@/server/ai-memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از حافظه باید وارد حساب شوید." }, { status: 401 });
  }
  const entries = await listMemory(user.id);
  const suggestions = await deriveMemorySuggestions(user.id);
  return NextResponse.json({
    ok: true,
    entries,
    suggestions: suggestions.map((s) => ({
      kind: s.kind,
      kindLabelFa: s.kind,
      title: s.title,
      content: s.content,
      count: s.count,
    })),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از حافظه باید وارد حساب شوید." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    kind?: string;
    title?: string;
    content?: string | null;
  } | null;

  if (!body || !isMemoryKind(body.kind ?? "")) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", messageFa: "نوعِ حافظه نامعتبر است." },
      { status: 400 },
    );
  }

  const result = await addMemoryEntry({
    userId: user.id,
    kind: body.kind as never,
    title: body.title ?? "",
    content: body.content ?? null,
  });

  if (!result.ok) {
    return NextResponse.json({ code: result.code, messageFa: result.messageFa }, { status: 400 });
  }
  return NextResponse.json({ ok: true, entry: result.value }, { status: 201 });
}
