/**
 * Food seed v1 aggregate + integrity validation (P1-T03).
 * validateFoodSeed() is run by the seed script before any insert and by
 * unit tests: counts, uniqueness, per-100g sanity (incl. Atwater energy
 * consistency), portion definitions and alias uniqueness after fa-normalization.
 */
import { normalizeFaText } from "../lib/fa";
import { BASE_FOODS } from "./food-seed-base";
import { IRANIAN_FOODS } from "./food-seed-iranian";
import type { SeedFood } from "./food-seed.types";

export const ALL_FOODS: SeedFood[] = [...IRANIAN_FOODS, ...BASE_FOODS];

export const ALLOWED_PREPARATIONS = new Set([
  "raw", "cooked", "boiled", "grilled", "fried", "baked", "steamed",
  "roasted", "mixed", "dried", "canned", "frozen", "fresh", "pressed", "popped",
]);

export const ALLOWED_CATEGORIES = new Set([
  "grain", "meat", "dairy", "legume", "vegetable", "fruit", "nut", "oil",
  "drink", "prepared", "restaurant", "iranian", "packaged", "supplement",
]);

const CORE_KEYS = ["kcal", "proteinG", "carbsG", "fatG", "fiberG"] as const;

export function validateFoodSeed(foods: SeedFood[]): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const aliasToFood = new Map<string, string>();

  for (const food of foods) {
    const at = `${food.id} (${food.nameFa})`;
    if (ids.has(food.id)) issues.push(`${at}: duplicate id`);
    ids.add(food.id);
    if (names.has(food.nameFa)) issues.push(`${at}: duplicate nameFa`);
    names.add(food.nameFa);

    if (!ALLOWED_CATEGORIES.has(food.category)) issues.push(`${at}: bad category ${food.category}`);
    if (!ALLOWED_PREPARATIONS.has(food.preparationMethod)) issues.push(`${at}: bad preparation ${food.preparationMethod}`);
    if (!food.nameFa.trim() || !food.nameEn.trim()) issues.push(`${at}: empty name`);

    for (const key of CORE_KEYS) {
      const v = food.nutrients[key];
      if (!Number.isFinite(v) || v < 0) issues.push(`${at}: nutrients.${key}=${v} invalid`);
    }
    const { kcal, proteinG, carbsG, fatG, fiberG, sugarG } = food.nutrients;
    // Atwater consistency: label energy vs 4P+4C+9F (fiber already inside carbs).
    const atwater = 4 * proteinG + 4 * carbsG + 9 * fatG;
    if (Math.abs(kcal - atwater) > Math.max(20, 0.2 * atwater)) {
      issues.push(`${at}: kcal=${kcal} inconsistent with Atwater=${atwater.toFixed(1)}`);
    }
    if (proteinG + carbsG + fatG > 102) issues.push(`${at}: P+C+F=${(proteinG + carbsG + fatG).toFixed(1)} > 102 per 100g`);
    if (fiberG > carbsG + 1) issues.push(`${at}: fiber ${fiberG} > carbs ${carbsG}`);
    if (sugarG !== undefined && sugarG > carbsG + 1) issues.push(`${at}: sugar ${sugarG} > carbs ${carbsG}`);

    if (food.portions.length === 0) issues.push(`${at}: no portions`);
    const units = new Set<string>();
    let defaults = 0;
    for (const p of food.portions) {
      if (units.has(p.unit)) issues.push(`${at}: duplicate portion unit ${p.unit}`);
      units.add(p.unit);
      if (p.isDefault) defaults += 1;
      const hasGrams = p.gramsPerUnit !== null && p.gramsPerUnit > 0;
      const hasMl = p.mlPerUnit !== null && p.mlPerUnit > 0;
      if (!hasGrams && !hasMl) issues.push(`${at}: portion ${p.unit} has neither grams nor ml`);
      if ((p.gramsPerUnit !== null && !(p.gramsPerUnit > 0)) || (p.mlPerUnit !== null && !(p.mlPerUnit > 0))) {
        issues.push(`${at}: portion ${p.unit} non-positive amount`);
      }
    }
    if (defaults !== 1) issues.push(`${at}: expected exactly 1 default portion, got ${defaults}`);

    for (const alias of food.aliases) {
      const norm = normalizeFaText(alias);
      if (!norm) { issues.push(`${at}: empty normalized alias`); continue; }
      const owner = aliasToFood.get(norm);
      if (owner && owner !== food.id) issues.push(`${at}: alias "${alias}" collides with ${owner}`);
      aliasToFood.set(norm, food.id);
    }
  }
  return issues;
}

export function foodSeedStats(foods: SeedFood[] = ALL_FOODS) {
  const byCategory = new Map<string, number>();
  for (const f of foods) byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + 1);
  return {
    total: foods.length,
    iranian:
      foods.filter((f) => f.sourceKey === "internal_ir").length,
    verified: foods.filter((f) => f.verificationStatus === "verified").length,
    estimated: foods.filter((f) => f.verificationStatus === "estimated").length,
    byCategory: Object.fromEntries([...byCategory.entries()].sort()),
  };
}
