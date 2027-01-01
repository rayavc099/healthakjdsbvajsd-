/**
 * P4-T03 — Persian chat assistant API.
 *
 * POST /api/v1/ai/chat        — one chat turn
 *   auth: user
 *   body: { conversationId?, message, imageBase64?, mimeType? }
 *   200: AiChatResponse { conversationId, replyFa, confidence, toolsUsed, cards,
 *                         actions, sources, label, history }
 *   400 unknown conversation / 401 / 429 AI budget / 503 kill switch
 * GET /api/v1/ai/chat?conversationId=… — conversation history (owner only)
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth";
import { handleChat, getChatHistory } from "@/server/ai-chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractImage(base64: string): { base64: string; mimeType: string } {
  const trimmed = base64.trim();
  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: "image/jpeg", base64: trimmed };
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از دستیار باید وارد حساب شوید." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    conversationId?: string;
    message?: string;
    imageBase64?: string;
    mimeType?: string;
  } | null;

  if (!body || typeof body.message !== "string" && !body.imageBase64) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", messageFa: "متن سؤال را بنویسید یا یک عکس بفرستید." },
      { status: 400 },
    );
  }

  let imageBase64: string | null = null;
  let mimeType: string | null = null;
  if (typeof body.imageBase64 === "string" && body.imageBase64.trim()) {
    const image = extractImage(body.imageBase64);
    imageBase64 = image.base64;
    mimeType = body.mimeType ?? image.mimeType;
  }

  const result = await handleChat({
    userId: user.id,
    message: typeof body.message === "string" ? body.message : "",
    conversationId: body.conversationId,
    imageBase64,
    mimeType,
  });

  if (!result.ok) {
    const status = result.code === "AI_DISABLED" ? 503 : result.code === "AI_LIMIT_EXCEEDED" ? 429 : 400;
    return NextResponse.json({ code: result.code, messageFa: result.messageFa }, { status });
  }

  const reply = result.reply!;
  return NextResponse.json({
    conversationId: result.conversationId,
    replyFa: reply.text,
    confidence: reply.confidence,
    toolsUsed: reply.toolsUsed,
    cards: reply.cards,
    actions: reply.actions,
    sources: reply.sources,
    label: reply.label,
  });
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ code: "UNAUTHORIZED", messageFa: "برای استفاده از دستیار باید وارد حساب شوید." }, { status: 401 });
  }

  const conversationId = new URL(request.url).searchParams.get("conversationId");
  if (!conversationId) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", messageFa: "conversationId الزامی است." },
      { status: 400 },
    );
  }

  const result = await getChatHistory(user.id, conversationId);
  if (!result.ok) {
    return NextResponse.json({ code: result.code, messageFa: result.messageFa }, { status: 404 });
  }
  return NextResponse.json(result.history);
}
