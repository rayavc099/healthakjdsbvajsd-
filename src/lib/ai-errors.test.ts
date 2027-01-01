/**
 * P4-T07 — the AI error strategy (graceful degradation on AI failure).
 *
 * Every failure code must map to one honest, safe reply: no data card, no
 * tool, no fabricated value, and a clear pointer to the manual path.
 */
import { describe, expect, it } from "vitest";
import {
  AI_ERROR_MESSAGES_FA,
  aiErrorMessageFa,
  aiErrorReply,
  isAiErrorCode,
} from "./ai-errors";

describe("P4-T07 AI error strategy", () => {
  it("maps every known code to a non-empty Persian message", () => {
    for (const [code, message] of Object.entries(AI_ERROR_MESSAGES_FA)) {
      expect(message.length).toBeGreaterThan(0);
      expect(aiErrorMessageFa(code)).toBe(message);
    }
  });

  it("formats HTTP provider codes with the status code", () => {
    expect(aiErrorMessageFa("AI_PROVIDER_HTTP_429")).toContain("429");
    expect(aiErrorMessageFa("AI_PROVIDER_HTTP_500")).toContain("500");
  });

  it("returns a generic provider message for unknown codes", () => {
    expect(aiErrorMessageFa("SOMETHING_WEIRD")).toContain("خطای Provider");
  });

  it("recognises AI-layer error codes", () => {
    expect(isAiErrorCode("AI_DISABLED")).toBe(true);
    expect(isAiErrorCode("AI_LIMIT_EXCEEDED")).toBe(true);
    expect(isAiErrorCode("AI_PROVIDER_TIMEOUT")).toBe(true);
    expect(isAiErrorCode("AI_PROVIDER_HTTP_503")).toBe(true);
    expect(isAiErrorCode("AI_ERROR")).toBe(true);
    expect(isAiErrorCode(undefined)).toBe(false);
    expect(isAiErrorCode(null)).toBe(false);
    expect(isAiErrorCode("NOT_AI")).toBe(false);
  });

  it("builds a graceful reply that never looks like a real answer", () => {
    for (const code of ["AI_PROVIDER_TIMEOUT", "AI_PROVIDER_UNREACHABLE", "AI_DISABLED", "AI_LIMIT_EXCEEDED"]) {
      const reply = aiErrorReply(code);
      expect(reply.label).toBe("پیشنهاد AI");
      expect(reply.toolsUsed).toEqual([]);
      expect(reply.sources).toEqual([]);
      expect(reply.actions).toEqual([]);
      expect(reply.confidence).toBeNull();
      // Only an info card — no data card, so no value can be mistaken for a result.
      expect(reply.cards).toHaveLength(1);
      expect(reply.cards[0].type).toBe("info");
      expect(reply.text.length).toBeGreaterThan(0);
      expect(reply.text).not.toMatch(/[\d]/);
    }
  });

  it("carries no data value, so a failure can never look like a result", () => {
    // HTTP codes legitimately include the status number in the message, but
    // the reply still exposes no data card and no tool result.
    const reply = aiErrorReply("AI_PROVIDER_HTTP_500");
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards[0].type).toBe("info");
    expect((reply.cards[0] as { value?: unknown }).value).toBeUndefined();
    expect(reply.toolsUsed).toEqual([]);
  });
});
