/**
 * P4-T08 — generic text generation for the assistant.
 *
 * A reusable, single entry point that turns a free-form Persian question
 * into a natural-language assistant answer through the gateway. It is the
 * "generic" counterpart to the deterministic tool router: when a question
 * does not map to a specific data tool, the assistant generates a
 * conversational answer instead of only a static capability list.
 *
 * Safety is preserved end to end:
 *   - the gateway injects the locked guardrail system prompt (spec 9.4)
 *     into every completion, so the model is told never to fabricate data;
 *   - the reply carries no data card and no tool, so a generated answer can
 *     never be mistaken for a computed result;
 *   - if the gateway fails, the P4-T07 error strategy turns it into one
 *     honest, safe reply.
 * The gateway also applies character smoothing to the generated text.
 */
import { completeText, type AiMessage } from "@/server/ai-gateway";
import { aiErrorReply, isAiErrorCode } from "@/lib/ai-errors";
import type { ChatReply } from "@/server/ai-chat";

export interface GenerateTextInput {
  userId: string;
  question: string;
  conversationId?: string | null;
  /** Optional extra context appended as a system note (e.g. recent data). */
  contextNotes?: string;
}

/**
 * Generate a natural-language Persian answer for a free-form question.
 * Returns a safe ChatReply whether the gateway succeeds or fails.
 */
export async function generateAssistantText(input: GenerateTextInput): Promise<ChatReply> {
  const messages: AiMessage[] = [];
  if (input.contextNotes) {
    messages.push({ role: "system", content: input.contextNotes });
  }
  messages.push({ role: "user", content: input.question });

  const result = await completeText({
    userId: input.userId,
    feature: "chat_generic",
    messages,
    conversationId: input.conversationId ?? null,
  });

  if (!result.ok) {
    // P4-T07 error strategy: never surface a raw gateway failure.
    return aiErrorReply(result.code ?? "AI_ERROR");
  }

  const text = result.text ?? "پاسخی برای این سؤال تولید نشد.";
  return {
    text,
    cards: [
      {
        type: "info",
        title: "پاسخ دستیار",
        noteFa: "این پاسخ از دستیار هوش مصنوعی تولید شده؛ برای داده‌های خاص خود، از کارت‌های داده معتبر یا ثبت دستی استفاده کنید.",
        source: null,
      },
    ],
    actions: [],
    label: "پیشنهاد AI",
    confidence: null,
    toolsUsed: [],
    sources: [],
  };
}

/** Whether a generated reply came from a real provider (not the simulator). */
export function isGeneratedFromProvider(reply: ChatReply): boolean {
  // The gateway marks simulated text with a «شبیه‌ساز» prefix; a real
  // provider answer is a plain natural-language sentence.
  return !reply.text.includes("شبیه‌ساز");
}

/** Re-export for callers that need the AI-error helper alongside generation. */
export { isAiErrorCode };
