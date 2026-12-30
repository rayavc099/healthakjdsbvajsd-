import { describe, expect, it } from "vitest";
import { scoreFoodMatch } from "./food-service";

/**
 * Ranking rules for Persian food search (P1-T04).
 * These are pure functions — no DB needed — so the ranking contract is
 * locked down independently of the storage layer.
 */
const candidate = {
  id: "food_chelo_white",
  nameFa: "چلو سفید",
  nameEn: "Chelo (cooked white rice)",
  imageUrl: null,
  category: "iranian",
  preparationMethod: "cooked",
  verificationStatus: "estimated",
  ownerUserId: null,
  searchKey: "چلوسفید",
  nameKey: "چلوسفید",
};

describe("scoreFoodMatch (P1-T04 ranking)", () => {
  it("scores an exact normalized name above everything else", () => {
    const r = scoreFoodMatch("چلوسفید", candidate, []);
    expect(r.score).toBeGreaterThanOrEqual(100);
    expect(r.matchedByAlias).toBe(false);
  });

  it("scores a prefix higher than a substring", () => {
    const prefix = scoreFoodMatch("چلو", candidate, []);
    const substring = scoreFoodMatch("سفید", candidate, []);
    expect(prefix.score).toBeGreaterThan(substring.score);
  });

  it("matches an alias and reports which alias hit", () => {
    const r = scoreFoodMatch("پلوسفید", candidate, [
      { foodItemId: candidate.id, alias: "پلو سفید", searchKey: "پلوسفید" },
    ]);
    expect(r.score).toBeGreaterThan(0);
    expect(r.matchedByAlias).toBe(true);
    expect(r.matchedAlias).toBe("پلو سفید");
  });

  it("prefers an exact alias over a partial alias", () => {
    const aliases = [
      { foodItemId: candidate.id, alias: "چلو", searchKey: "چلو" },
      { foodItemId: candidate.id, alias: "پلو", searchKey: "پلو" },
    ];
    const exact = scoreFoodMatch("چلو", candidate, aliases);
    const partial = scoreFoodMatch("plo", candidate, aliases);
    expect(exact.score).toBeGreaterThan(partial.score);
  });

  it("returns no match for an unrelated query", () => {
    const r = scoreFoodMatch("سیب", candidate, []);
    expect(r.score).toBe(0);
    expect(r.matchedByAlias).toBe(false);
  });

  it("returns no match for an empty query", () => {
    expect(scoreFoodMatch("", candidate, []).score).toBe(0);
  });
});
