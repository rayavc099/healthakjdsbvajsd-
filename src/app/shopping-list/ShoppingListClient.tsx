"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button, Card } from "@/components/ui";
import { formatFaNumber } from "@/lib/fa";
import { formatShoppingAmount } from "@/lib/shopping-list";
import styles from "./shopping-list.module.css";

interface ShoppingLine {
  foodItemId: string;
  nameFa: string;
  category: string;
  requiredGrams: number;
  pantryGrams: number;
  toBuyGrams: number;
  coveredByPantry: boolean;
  checked: boolean;
}

interface CategoryGroup {
  category: string;
  categoryFa: string;
  lines: ShoppingLine[];
  toBuyGrams: number;
  toBuyCount: number;
  checkedCount: number;
}

interface ShoppingList {
  startDate: string;
  endDate: string;
  categories: CategoryGroup[];
  lines: ShoppingLine[];
  summary: {
    totalLines: number;
    toBuyCount: number;
    checkedCount: number;
    coveredByPantryCount: number;
    toBuyGrams: number;
    categoryCount: number;
  };
  plannedRecipeCount: number;
  empty: boolean;
}

/**
 * The shopping list (P2-T04).
 *
 * Ticking a line and declaring what is at home are the only two actions;
 * both are the user's own notes and neither changes a recipe's nutrition.
 */
export function ShoppingListClient({ list }: { list: ShoppingList }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>(
    Object.fromEntries(list.lines.map((l) => [l.foodItemId, l.checked])),
  );

  async function toggle(line: ShoppingLine) {
    setBusy(true);
    const next = !checked[line.foodItemId];
    const response = await fetch("/api/v1/shopping-lists/checks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        startDate: list.startDate,
        foodItemId: line.foodItemId,
        checked: next,
      }),
    });
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.messageFa ?? "ثبت تیک انجام نشد.");
      return;
    }
    setError(null);
    setMessage(next ? `${line.nameFa} تیک خورد.` : `تیک ${line.nameFa} برداشته شد.`);
    setChecked((current) => ({ ...current, [line.foodItemId]: next }));
    router.refresh();
  }

  if (list.empty) {
    return (
      <Card soft className={styles.emptyCard}>
        <p className={styles.emptyTitle}>برای این هفته چیزی در برنامه نیست.</p>
        <p className={styles.emptyBody}>
          اول در «برنامهٔ هفته» وعده‌ها را بچینید، بعد فهرست خرید از همان ساخته می‌شود.
        </p>
        <Link href="/plans" className={styles.emptyLink}>
          رفتن به برنامهٔ هفته
        </Link>
      </Card>
    );
  }

  // The numbers are counted from the lines and the ticks on screen, so the
  // card answers the moment the user ticks a line — not one refresh later.
  const tickedCount = list.lines.filter((l) => checked[l.foodItemId] ?? l.checked).length;
  const remainingCount = list.lines.filter((l) => {
    const isChecked = checked[l.foodItemId] ?? l.checked;
    return !isChecked && l.toBuyGrams > 0;
  }).length;
  const remainingGrams = list.lines
    .filter((l) => !(checked[l.foodItemId] ?? l.checked))
    .reduce((sum, l) => sum + l.toBuyGrams, 0);

  return (
    <div className={styles.wrapper}>
      <Card className={styles.summaryCard}>
        <div className={styles.summaryRow}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>قلم فهرست</span>
            <strong className={styles.summaryValue}>{formatFaNumber(list.summary.totalLines)}</strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>خریدنی</span>
            <strong className={styles.summaryValue}>{formatFaNumber(remainingCount)}</strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>تیک‌خورده</span>
            <strong className={styles.summaryValue}>{formatFaNumber(tickedCount)}</strong>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>موجود در خانه</span>
            <strong className={styles.summaryValue}>
              {formatFaNumber(list.summary.coveredByPantryCount)}
            </strong>
          </div>
        </div>
        <p className={styles.hint}>
          از {formatFaNumber(list.plannedRecipeCount)} رسپیِ برنامهٔ این هفته ساخته شده ·{" "}
          {formatShoppingAmount(remainingGrams)} مانده که بخرید.
        </p>
      </Card>

      {message ? (
        <p className={styles.okMessage} role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className={styles.errorMessage} role="alert">
          {error}
        </p>
      ) : null}

      {list.categories.map((group) => {
        const groupChecked = group.lines.filter(
          (l) => checked[l.foodItemId] ?? l.checked,
        ).length;
        const groupRemainingGrams = group.lines
          .filter((l) => !(checked[l.foodItemId] ?? l.checked))
          .reduce((sum, l) => sum + l.toBuyGrams, 0);
        return (
        <Card key={group.category} className={styles.categoryCard}>
          <header className={styles.categoryHeader}>
            <h2 className={styles.categoryTitle}>{group.categoryFa}</h2>
            <span className={styles.categoryMeta}>
              {formatFaNumber(groupChecked)} از {formatFaNumber(group.lines.length)} تیک‌خورده
              {groupRemainingGrams > 0 ? ` · ${formatShoppingAmount(groupRemainingGrams)}` : ""}
            </span>
          </header>

          <ul className={styles.lines}>
            {group.lines.map((line) => {
              const isChecked = checked[line.foodItemId] ?? line.checked;
              return (
                <li key={line.foodItemId} className={styles.line}>
                  <label className={styles.lineLabel}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={busy}
                      onChange={() => toggle(line)}
                    />
                    <span className={isChecked ? styles.lineNameDone : styles.lineName}>
                      {line.nameFa}
                    </span>
                  </label>
                  <span className={styles.lineAmounts}>
                    {line.coveredByPantry ? (
                      <span className={styles.pantryBadge}>
                        در خانه دارید ({formatShoppingAmount(line.pantryGrams)})
                      </span>
                    ) : (
                      <>
                        <span className={styles.lineToBuy}>
                          {formatShoppingAmount(line.toBuyGrams)}
                        </span>
                        {line.pantryGrams > 0 ? (
                          <span className={styles.linePantry}>
                            از {formatShoppingAmount(line.pantryGrams)} موجود
                          </span>
                        ) : null}
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
        );
      })}

      <p className={styles.footnote}>
        فهرست خرید از برنامهٔ هفته ساخته می‌شود و «موجود در خانه» فقط یادداشت خودِ شماست — روی
        ارزش غذایی هیچ رسپی اثری ندارد.
      </p>
    </div>
  );
}
