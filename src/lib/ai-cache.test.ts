/**
 * P4-T05 — TTL cache tests for repeated AI replies.
 */
import { describe, expect, it } from "vitest";
import { AiReplyCache } from "./ai-cache";

describe("P4-T05 reply cache", () => {
  it("returns a stored value for the same user and key", () => {
    const cache = new AiReplyCache(1000);
    cache.set("u1", "q", { text: "answer" });
    expect(cache.get("u1", "q")).toEqual({ text: "answer" });
  });

  it("keeps users isolated", () => {
    const cache = new AiReplyCache(1000);
    cache.set("u1", "q", "one");
    expect(cache.get("u2", "q")).toBeUndefined();
  });

  it("expires entries after the TTL", async () => {
    const cache = new AiReplyCache(10);
    cache.set("u1", "q", "value");
    await new Promise((r) => setTimeout(r, 25));
    expect(cache.get("u1", "q")).toBeUndefined();
    expect(cache.size("u1")).toBe(0);
  });

  it("counts live entries per user", () => {
    const cache = new AiReplyCache(10_000);
    cache.set("u1", "a", 1);
    cache.set("u1", "b", 2);
    cache.set("u2", "c", 3);
    expect(cache.size("u1")).toBe(2);
    expect(cache.size("u2")).toBe(1);
  });

  it("clear removes one user's entries or everything", () => {
    const cache = new AiReplyCache(10_000);
    cache.set("u1", "a", 1);
    cache.set("u2", "b", 2);
    cache.clear("u1");
    expect(cache.size("u1")).toBe(0);
    expect(cache.size("u2")).toBe(1);
    cache.clear();
    expect(cache.size()).toBe(0);
  });
});
