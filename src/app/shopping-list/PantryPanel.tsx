"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { formatFaNumber, toFaDigits } from "@/lib/fa";
import { formatShoppingAmount } from "@/lib/shopping-list";
import styles from "./shopping-list.module.css";

export interface PantryItem {
  foodItemId: string;
  nameFa: string;
  category: string | null;
  amountGrams: number;
}

export interface PantryFoodOption {
  id: string;
  nameFa: string;
}

/**
 * «موجودی اعلامی کاربر» (P2-T04).
 *
 * The user writes down what is already in the kitchen; the shopping list
 * subtracts it. This is the user's own note — private, and it never changes
 * a recipe's nutrition.
 */
export function PantryPanel({
  items,
  options,
}: {
  items: PantryItem[];
  options: PantryFoodOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [foodItemId, setFoodItemId] = useState("");
  const [amount, setAmount] = useState("");

  async function add() {
    if (!foodItemId) {
      setError("اول یک غذا انتخاب کنید.");
      return;
    }
    const grams = Number(amount);
    if (!Number.isFinite(grams) || grams < 0) {
      setError("مقدار باید عددی صفر یا بیشتر باشد.");
      return;
    }
    setBusy(true);
    const response = await fetch("/api/v1/shopping-lists/pantry", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ foodItemId, amountGrams: grams }),
    });
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.messageFa ?? "ثبت موجودی انجام نشد.");
      return;
    }
    setError(null);
    setMessage("موجودی ثبت شد.");
    setFoodItemId("");
    setAmount("");
    router.refresh();
  }

  async function remove(foodItemId: string) {
    setBusy(true);
    const response = await fetch(
      `/api/v1/shopping-lists/pantry?foodItemId=${encodeURIComponent(foodItemId)}`,
      { method: "DELETE" },
    );
    setBusy(false);
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      setError(payload?.messageFa ?? "حذف موجودی انجام نشد.");
      return;
    }
    setError(null);
    setMessage("موجودی حذف شد.");
    router.refresh();
  }

  return (
    <Card className={styles.pantryCard}>
      <button
        type="button"
        className={styles.pantryToggle}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span>
          «موجود در خانه» — اعلام کنید چه چیزهایی دارید
          {items.length > 0 ? (
            <strong className={styles.pantryCount}> ({formatFaNumber(items.length)} قلم)</strong>
          ) : null}
        </span>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>

      {open ? (
        <div className={styles.pantryBody}>
          <p className={styles.hint}>
            هرچه اینجا بنویسید از فهرست خرید کم می‌شود. این فقط یادداشت خودِ شماست و روی ارزش
            غذایی هیچ رسپی اثری ندارد.
          </p>

          {items.length > 0 ? (
            <ul className={styles.pantryList}>
              {items.map((item) => (
                <li key={item.foodItemId} className={styles.pantryRow}>
                  <span className={styles.pantryName}>{item.nameFa}</span>
                  <span className={styles.pantryAmount}>
                    {formatShoppingAmount(item.amountGrams)}
                  </span>
                  <Button
                    variant="ghost"
                    className={styles.linkButton}
                    disabled={busy}
                    onClick={() => remove(item.foodItemId)}
                  >
                    حذف
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.hint}>هنوز چیزی اعلام نکرده‌اید.</p>
          )}

          <div className={styles.pantryForm}>
            <label className={styles.pantryField}>
              <span className={styles.pantryLabel}>غذا</span>
              <select
                className={styles.select}
                value={foodItemId}
                onChange={(e) => setFoodItemId(e.target.value)}
              >
                <option value="">انتخاب کنید</option>
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.nameFa}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.pantryField}>
              <span className={styles.pantryLabel}>مقدار (گرم)</span>
              <input
                className={styles.input}
                type="number"
                min={0}
                inputMode="numeric"
                value={amount}
                placeholder={toFaDigits("250")}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <Button variant="primary" onClick={add} disabled={busy || !foodItemId}>
              ثبت موجودی
            </Button>
          </div>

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
        </div>
      ) : null}
    </Card>
  );
}
