/**
 * P4-T11 — analytical answers and smart suggestions for the assistant.
 *
 * Two text capabilities that draw on the user's REAL data (never invented):
 *
 *   - generateAnalyticalAnswer: explains the user's data in natural language
 *     (e.g. "why didn't my weight change this week?") — the model reasons
 *     over the assembled context, and the response guard (P4-T10) still
 *     applies.
 *   - generateSmartSuggestion: proposes a smart next step (e.g. "what should
 *     I eat for dinner?", "which workout today?") grounded in the user's
 *     goal, allergies and recent intake.
 *
 * Both reuse generateAssistantText (P4-T08/T09/T10): the data context is
 * injected as a system note, the locked guardrail system prompt is added by
 * the gateway, the multi-turn context and tone apply, and the response is
 * validated before it is shown. No data card is attached — the numbers live
 * in the context the model reasons over, not as a fabricated answer.
 */
import { getDb } from "@/data/db";
import { eq } from "drizzle-orm";
import { userProfiles } from "@/data/schema";
import { buildDashboard } from "@/server/dashboard-service";
import { generateAssistantText } from "@/server/ai-text";
import type { ChatReply } from "@/server/ai-chat";

export interface InsightInput {
  userId: string;
  question: string;
  conversationId?: string | null;
  recentMessages?: { role: "user" | "assistant" | "system"; content: string }[];
}

/**
 * Assemble the user's real data into a structured Persian context string:
 * goal, today's intake vs target, macros, water, allergies and preferences.
 * This is the data the analytical/suggestion answers reason over.
 */
export async function loadInsightContext(userId: string): Promise<string> {
  const db = getDb();
  const profileRows = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  const profile = profileRows[0];
  const dash = await buildDashboard(userId);

  const allergyList = profile?.allergiesJson
    ? (JSON.parse(profile.allergiesJson) as string[])
    : [];
  const preferenceList = profile?.foodPreferencesJson
    ? (JSON.parse(profile.foodPreferencesJson) as string[])
    : [];
  const restrictionList = profile?.dietaryRestrictionsJson
    ? (JSON.parse(profile.dietaryRestrictionsJson) as string[])
    : [];

  const lines: string[] = [
    `داده‌های کاربر (منبع معتبر، از دیتابیس واقعی):`,
    `- هدف: ${dash.goalKcal} کالری در روز (نوع: ${dash.bmr ? "محاسبه‌شده" : "تعیین‌شده"}).`,
    `- امروز: ${dash.consumedKcal} کالری مصرف کرده، ${dash.remainingKcal} کالری مانده از هدف.`,
    `- ماکروهای امروز: پروتئین ${dash.consumedMacros.proteinG} گرم، کربوهیدرات ${dash.consumedMacros.carbsG} گرم، چربی ${dash.consumedMacros.fatG} گرم.`,
    `- هدف ماکرو: پروتئین ${dash.macrosTarget.proteinG} گرم، کربوهیدرات ${dash.macrosTarget.carbsG} گرم، چربی ${dash.macrosTarget.fatG} گرم.`,
    `- آب: ${dash.water.consumedMl} از ${dash.water.goalMl} میلی‌لیتر.`,
    `- وعده‌های امروز: ${dash.mealCount} وعده.`,
  ];
  if (allergyList.length) lines.push(`- آلرژی‌ها: ${allergyList.join("، ")}.`);
  if (preferenceList.length) lines.push(`- ترجیحات غذایی: ${preferenceList.join("، ")}.`);
  if (restrictionList.length) lines.push(`- محدودیت‌های رژیمی: ${restrictionList.join("، ")}.`);
  return lines.join("\n");
}

/**
 * Generate an analytical answer: explain the user's real data in natural
 * language. The context is injected as a system note so the model reasons
 * over actual numbers, never invented ones.
 */
export async function generateAnalyticalAnswer(input: InsightInput): Promise<ChatReply> {
  const context = await loadInsightContext(input.userId);
  return generateAssistantText({
    userId: input.userId,
    question: input.question,
    conversationId: input.conversationId ?? null,
    contextNotes: context,
    recentMessages: input.recentMessages,
  });
}

/**
 * Generate a smart suggestion grounded in the user's goal, allergies and
 * recent intake (e.g. what to eat for dinner, which workout today).
 */
export async function generateSmartSuggestion(input: InsightInput): Promise<ChatReply> {
  const context = await loadInsightContext(input.userId);
  return generateAssistantText({
    userId: input.userId,
    question: input.question,
    conversationId: input.conversationId ?? null,
    contextNotes: `پیشنهاد هوشمند مبتنی بر داده‌های کاربر:\n${context}`,
    recentMessages: input.recentMessages,
  });
}
