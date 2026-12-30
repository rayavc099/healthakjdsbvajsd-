"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import {
  DIET_TAGS_FA,
  DIFFICULTY_FA,
  RECIPE_DIFFICULTIES,
  RECIPE_DIET_TAGS,
  type RecipeDifficulty,
  type RecipeDietTag,
} from "@/lib/recipe";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import styles from "./recipes.module.css";

export interface RecipeIngredientFood {
  id: string;
  nameFa: string;
}

interface SelectedFilters {
  dietTag: string;
  difficulty: string;
  maxMinutes: string;
  maxKcalPerServing: string;
  have: string[];
  maxMissing: string;
}

/**
 * The library filters (P2-T02): diet, difficulty, time, calories per serving
 * and «مواد موجود» — the foods the user says they have at home.
 *
 * The state lives in the URL, so the filtered library can be shared and the
 * page still works with the browser's back button.
 */
export function RecipeFilters({
  ingredientFoods,
  selected,
}: {
  ingredientFoods: RecipeIngredientFood[];
  selected: SelectedFilters;
}) {
  const router = useRouter();
  const [showIngredients, setShowIngredients] = useState(selected.have.length > 0);
  const [have, setHave] = useState<string[]>(selected.have);
  const [maxMissing, setMaxMissing] = useState(selected.maxMissing);
  const [dietTag, setDietTag] = useState(selected.dietTag);
  const [difficulty, setDifficulty] = useState(selected.difficulty);
  const [maxMinutes, setMaxMinutes] = useState(selected.maxMinutes);
  const [maxKcalPerServing, setMaxKcalPerServing] = useState(selected.maxKcalPerServing);

  const foodById = useMemo(
    () => new Map(ingredientFoods.map((f) => [f.id, f.nameFa])),
    [ingredientFoods],
  );

  function push(next: Partial<SelectedFilters>) {
    const params = new URLSearchParams();
    const merged = {
      dietTag: next.dietTag ?? dietTag,
      difficulty: next.difficulty ?? difficulty,
      maxMinutes: next.maxMinutes ?? maxMinutes,
      maxKcalPerServing: next.maxKcalPerServing ?? maxKcalPerServing,
      have: next.have ?? have,
      maxMissing: next.maxMissing ?? maxMissing,
    };
    if (merged.dietTag) params.set("dietTag", merged.dietTag);
    if (merged.difficulty) params.set("difficulty", merged.difficulty);
    if (merged.maxMinutes) params.set("maxMinutes", merged.maxMinutes);
    if (merged.maxKcalPerServing) params.set("maxKcalPerServing", merged.maxKcalPerServing);
    if (merged.have.length > 0) params.set("have", merged.have.join(","));
    if (merged.maxMissing.trim()) params.set("maxMissing", merged.maxMissing.trim());
    const query = params.toString();
    router.push(query ? `/recipes?${query}` : "/recipes");
  }

  function toggleFood(id: string) {
    const next = have.includes(id) ? have.filter((f) => f !== id) : [...have, id];
    setHave(next);
    push({ have: next });
  }

  function clearAll() {
    setHave([]);
    setMaxMissing("");
    setDietTag("");
    setDifficulty("");
    setMaxMinutes("");
    setMaxKcalPerServing("");
    router.push("/recipes");
  }

  const activeCount =
    (dietTag ? 1 : 0) +
    (difficulty ? 1 : 0) +
    (maxMinutes ? 1 : 0) +
    (maxKcalPerServing ? 1 : 0) +
    (have.length > 0 ? 1 : 0);

  return (
    <Card className={styles.filters}>
      <div className={styles.filterGrid}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>رژیم</span>
          <select
            className={styles.select}
            value={dietTag}
            onChange={(e) => {
              setDietTag(e.target.value);
              push({ dietTag: e.target.value });
            }}
          >
            <option value="">همه</option>
            {RECIPE_DIET_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {DIET_TAGS_FA[tag as RecipeDietTag]}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>سختی</span>
          <select
            className={styles.select}
            value={difficulty}
            onChange={(e) => {
              setDifficulty(e.target.value);
              push({ difficulty: e.target.value });
            }}
          >
            <option value="">همه</option>
            {RECIPE_DIFFICULTIES.map((level) => (
              <option key={level} value={level}>
                {DIFFICULTY_FA[level as RecipeDifficulty]}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>حداکثر زمان (دقیقه)</span>
          <input
            className={styles.input}
            type="number"
            min={0}
            inputMode="numeric"
            value={maxMinutes}
            placeholder="مثلاً ۳۰"
            onChange={(e) => setMaxMinutes(e.target.value)}
            onBlur={(e) => push({ maxMinutes: e.target.value })}
          />
        </label>

        <label className={styles.field}>
          <span className={styles.fieldLabel}>حداکثر کالری هر پرس</span>
          <input
            className={styles.input}
            type="number"
            min={0}
            inputMode="numeric"
            value={maxKcalPerServing}
            placeholder="مثلاً ۴۰۰"
            onChange={(e) => setMaxKcalPerServing(e.target.value)}
            onBlur={(e) => push({ maxKcalPerServing: e.target.value })}
          />
        </label>
      </div>

      <div className={styles.ingredientFilter}>
        <button
          type="button"
          className={styles.disclosure}
          onClick={() => setShowIngredients((v) => !v)}
          aria-expanded={showIngredients}
        >
          <span>
            «مواد موجود» — چه چیزهایی در آشپزخانه دارید؟
            {have.length > 0 ? (
              <strong className={styles.haveCount}> ({toFaDigits(have.length)} ماده)</strong>
            ) : null}
          </span>
          <span aria-hidden="true">{showIngredients ? "▲" : "▼"}</span>
        </button>

        {showIngredients ? (
          <>
            <div className={styles.foodGrid}>
              {ingredientFoods.map((food) => (
                <label key={food.id} className={styles.foodOption}>
                  <input
                    type="checkbox"
                    checked={have.includes(food.id)}
                    onChange={() => toggleFood(food.id)}
                  />
                  <span>{food.nameFa}</span>
                </label>
              ))}
            </div>
            <div className={styles.missingRow}>
              <label className={styles.missingField}>
                <span className={styles.fieldLabel}>
                  حداکثر مواد کم‌شده (۰ یعنی همه مواد موجود باشد)
                </span>
                <input
                  className={styles.input}
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={maxMissing}
                  onChange={(e) => setMaxMissing(e.target.value)}
                  onBlur={(e) => push({ maxMissing: e.target.value })}
                />
              </label>
              <p className={styles.hint}>
                {have.length === 0
                  ? "هیچ ماده‌ای انتخاب نشده؛ فیلتر مواد فعلاً خاموش است."
                  : `${formatFaNumber(have.length)} ماده انتخاب شده است.`}
              </p>
            </div>
          </>
        ) : null}
      </div>

      {activeCount > 0 ? (
        <Button variant="ghost" onClick={clearAll} className={styles.clearButton}>
          پاک کردن فیلترها
        </Button>
      ) : null}
    </Card>
  );
}
