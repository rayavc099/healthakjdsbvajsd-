"use client";

import { useState } from "react";
import { Card } from "@/components/ui";
import { formatFaNumber } from "@/lib/fa";
import styles from "../recipes.module.css";

export interface RecipeIngredientOption {
  foodItemId: string;
  nameFa: string;
  amountGrams: number;
}

/**
 * «مواد موجود» — the user ticks the ingredients they have at home and the
 * card says exactly what is still missing, with the gram amount of each.
 *
 * The tick list is the user's own kitchen note; it never changes the
 * recipe's nutrition, which the server always computes from the reference
 * database.
 */
export function AvailabilityPanel({
  ingredients,
}: {
  ingredients: RecipeIngredientOption[];
}) {
  const [have, setHave] = useState<string[]>([]);

  const missing = ingredients.filter((i) => !have.includes(i.foodItemId));

  function toggle(id: string) {
    setHave((current) =>
      current.includes(id) ? current.filter((f) => f !== id) : [...current, id],
    );
  }

  return (
    <Card soft>
      <p className={styles.hint}>
        موادی که در آشپزخانه دارید را تیک بزنید تا ببینید چه چیزی کم است.
      </p>
      <div className={styles.foodGrid}>
        {ingredients.map((ingredient) => (
          <label key={ingredient.foodItemId} className={styles.foodOption}>
            <input
              type="checkbox"
              checked={have.includes(ingredient.foodItemId)}
              onChange={() => toggle(ingredient.foodItemId)}
            />
            <span>{ingredient.nameFa}</span>
          </label>
        ))}
      </div>
      <p className={styles.availabilitySummary}>
        {missing.length === 0 && ingredients.length > 0 ? (
          <strong className={styles.okText}>همهٔ مواد موجود است — می‌توانید بپزید.</strong>
        ) : (
          <>
            <strong>{formatFaNumber(missing.length)}</strong> ماده کم است:{" "}
            {missing.map((m) => `${m.nameFa} (${formatFaNumber(m.amountGrams)} گرم)`).join("، ")}
          </>
        )}
      </p>
    </Card>
  );
}
