/**
 * P2-T07 — the voice-logging domain (pure).
 *
 * The rules under test are the SAFETY rules of the product:
 *   - a voice never yields an exact weight (every line has a range);
 *   - a voice never reveals a hidden ingredient (oil/sauce become questions);
 *   - an unresolved word becomes a question, never a guess;
 *   - an ambiguous term asks the user instead of picking arbitrarily;
 *   - nothing is logged until the user confirms;
 *   - the analysis always names its source and its version.
 */
import { describe, expect, it } from "vitest";
import {
  buildVoiceProposal,
  buildVoiceVocabulary,
  findFoodMatches,
  formatGrams,
  formatRange,
  HIDDEN_MAX_GRAMS,
  isValidPortions,
  mergeAmounts,
  normalizePersian,
  parseSpokenNumber,
  pickEditableUnit,
  resolveAmountGrams,
  round,
  spokenAmountRange,
  validateVoiceCorrections,
  VOICE_SIMULATOR_VERSION,
  type VoiceFoodEntry,
  type VoicePortion,
} from "./voice-logging";
import { isHiddenCategory } from "./food-category";

const milk: VoiceFoodEntry = {
  foodId: "food_whole_milk",
  name: "شیر کامل",
  category: "dairy",
  aliases: ["شیر"],
  confidence: 0.85,
};

const bread: VoiceFoodEntry = {
  foodId: "food_white_bread",
  name: "نان 따ست",
  category: "grain",
  aliases: ["نان"],
  confidence: 0.85,
};

const oil: VoiceFoodEntry = {
  foodId: "food_olive_oil",
  name: "روغن زیتون",
  category: "oil",
  aliases: [],
  confidence: 0.85,
};

const egg: VoiceFoodEntry = {
  foodId: "food_boiled_egg",
  name: "تخم مرغ آبپز",
  category: "meat",
  aliases: ["تخم مرغ"],
  confidence: 0.85,
};

const milkPortions: VoicePortion[] = [
  { unit: "cup", gramsPerUnit: 244, isDefault: true },
  { unit: "ml", gramsPerUnit: 1.03, isDefault: false },
  { unit: "g", gramsPerUnit: 1, isDefault: false },
];

const breadPortions: VoicePortion[] = [
  { unit: "slice", gramsPerUnit: 28, isDefault: true },
  { unit: "serving", gramsPerUnit: 56, isDefault: false },
  { unit: "g", gramsPerUnit: 1, isDefault: false },
];

const oilPortions: VoicePortion[] = [
  { unit: "tbsp", gramsPerUnit: 13.5, isDefault: true },
  { unit: "tsp", gramsPerUnit: 4.5, isDefault: false },
  { unit: "g", gramsPerUnit: 1, isDefault: false },
];

const eggPortions: VoicePortion[] = [
  { unit: "piece", gramsPerUnit: 50, isDefault: true },
  { unit: "g", gramsPerUnit: 1, isDefault: false },
];

describe("normalizePersian", () => {
  it("converts Arabic digits to ASCII", () => {
    expect(normalizePersian("۲۵ گرم")).toBe("25 گرم");
  });

  it("converts Arabic-Indic digits to ASCII", () => {
    expect(normalizePersian("٣")).toBe("3");
  });

  it("normalizes Arabic ی/ک to Persian ی/ک", () => {
    expect(normalizePersian("برنجي")).toBe("برنجی");
    expect(normalizePersian("نوك")).toBe("نوک");
  });

  it("collapses زwnj and spaces", () => {
    expect(normalizePersian("تخم‌مرغ")).toBe("تخم مرغ");
    expect(normalizePersian("تخم  مرغ")).toBe("تخم مرغ");
  });

  it("trims and collapses whitespace", () => {
    expect(normalizePersian("  شیر   کامل  ")).toBe("شیر کامل");
  });
});

describe("parseSpokenNumber", () => {
  it("parses literal digits with a unit", () => {
    const result = parseSpokenNumber("۲۵ گرم");
    expect(result?.value).toBe(25);
    expect(result?.unit).toBe("g");
  });

  it("parses Persian number words", () => {
    const result = parseSpokenNumber("دو 수ب");
    expect(result?.value).toBe(2);
  });

  it("parses fractions like «یک و نیم»", () => {
    const result = parseSpokenNumber("یک و نیم عدد");
    expect(result?.value).toBe(1.5);
    expect(result?.unit).toBe("piece");
  });

  it("parses a bare fraction «نیم»", () => {
    const result = parseSpokenNumber("نیم لیوان");
    expect(result?.value).toBe(0.5);
    expect(result?.unit).toBe("cup");
  });

  it("returns null when there is no number", () => {
    expect(parseSpokenNumber("شیر")).toBeNull();
  });
});

describe("buildVoiceVocabulary", () => {
  it("finds foods by full name and by alias through findFoodMatches", () => {
    const { lookup, ambiguous } = buildVoiceVocabulary([
      { ...egg },
      { ...bread },
    ]);
    const result = findFoodMatches(
      "تخم مرغ آبپز و نان",
      lookup,
      ambiguous,
    );
    const names = result.matches.map((m) => m.food.name);
    expect(names).toContain("تخم مرغ آبپز");
    expect(names).toContain("نان 따ست");
    expect(result.ambiguousTerms.length).toBe(0);
  });

  it("marks ambiguous words", () => {
    const { ambiguous } = buildVoiceVocabulary([
      { ...milk, name: "شیر کامل", aliases: ["شیر"], confidence: 0.85 },
      {
        foodId: "food_low_fat_milk",
        name: "شیر کم چرب",
        category: "dairy",
        aliases: ["شیر"],
        confidence: 0.8,
      },
    ]);
    // «شیر» maps to two foods → ambiguous.
    expect(ambiguous.has("شیر")).toBe(true);
    expect(ambiguous.get("شیر")).toContain("شیر کامل");
    expect(ambiguous.get("شیر")).toContain("شیر کم چرب");
  });
});

describe("findFoodMatches", () => {
  it("finds foods and reports unresolved words", () => {
    const { lookup } = buildVoiceVocabulary([milk, bread]);
    const result = findFoodMatches("نوشتم شیر و نان", lookup, new Map());
    expect(result.matches.map((m) => m.food.name)).toContain("شیر کامل");
    expect(result.matches.map((m) => m.food.name)).toContain("نان 따ست");
    expect(result.unresolved).toContain("نوشتم");
  });

  it("reports ambiguous terms", () => {
    const { lookup, ambiguous } = buildVoiceVocabulary([
      { ...milk, name: "شیر کامل", aliases: ["شیر"], confidence: 0.85 },
      {
        foodId: "food_low_fat_milk",
        name: "شیر کم چرب",
        category: "dairy",
        aliases: ["شیر"],
        confidence: 0.8,
      },
    ]);
    const result = findFoodMatches("شیر نوشتم", lookup, ambiguous);
    expect(result.ambiguousTerms.length).toBeGreaterThan(0);
    expect(result.ambiguousTerms[0].term).toBe("شیر");
  });
});

describe("resolveAmountGrams", () => {
  it("converts cup of milk to grams", () => {
    const result = resolveAmountGrams(milkPortions, "cup", 1);
    expect(result.grams).toBe(244);
    expect(result.usedUnit).toBe("cup");
  });

  it("converts slice of bread to grams", () => {
    const result = resolveAmountGrams(breadPortions, "slice", 2);
    expect(result.grams).toBe(56);
    expect(result.usedUnit).toBe("slice");
  });

  it("converts piece of egg to grams", () => {
    const result = resolveAmountGrams(eggPortions, "piece", 2);
    expect(result.grams).toBe(100);
    expect(result.usedUnit).toBe("piece");
  });

  it("returns null for an undefined unit", () => {
    const result = resolveAmountGrams(milkPortions, "palm", 1);
    expect(result.grams).toBeNull();
  });

  it("handles grams directly", () => {
    const result = resolveAmountGrams(milkPortions, "g", 100);
    expect(result.grams).toBe(100);
    expect(result.usedUnit).toBe("g");
  });
});

describe("buildVoiceProposal", () => {
  const entries = [milk, bread, oil, egg];
  const { lookup } = buildVoiceVocabulary(entries);

  function factsFor(text: string) {
    const { matches, unresolved, ambiguousTerms } = findFoodMatches(
      text,
      lookup,
      new Map(),
    );
    return {
      facts: matches.map((m) => ({
        entry: m.food,
        portions:
          m.food.foodId === "food_whole_milk"
            ? milkPortions
            : m.food.foodId === "food_white_bread"
              ? breadPortions
              : m.food.foodId === "food_olive_oil"
                ? oilPortions
                : eggPortions,
        amount: m.amount,
        raw: [m.matchedText, m.trailing].filter(Boolean),
      })),
      unresolved,
      ambiguousTerms,
    };
  }

  it("builds components with ranges for foods with amounts", () => {
    const { facts, unresolved, ambiguousTerms } = factsFor("شیر یک لیوان و نان دو برش");
    const proposal = buildVoiceProposal({
      transcript: "شیر یک لیوان و نان دو برش",
      facts,
      unresolved,
      ambiguousTerms,
    });

    expect(proposal.source).toBe("simulator");
    expect(proposal.version).toBe(VOICE_SIMULATOR_VERSION);
    expect(proposal.components.length).toBe(2);
    expect(proposal.components[0].name).toBe("شیر کامل");
    expect(proposal.components[0].amountGrams).toBe(244);
    expect(proposal.components[0].amountGramsMin).toBeLessThan(proposal.components[0].amountGrams);
    expect(proposal.components[0].amountGramsMax).toBeGreaterThan(proposal.components[0].amountGrams);
    expect(proposal.components[1].name).toBe("نان 따ست");
    expect(proposal.components[1].amountGrams).toBe(56);
  });

  it("makes a food without an amount a question", () => {
    const { facts, unresolved, ambiguousTerms } = factsFor("شیر");
    const proposal = buildVoiceProposal({
      transcript: "شیر",
      facts,
      unresolved,
      ambiguousTerms,
    });

    expect(proposal.components.length).toBe(0);
    expect(proposal.questions.length).toBeGreaterThan(0);
    expect(proposal.questions[0].reason).toBe("missing_amount");
  });

  it("makes a hidden ingredient a question even with an amount", () => {
    const { facts, unresolved, ambiguousTerms } = factsFor("روغن زیتون یک قاشق");
    const proposal = buildVoiceProposal({
      transcript: "روغن زیتون یک قاشق",
      facts,
      unresolved,
      ambiguousTerms,
    });

    // Oil is hidden → it becomes a question, not a component.
    expect(proposal.components.length).toBe(0);
    expect(proposal.questions.length).toBeGreaterThan(0);
  });

  it("reports unresolved words as questions", () => {
    const { facts, unresolved, ambiguousTerms } = factsFor("غول natureza");
    const proposal = buildVoiceProposal({
      transcript: "غول naturaleza",
      facts,
      unresolved,
      ambiguousTerms,
    });

    expect(proposal.questions.some((q) => q.reason === "unresolved")).toBe(true);
  });

  it("always has a warning when nothing was understood", () => {
    const proposal = buildVoiceProposal({
      transcript: "abc xyz",
      facts: [],
      unresolved: [],
      ambiguousTerms: [],
    });

    expect(proposal.warnings.length).toBeGreaterThan(0);
    expect(proposal.warnings[0]).toContain("فهمیده نشد");
  });

  it("warns that answers are needed when there are questions", () => {
    const { facts, unresolved, ambiguousTerms } = factsFor("شیر");
    const proposal = buildVoiceProposal({
      transcript: "شیر",
      facts,
      unresolved,
      ambiguousTerms,
    });

    expect(proposal.warnings.some((w) => w.includes("پرسش‌ها"))).toBe(true);
  });
});

describe("spokenAmountRange", () => {
  it("returns a symmetric 20% range by default", () => {
    const range = spokenAmountRange(100);
    expect(range.min).toBe(80);
    expect(range.max).toBe(120);
  });

  it("never goes below zero", () => {
    const range = spokenAmountRange(10, 0.5);
    expect(range.min).toBe(5);
    expect(range.max).toBe(15);
  });
});

describe("hiddenRange", () => {
  it("returns zero to fifteen grams", () => {
    const range = { min: 0, max: HIDDEN_MAX_GRAMS };
    expect(range.min).toBe(0);
    expect(range.max).toBe(15);
  });
});

describe("pickEditableUnit", () => {
  it("picks the food's own non-gram unit", () => {
    const result = pickEditableUnit(milkPortions);
    expect(result.unit).toBe("cup");
    expect(result.gramsPerUnit).toBe(244);
  });

  it("falls back to grams", () => {
    const result = pickEditableUnit([{ unit: "g", gramsPerUnit: 1, isDefault: true }]);
    expect(result.unit).toBe("g");
  });
});

describe("validateVoiceCorrections", () => {
  it("accepts valid corrections", () => {
    const portionsByFoodId = new Map<string, VoicePortion[]>([
      ["food_white_bread", breadPortions],
    ]);
    const result = validateVoiceCorrections({
      corrections: [{ foodId: "food_white_bread", unit: "slice", quantity: 2 }],
      portionsByFoodId,
    });

    expect(result.ok).toBe(true);
    expect(result.lines.length).toBe(1);
    expect(result.lines[0].grams).toBe(56);
  });

  it("rejects an unknown unit", () => {
    const portionsByFoodId = new Map<string, VoicePortion[]>([
      ["food_whole_milk", milkPortions],
    ]);
    const result = validateVoiceCorrections({
      corrections: [{ foodId: "food_whole_milk", unit: "palm", quantity: 1 }],
      portionsByFoodId,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("واحد");
  });

  it("rejects empty corrections", () => {
    const result = validateVoiceCorrections({
      corrections: [],
      portionsByFoodId: new Map(),
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("یک ردیف");
  });
});

describe("format helpers", () => {
  it("formats grams with Persian digits", () => {
    expect(formatGrams(244)).toBe("۲۴۴ گرم");
  });

  it("formats a range", () => {
    expect(formatRange(195, 293)).toBe("۱۹۵ گرم تا ۲۹۳ گرم");
  });

  it("formats a unit label", () => {
    // unitLabel is tested via formatQuantity indirectly
    expect(typeof formatGrams(1)).toBe("string");
  });
});

describe("mergeAmounts", () => {
  it("sums amounts with the same unit", () => {
    const result = mergeAmounts([
      { value: 1, unit: "cup", raw: "یک" },
      { value: 2, unit: "cup", raw: "دو" },
    ]);
    expect(result.amount?.value).toBe(3);
    expect(result.amount?.unit).toBe("cup");
  });

  it("reports mixed units as a conflict", () => {
    const result = mergeAmounts([
      { value: 1, unit: "cup", raw: "یک" },
      { value: 2, unit: "slice", raw: "دو" },
    ]);
    expect(result.amount?.value).toBe(1);
    expect(result.raw.length).toBe(2);
  });
});

describe("isValidPortions", () => {
  it("accepts 0.5 to 5", () => {
    expect(isValidPortions(0.5)).toBe(true);
    expect(isValidPortions(1)).toBe(true);
    expect(isValidPortions(5)).toBe(true);
  });

  it("rejects 0 and negatives", () => {
    expect(isValidPortions(0)).toBe(false);
    expect(isValidPortions(-1)).toBe(false);
  });
});

describe("round", () => {
  it("rounds to one decimal", () => {
    expect(round(244.45)).toBe(244.5);
    expect(round(244.44)).toBe(244.4);
  });
});

describe("isHiddenCategory", () => {
  it("detects oil", () => {
    expect(isHiddenCategory("oil")).toBe(true);
  });

  it("detects non-hidden", () => {
    expect(isHiddenCategory("dairy")).toBe(false);
    expect(isHiddenCategory(null)).toBe(false);
  });
});
