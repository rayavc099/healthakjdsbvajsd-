/**
 * P5-T04 — knowledge seed tests.
 *
 * The articles are reference content, so they get the same treatment as the
 * food/exercise seeds: validated before they are ever inserted.
 */
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_SEED, KNOWLEDGE_SEED_VERSION } from "./knowledge-seed-data";
import { KNOWLEDGE_CATEGORIES } from "./knowledge-seed.types";

describe("knowledge seed v1 (P5-T04)", () => {
  it("has at least 15 articles covering all six required topics", () => {
    expect(KNOWLEDGE_SEED.length).toBeGreaterThanOrEqual(15);
    const cats = new Set(KNOWLEDGE_SEED.map((a) => a.category));
    for (const c of KNOWLEDGE_CATEGORIES) {
      expect(cats.has(c), c).toBe(true);
    }
  });

  it("has unique slugs and stable sort orders", () => {
    const slugs = KNOWLEDGE_SEED.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(KNOWLEDGE_SEED.every((a) => a.sortOrder > 0)).toBe(true);
  });

  it("every article is complete: title, summary, body, read minutes", () => {
    for (const a of KNOWLEDGE_SEED) {
      expect(a.titleFa.trim().length).toBeGreaterThan(0);
      expect(a.summaryFa.trim().length).toBeGreaterThan(0);
      expect(a.bodyFa.trim().length).toBeGreaterThan(200);
      expect(a.readMinutes).toBeGreaterThanOrEqual(1);
      expect(a.readMinutes).toBeLessThanOrEqual(10);
    }
  });

  it("bodies are plain Farsi prose without markup placeholders", () => {
    for (const a of KNOWLEDGE_SEED) {
      expect(a.bodyFa).not.toMatch(/\{[^}]+\}/);
      expect(a.bodyFa).not.toContain("undefined");
      expect(a.bodyFa).not.toContain("null");
    }
  });

  it("is versioned", () => {
    expect(KNOWLEDGE_SEED_VERSION.startsWith("v")).toBe(true);
  });
});
