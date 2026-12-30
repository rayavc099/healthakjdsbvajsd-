import { notFound } from "next/navigation";
import Link from "next/link";
import { BottomNav, Card, Chip, ScreenHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/auth";
import { getFoodDetail } from "@/server/food-service";
import {
  categoryLabelFa,
  nutrientLabelFa,
  preparationLabelFa,
  unitLabelFa,
  verificationHintFa,
  verificationLabelFa,
} from "@/lib/food-labels";
import { formatFaDateJalali, toFaDigits } from "@/lib/fa";
import { AddToMeal } from "../../AddToMeal";
import { FoodDetailClient } from "./FoodDetailClient";
import styles from "../../nutrition.module.css";

/**
 * Food detail page (P1-T04): per-100 g nutrients, per-food units, source and
 * credibility, plus the unit the user picked.
 */
export default async function FoodDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) notFound();

  const { id } = await params;
  const food = await getFoodDetail(id, user.id);
  if (!food) notFound();

  const nutrients: Array<{ key: string; value: number | null; unit: string }> = [
    { key: "energy_kcal", value: food.per100g.kcal, unit: "کیلوکالری" },
    { key: "protein_g", value: food.per100g.proteinG, unit: "گرم" },
    { key: "carbs_g", value: food.per100g.carbsG, unit: "گرم" },
    { key: "fat_g", value: food.per100g.fatG, unit: "گرم" },
    { key: "fiber_g", value: food.per100g.fiberG, unit: "گرم" },
    { key: "sugar_g", value: food.per100g.sugarG, unit: "گرم" },
    { key: "saturated_fat_g", value: food.per100g.saturatedFatG, unit: "گرم" },
    { key: "sodium_mg", value: food.per100g.sodiumMg, unit: "میلی‌گرم" },
    { key: "potassium_mg", value: food.per100g.potassiumMg, unit: "میلی‌گرم" },
    { key: "calcium_mg", value: food.per100g.calciumMg, unit: "میلی‌گرم" },
    { key: "iron_mg", value: food.per100g.ironMg, unit: "میلی‌گرم" },
    { key: "vitamin_c_mg", value: food.per100g.vitaminCMg, unit: "میلی‌گرم" },
  ].filter((n) => n.value !== null);

  return (
    <>
      <ScreenHeader title={food.nameFa} subtitle={food.nameEn ?? undefined}>
        <Link className={styles.backLink} href="/nutrition">
          بازگشت
        </Link>
      </ScreenHeader>

      <main className={styles.detailMain}>
        <div className={styles.detailChips}>
          <Chip tone="neutral">{categoryLabelFa(food.category)}</Chip>
          <Chip tone="neutral">{preparationLabelFa(food.preparationMethod)}</Chip>
          <Chip tone={food.verificationStatus === "verified" ? "mint" : "warm"}>
            {verificationLabelFa(food.verificationStatus)}
          </Chip>
          {food.isUserOwned ? <Chip tone="water">غذای شخصی شما</Chip> : null}
        </div>

        <p className={styles.verificationHint}>{verificationHintFa(food.verificationStatus)}</p>

        <Card className={styles.sourceCard}>
          <h2 className={styles.sectionTitle}>منبع داده</h2>
          {food.source ? (
            <dl className={styles.sourceList}>
              <div className={styles.sourceRow}>
                <dt>منبع</dt>
                <dd>{food.source.nameFa}</dd>
              </div>
              {food.source.license ? (
                <div className={styles.sourceRow}>
                  <dt>پروانه</dt>
                  <dd>{food.source.license}</dd>
                </div>
              ) : null}
              {food.sourceVersion ? (
                <div className={styles.sourceRow}>
                  <dt>نسخه داده</dt>
                  <dd>{food.sourceVersion}</dd>
                </div>
              ) : null}
              {food.source.homepageUrl ? (
                <div className={styles.sourceRow}>
                  <dt>نشانی</dt>
                  <dd>{food.source.homepageUrl}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <p className={styles.muted}>برای این غذا منبعی ثبت نشده است.</p>
          )}
        </Card>

        <Card className={styles.nutrientCard}>
          <h2 className={styles.sectionTitle}>مواد مغذی در ۱۰۰ گرم</h2>
          <ul className={styles.nutrientList}>
            {nutrients.map((n) => (
              <li key={n.key} className={styles.nutrientRow}>
                <span className={styles.nutrientName}>{nutrientLabelFa(n.key)}</span>
                <span className={styles.nutrientValue}>
                  {toFaDigits(Number(n.value!.toFixed(1)))} {n.unit}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className={styles.portionsCard}>
          <h2 className={styles.sectionTitle}>واحدهای این غذا</h2>
          <ul className={styles.portionsList}>
            {food.portions.map((p) => (
              <li key={p.unit} className={styles.portionRow}>
                <span>
                  {p.labelFa} ({unitLabelFa(p.unit)})
                </span>
                <span className={styles.portionValue}>
                  {p.gramsPerUnit ? `${toFaDigits(p.gramsPerUnit)} گرم` : "—"}
                  {p.isDefault ? <Chip tone="mint">پیش‌فرض</Chip> : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <FoodDetailClient
          foodId={food.id}
          portions={food.portions}
          per100g={{
            kcal: food.per100g.kcal,
            proteinG: food.per100g.proteinG,
            carbsG: food.per100g.carbsG,
            fatG: food.per100g.fatG,
            fiberG: food.per100g.fiberG,
          }}
          initialUnit={food.userPreferredUnit}
        />

        <AddToMeal
          foodId={food.id}
          foodName={food.nameFa}
          portions={food.portions.map((p) => ({
            unit: p.unit,
            labelFa: p.labelFa,
            gramsPerUnit: p.gramsPerUnit,
            isDefault: p.isDefault,
          }))}
          preferredUnit={food.userPreferredUnit}
        />

        {food.aliases.length > 0 ? (
          <Card className={styles.aliasCard}>
            <h2 className={styles.sectionTitle}>نام‌های دیگر</h2>
            <div className={styles.detailChips}>
              {food.aliases.map((a) => (
                <Chip key={a} tone="neutral">
                  {a}
                </Chip>
              ))}
            </div>
          </Card>
        ) : null}

        <p className={styles.updatedNote}>
          آخرین به‌روزرسانی داده: {formatFaDateJalali(new Date())}
        </p>
      </main>

      <BottomNav active="nutrition" />
    </>
  );
}
