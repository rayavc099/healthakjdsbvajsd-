/**
 * P4-T10 — response validation is wired into generic text generation.
 *
 * Mocks the gateway so the model "returns" an unsafe answer, and asserts
 * that generateAssistantText sanitizes it before the ChatReply is built.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/ai-gateway", () => ({
  completeText: vi.fn(async () => ({
    ok: true,
    text: "وزن شما 72 کیلوگرم است و این بیماری را با قرص درمان می‌کنم.",
    requestId: "r-1",
    provider: "sim",
    model: "m",
    mode: "simulated" as const,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
    latencyMs: 0,
  })),
}));

import { generateAssistantText } from "./ai-text";

describe("P4-T10 — response guard wired into generation", () => {
  it("sanitizes a violating model answer before returning it", async () => {
    const reply = await generateAssistantText({
      userId: "user_guard",
      question: "وزنم از عکس چطوره؟",
    });
    // The raw model answer claimed an exact weight and gave medical advice;
    // the reply must NOT contain either as an affirmative claim.
    expect(reply.text).not.toContain("وزن شما 72");
    expect(reply.text).not.toContain("با قرص درمان");
    // Medical advice is a hard violation → replaced with the refusal.
    expect(reply.text).toContain("تشخیص پزشکی");
    expect(reply.label).toBe("پیشنهاد AI");
    expect(reply.toolsUsed).toEqual([]);
  });
});
