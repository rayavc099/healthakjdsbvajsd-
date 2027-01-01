/**
 * P4-T08/T09 — generic text generation for the assistant.
 *
 * A reusable, single entry point that turns a free-form Persian question
 * into a natural-language assistant answer through the gateway. It is the
 * "generic" counterpart to the deterministic tool router: when a question
 * does not map to a specific data tool, the assistant generates a
 * conversational answer instead of only a static capability list.
 *
 * P4-T09 adds two text capabilities on top of P4-T08:
 *   - multi-turn answers: the caller can pass the conversation's recent
 *     messages so the model answers follow-ups with context;
 *   - a warm, descriptive tone with light, friendly humour (without ever
 *     fabricating data or giving medical advice) via GENERIC_TEXT_STYLE_FA.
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
import { sanitizeAiText } from "@/lib/ai-response-guard";
import type { ChatReply } from "@/server/ai-chat";

/**
 * Tone/style guidance for generic generation. It is appended as an extra
 * system message ON TOP of the locked guardrail system prompt (which the
 * gateway always injects first). It sets a warm, descriptive, lightly
 * humorous tone while repeating the no-fabrication / no-medical-advice
 * boundaries so the style never undermines safety.
 */
export const GENERIC_TEXT_STYLE_FA =
  "اندازه صدا و لحن: پاسخ را گرم، توصیفی و روشن بنویس؛ در جای مناسب، لحنی ملایم و کمی طنین‌آمیز (طنز ملایم) داشته باش، اما هرگز از حد خارج نشو. " +
  "هرگز داده غذایی، کالری، وزن یا تحلیل پزشکی را جعل ن کن؛ اگر عددی لازم است، بگو که از داده‌های ثبت‌شده یا دیتابیس مرجع می‌آید و در غیر این صورت به کاربر راه‌های دستی را نشان ده. " +
  "به زبان فارسی روان و راست‌چین بنویس.";

/** How many prior turns of conversation context to include (P4-T09). */
const MAX_CONTEXT_TURNS = 6;

export interface GenerateTextInput {
  userId: string;
  question: string;
  conversationId?: string | null;
  /** Optional extra context appended as a system note (e.g. recent data). */
  contextNotes?: string;
  /** Prior conversation turns for multi-turn answers (P4-T09). */
  recentMessages?: AiMessage[];
}

/**
 * Build the multi-turn message list sent to the gateway: the style system
 * message, optional context notes, the recent conversation turns (capped),
 * and finally the new question.
 */
export function buildGenericMessages(input: GenerateTextInput): AiMessage[] {
  const messages: AiMessage[] = [{ role: "system", content: GENERIC_TEXT_STYLE_FA }];
  if (input.contextNotes) {
    messages.push({ role: "system", content: input.contextNotes });
  }
  const prior = (input.recentMessages ?? []).filter((m) => m.role !== "system").slice(-MAX_CONTEXT_TURNS);
  for (const m of prior) {
    messages.push({ role: m.role, content: m.content });
  }
  messages.push({ role: "user", content: input.question });
  return messages;
}

/**
 * Generate a natural-language Persian answer for a free-form question.
 * Returns a safe ChatReply whether the gateway succeeds or fails.
 */
export async function generateAssistantText(input: GenerateTextInput): Promise<ChatReply> {
  const messages = buildGenericMessages(input);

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

  // P4-T10: validate the generated answer against the safety rules and
  // sanitize any violation before it reaches the user.
  const rawText = result.text ?? "پاسخی برای این سؤال تولید نشد.";
  const text = sanitizeAiText(rawText);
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
