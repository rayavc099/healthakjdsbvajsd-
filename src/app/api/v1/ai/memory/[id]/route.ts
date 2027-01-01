/**
 * P4-T05 — one memory entry (ownership enforced).
 *
 *   PATCH  /api/v1/ai/memory/{id} → edit (a derived suggestion becomes
 *                                    the user's own memory once edited)
 *   DELETE /api/v1/ai/memory/{id} → delete
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { deleteMemoryEntry, isMemoryKind, updateMemoryEntry } from "@/server/ai-memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از حافظه باید وارد حساب شوید." }, { status: 401 });
  }
  const { id } = await params;

  const body = (await request.json().catch(() => null)) as {
    kind?: string;
    title?: string;
    content?: string | null;
  } | null;

  if (body?.kind !== undefined && !isMemoryKind(body.kind)) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", messageFa: "نوعِ حافظه نامعتبر است." },
      { status: 400 },
    );
  }

  const result = await updateMemoryEntry({
    userId: user.id,
    entryId: id,
    kind: body?.kind as never,
    title: body?.title,
    content: body?.content,
  });

  if (!result.ok) {
    return NextResponse.json({ code: result.code, messageFa: result.messageFa }, { status: result.code === "NOT_FOUND" ? 404 : 400 });
  }
  return NextResponse.json({ ok: true, entry: result.value });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از حافظه باید وارد حساب شوید." }, { status: 401 });
  }
  const { id } = await params;

  const result = await deleteMemoryEntry(user.id, id);
  if (!result.ok) {
    return NextResponse.json({ code: result.code, messageFa: result.messageFa }, { status: 404 });
  }
  return NextResponse.json({ ok: true, id: result.value.id });
}
