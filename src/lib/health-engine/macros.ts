import type { GoalType } from "./types";
import { assertPositive } from "./bmi";

/**
 * Macro targets (spec 4.6). v0 assumptions, versioned, pending dietitian review (D-09):
 * - Protein: g/kg by goal (lose/muscle 1.8, gain 1.6, maintain 1.4)
 * - Fat: 25% of goal kcal
 * - Fiber: 14 g per 1000 kcal
 * - Carbs: remainder of kcal
 * Advanced micronutrient targets depend on age/conditions and are NOT hard-coded here yet.
 */
interface MacroTargets {
  proteinG: number;
  fatG: number;
  fiberG: number;
  carbsG: number;
}

const PROTEIN_PER_KG: Record<GoalType, number> = {
  lose: 1.8,
  muscle: 1.8,
  gain: 1.6,
  maintain: 1.4,
};

const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;

export function calculateMacroTargets(
  goalKcal: number,
  weightKg: number,
  goal: GoalType,
): MacroTargets {
  assertPositive(goalKcal, "goalKcal");
  assertPositive(weightKg, "weightKg");
  const proteinG = PROTEIN_PER_KG[goal] * weightKg;
  const fatG = (goalKcal * 0.25) / KCAL_PER_G.fat;
  const fiberG = (goalKcal / 1000) * 14;
  const remainingKcal = goalKcal - proteinG * KCAL_PER_G.protein - fatG * KCAL_PER_G.fat;
  const carbsG = Math.max(0, remainingKcal / KCAL_PER_G.carbs);
  return { proteinG, fatG, fiberG, carbsG };
}
