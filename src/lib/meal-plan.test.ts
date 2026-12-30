/**
 * P2-T03 — the weekly Jalali meal plan (pure domain).
 *
 * The week maths is checked against the known anchors of the Persian
 * calendar (Nowruz and the week it starts on), and the totals and the swap
 * rules are checked against hand calculations.
 */
import { describe, expect, it } from "vitest";
import {
  buildWeekDraft,
  findSwapCandidates,
  formatJalaliDate,
  isoToJalali,
  isValidIsoDate,
  jalaliWeekDates,
  jalaliWeekStartIso,
  planAllergenConflicts,
  planTotals,
  slotAlreadyEaten,
  weekdayIndex,
  weekdayNameFa,
  type SwappableRecipe,
} from "./meal-plan";

/* --------------------------------------------------------------- the week */

describe("the Jalali week", () => {
  it("starts on Saturday and ends on Friday", () => {
    // 2026-12-26 is a Saturday; 2026-12-27 is a Sunday.
    expect(weekdayIndex("2026-12-26")).toBe(0);
    expect(weekdayIndex("2026-12-27")).toBe(1);
    expect(weekdayIndex("2026-12-25")).toBe(6);
    expect(weekdayNameFa("2026-12-26")).toBe("شنبه");
    expect(weekdayNameFa("2026-12-25")).toBe("جمعه");
  });

  it("finds the Saturday of the week a date falls in", () => {
    expect(jalaliWeekStartIso("2026-12-26")).toBe("2026-12-26");
    expect(jalaliWeekStartIso("2026-12-27")).toBe("2026-12-26");
    expect(jalaliWeekStartIso("2026-12-25")).toBe("2026-12-19");
    // The last day of a week belongs to the week that started six days earlier.
    expect(jalaliWeekStartIso("2026-12-19")).toBe("2026-12-19");
  });

  it("gives the seven days of the week, Saturday first", () => {
    const days = jalaliWeekDates("2026-12-27");
    expect(days).toHaveLength(7);
    expect(days[0]).toBe("2026-12-26");
    expect(days[6]).toBe("2027-01-01");
    expect(weekdayNameFa(days[0])).toBe("شنبه");
    expect(weekdayNameFa(days[6])).toBe("جمعه");
  });

  it("crosses a month boundary without a gap", () => {
    const days = jalaliWeekDates("2026-12-30");
    expect(days).toEqual([
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
  });

  it("converts an ISO date to the Jalali calendar", () => {
    // 2026-03-21 is 1 Farvardin 1405 (Nowruz).
    expect(isoToJalali("2026-03-21")).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(formatJalaliDate("2026-03-21")).toBe("1405/01/01");
    expect(isoToJalali("2026-12-27").jy).toBe(1405);
  });

  it("rejects a date that does not exist", () => {
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-12-01")).toBe(true);
    expect(() => jalaliWeekStartIso("2026-02-30")).toThrow(RangeError);
  });
});

/* -------------------------------------------------------------- the totals */

describe("planTotals", () => {
  const entry = (kcal: number, protein: number, servings = 1) => ({
    perServing: { kcal, proteinG: protein, carbsG: 10, fatG: 5, fiberG: 2 },
    servings,
  });

  it("adds the servings of every entry", () => {
    const result = planTotals([entry(400, 20), entry(600, 30, 2)]);
    expect(result.totals.kcal).toBe(1600);
    expect(result.totals.proteinG).toBe(80);
    expect(result.plannedEntries).toBe(2);
    expect(result.entriesWithoutNutrition).toBe(0);
  });

  it("counts an entry whose nutrition is unknown and adds nothing", () => {
    const result = planTotals([
      entry(400, 20),
      { ...entry(0, 0), hasNutrition: false },
    ]);
    expect(result.totals.kcal).toBe(400);
    expect(result.entriesWithoutNutrition).toBe(1);
  });

  it("treats a missing or broken serving count as one", () => {
    const result = planTotals([{ ...entry(400, 20), servings: 0 }]);
    expect(result.totals.kcal).toBe(400);
  });

  it("is zero for an empty plan", () => {
    const result = planTotals([]);
    expect(result.totals.kcal).toBe(0);
    expect(result.plannedEntries).toBe(0);
  });
});

/* ---------------------------------------------------------------- the swap */

interface TestRecipe extends SwappableRecipe {
  id: string;
  titleFa: string;
  perServing: { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG: number };
  allergens?: readonly string[];
  dietTags?: readonly string[];
  totalMinutes?: number | null;
}

const recipe = (
  id: string,
  kcal: number,
  extra: Partial<TestRecipe> = {},
): TestRecipe => ({
  id,
  titleFa: `رسپی ${id}`,
  perServing: { kcal, proteinG: 10, carbsG: 20, fatG: 5, fiberG: 3 },
  dietTags: ["vegetarian"],
  totalMinutes: 30,
  ...extra,
});

describe("findSwapCandidates", () => {
  it("offers the recipes of about the same energy", () => {
    const current = recipe("a", 400);
    const library = [current, recipe("b", 390), recipe("c", 410), recipe("d", 700)];
    const candidates = findSwapCandidates(current, library);
    expect(candidates.map((c) => c.recipe.id)).toEqual(["b", "c"]);
  });

  it("reports the energy difference and the ratio", () => {
    const current = recipe("a", 400);
    const candidates = findSwapCandidates(current, [current, recipe("b", 360)]);
    expect(candidates[0].kcalDiff).toBe(-40);
    expect(candidates[0].kcalRatio).toBeCloseTo(0.9, 6);
  });

  it("never offers a recipe with one of the user's allergens", () => {
    const current = recipe("a", 400);
    const library = [current, recipe("b", 400, { allergens: ["gluten"] })];
    expect(findSwapCandidates(current, library, { userAllergens: ["gluten"] })).toHaveLength(0);
    expect(findSwapCandidates(current, library, { userAllergens: ["dairy"] })).toHaveLength(1);
  });

  it("never offers the current recipe", () => {
    const current = recipe("a", 400);
    expect(findSwapCandidates(current, [current])).toHaveLength(0);
  });

  it("respects the tolerance window", () => {
    const current = recipe("a", 400);
    const library = [recipe("b", 300), recipe("c", 500)];
    expect(findSwapCandidates(current, library, { maxKcalRatio: 0.1 })).toHaveLength(0);
    expect(findSwapCandidates(current, library, { maxKcalRatio: 0.3 })).toHaveLength(2);
  });

  it("prefers the closest energy, then the shared diet tags", () => {
    const current = recipe("a", 400, { dietTags: ["vegan"] });
    const library = [
      recipe("b", 395, { dietTags: ["vegan"] }),
      recipe("c", 390, { dietTags: ["vegetarian"] }),
    ];
    const candidates = findSwapCandidates(current, library);
    expect(candidates[0].recipe.id).toBe("b");
  });

  it("ignores a recipe with no nutrition at all", () => {
    const current = recipe("a", 400);
    const library = [recipe("b", 0)];
    expect(findSwapCandidates(current, library)).toHaveLength(0);
  });
});

/* -------------------------------------------------------- the allergy check */

describe("planAllergenConflicts", () => {
  it("names every conflict of the plan", () => {
    const conflicts = planAllergenConflicts(
      [
        {
          plannedDate: "2026-12-26",
          recipeId: "r1",
          recipeTitleFa: "آش جو",
          allergens: ["gluten", "dairy"],
        },
        { plannedDate: "2026-12-27", recipeId: "r2", recipeTitleFa: "عدسی", allergens: [] },
      ],
      ["gluten", "soy"],
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].allergen).toBe("gluten");
    expect(conflicts[0].allergenFa).toBe("گلوتن");
    expect(conflicts[0].recipeId).toBe("r1");
  });

  it("finds nothing when the plan is clean", () => {
    expect(
      planAllergenConflicts(
        [{ plannedDate: "2026-12-26", recipeId: "r1", recipeTitleFa: "عدسی", allergens: ["gluten"] }],
        ["dairy"],
      ),
    ).toEqual([]);
  });
});

/* -------------------------------------------------------- the draft builder */

describe("buildWeekDraft", () => {
  const library = [
    recipe("a", 300, { totalMinutes: 20 }),
    recipe("b", 500, { totalMinutes: 40 }),
    recipe("c", 700, { totalMinutes: 60 }),
    recipe("d", 320, { totalMinutes: 25 }),
  ];

  it("fills every slot of every day", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["breakfast", "lunch", "dinner"] }, {
      dailyKcal: 2000,
    });
    expect(draft.entries).toHaveLength(21);
    expect(new Set(draft.entries.map((e) => e.plannedDate)).size).toBe(7);
  });

  it("never repeats a recipe inside one week when the library allows it", () => {
    const bigLibrary = Array.from({ length: 30 }, (_, i) =>
      recipe(`r${i}`, 250 + i * 20, { totalMinutes: 20 + i }),
    );
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(bigLibrary, { dates, slots: ["breakfast", "lunch", "dinner"] }, {
      dailyKcal: 2000,
    });
    const ids = draft.entries.map((e) => e.recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never uses the same recipe twice in one day while another is available", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["breakfast", "lunch", "dinner"] }, {
      dailyKcal: 2000,
    });
    for (const date of dates) {
      const ids = draft.entries.filter((e) => e.plannedDate === date).map((e) => e.recipe.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("picks the recipe closest to the slot's share of the daily energy", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["lunch"] }, { dailyKcal: 1400 });
    // 35% of 1400 = 490 kcal; the closest recipe is 500.
    expect(draft.entries[0].recipe.id).toBe("b");
  });

  it("never uses a recipe with one of the user's allergens", () => {
    const withAllergen = recipe("e", 400, { allergens: ["gluten"] });
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft([...library, withAllergen], { dates, slots: ["lunch"] }, {
      dailyKcal: 1400,
      userAllergens: ["gluten"],
    });
    expect(draft.entries.some((e) => e.recipe.id === "e")).toBe(false);
  });

  it("respects the time limit", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["lunch"] }, {
      dailyKcal: 1400,
      maxMinutes: 30,
    });
    expect(draft.entries.every((e) => (e.recipe.totalMinutes ?? 0) <= 30)).toBe(true);
  });

  it("respects the required diet tags", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["lunch"] }, {
      dailyKcal: 1400,
      requiredDietTags: ["vegan"],
    });
    // No recipe in this library is vegan, so nothing is planned.
    expect(draft.entries).toHaveLength(0);
    expect(draft.daysWithoutNutrition).toContain("2026-12-26");
  });

  it("is deterministic: the same inputs give the same draft", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const options = { dates, slots: ["breakfast", "lunch", "dinner"] };
    const constraints = { dailyKcal: 2000 };
    const first = buildWeekDraft(library, options, constraints);
    const second = buildWeekDraft(library, options, constraints);
    expect(first.entries.map((e) => e.recipe.id)).toEqual(
      second.entries.map((e) => e.recipe.id),
    );
  });

  it("works without a calorie target, without inventing one", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["lunch"] }, { dailyKcal: null });
    expect(draft.entries).toHaveLength(7);
    expect(draft.offTargetDays).toEqual([]);
  });

  it("reports a day that cannot reach the target", () => {
    const dates = jalaliWeekDates("2026-12-27");
    const draft = buildWeekDraft(library, { dates, slots: ["breakfast"] }, {
      dailyKcal: 2000,
      maxKcalRatio: 0.35,
    });
    // One breakfast cannot make up a 2000 kcal day.
    expect(draft.offTargetDays.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------- the flexible plan */

describe("slotAlreadyEaten", () => {
  it("knows the slot was already eaten", () => {
    expect(
      slotAlreadyEaten(
        { plannedDate: "2026-12-26", slot: "lunch" },
        [{ loggedDate: "2026-12-26", mealType: "lunch" }],
      ),
    ).toBe(true);
  });

  it("does not confuse another day or another slot", () => {
    expect(
      slotAlreadyEaten(
        { plannedDate: "2026-12-26", slot: "lunch" },
        [{ loggedDate: "2026-12-27", mealType: "lunch" }],
      ),
    ).toBe(false);
    expect(
      slotAlreadyEaten(
        { plannedDate: "2026-12-26", slot: "lunch" },
        [{ loggedDate: "2026-12-26", mealType: "dinner" }],
      ),
    ).toBe(false);
  });
});
