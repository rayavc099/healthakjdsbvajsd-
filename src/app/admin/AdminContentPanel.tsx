"use client";

/**
 * P6-T04 — admin content management panel: recipes (with computed
 * nutrition from mapped foods), exercises (with licensed media), and
 * workout plan templates. Every action goes through the RBAC-gated API
 * routes and is audited on the server.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";

interface RecipeRow {
  id: string;
  titleFa: string;
  titleEn: string | null;
  imageUrl: string | null;
  servings: number;
  status: string;
  sourceKind: string;
  verifiedBy: string | null;
  ingredientCount: number;
  stepCount: number;
  createdAt: string;
}

interface ExerciseRow {
  id: string;
  nameFa: string;
  nameEn: string | null;
  category: string;
  primaryMuscle: string;
  difficulty: string;
  status: string;
  verifiedBy: string | null;
  mediaCount: number;
  createdAt: string;
}

interface PlanRow {
  id: string;
  titleFa: string;
  goalType: string | null;
  level: string | null;
  isActive: boolean;
  exerciseCount: number;
  createdAt: string;
}

type RecipeDetail = Record<string, unknown> & {
  ingredients: Array<Record<string, unknown>>;
  steps: Array<Record<string, unknown>>;
  substitutes: Array<Record<string, unknown>>;
  nutrition: Record<string, number | boolean>;
};
type ExerciseDetail = Record<string, unknown> & { media: Array<Record<string, unknown>> };

export function AdminContentPanel({ permissions }: { permissions: string[] }) {
  const canRecipes = permissions.includes("recipes.edit");
  const canExercises = permissions.includes("exercises.edit");
  const [sub, setSub] = useState<"recipes" | "exercises">(canRecipes ? "recipes" : "exercises");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 6 }}>
        {canRecipes && (
          <button
            type="button"
            onClick={() => setSub("recipes")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: sub === "recipes" ? "var(--forest)" : "transparent",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            رسپی‌ها
          </button>
        )}
        {canExercises && (
          <button
            type="button"
            onClick={() => setSub("exercises")}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: sub === "exercises" ? "var(--forest)" : "transparent",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            حرکات و برنامه‌ها
          </button>
        )}
      </div>
      {sub === "recipes" && canRecipes && <RecipesSection />}
      {sub === "exercises" && canExercises && <ExercisesSection />}
    </div>
  );
}

/* ------------------------------------------------------------------ recipes */

const RECIPE_STATUS_FA: Record<string, string> = { draft: "چینش‌شده", published: "منتشرشده", archived: "بایگانی‌شده" };

function RecipesSection() {
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<RecipeDetail | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (statusFilter) params.set("status", statusFilter);
    const res = await fetch(`/api/v1/admin/recipes?${params.toString()}`);
    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "بارگذاری ناموفق.");
      return;
    }
    const body = await res.json();
    setRecipes(body.recipes);
    setTotal(body.total);
  }, [search, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function openDetail(id: string) {
    const res = await fetch(`/api/v1/admin/recipes/${id}`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) setDetail(body.recipe as RecipeDetail);
  }

  async function act(path: string, method: string, payload?: unknown) {
    setError(null);
    const res = await fetch(path, {
      method,
      headers: payload !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "عملیات ناموفق بود.");
      return;
    }
    await load();
    if (detail && path.includes(detail.id as string)) await openDetail(detail.id as string);
  }

  return (
    <>
      <Card>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            style={{ minWidth: 220, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
            placeholder="جستجوی رسپی…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">همه وضعیت‌ها</option>
            <option value="draft">چینش‌شده</option>
            <option value="published">منتشرشده</option>
            <option value="archived">بایگانی‌شده</option>
          </select>
          <Button onClick={load} disabled={loading}>{loading ? "در حال بارگذاری…" : "بارگذاری"}</Button>
          <span style={{ fontSize: 13, color: "var(--muted-foreground)" }}>تعداد کل: {total}</span>
        </div>
        {error && <div style={{ color: "var(--destructive)", marginTop: 8 }}>{error}</div>}
      </Card>

      {detail && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>جزئیات رسپی: {detail.titleFa as string}</h3>
            <Button variant="ghost" onClick={() => setDetail(null)}>بستن</Button>
          </div>
          <div style={{ fontSize: 13, display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <span>سِروینگ: {detail.servings as number}</span>
            <span>وضعیت: {RECIPE_STATUS_FA[detail.status as string] ?? (detail.status as string)}</span>
            <span>منبع: {detail.sourceKind as string}</span>
            {(detail.verifiedBy as string | null) && <span>تأییدشده توسط: {detail.verifiedBy as string}</span>}
          </div>
          {detail.nutrition && (
            <div style={{ fontSize: 13, marginBottom: 12, padding: 10, borderRadius: 8, background: "var(--muted)" }}>
              محاسبه خودکار از مواد (به ازای سِروینگ): {(detail.nutrition as Record<string, number>).kcalPerServing} kcal ·
              پروتئین {(detail.nutrition as Record<string, number>).proteinGPerServing} گرم ·
              کربوهیدرات {(detail.nutrition as Record<string, number>).carbsGPerServing} گرم ·
              چربی {(detail.nutrition as Record<string, number>).fatGPerServing} گرم
              {detail.nutrition.computedFromMappedFoods ? " (از غذاهای مرجع)" : " (هنوز غذای مرجع هم‌نشان نشده)"}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {detail.status !== "published" && (
              <Button
                onClick={() =>
                  act(`/api/v1/admin/recipes/${detail.id}/status`, "POST", { status: "published" }).then(() => {})
                }
              >
                انتشار
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() =>
                act(`/api/v1/admin/recipes/${detail.id}/status`, "POST", { status: "archived" }).then(() => {})
              }
            >
              بایگانی
            </Button>
            <Button
              variant="ghost"
              onClick={() => act(`/api/v1/admin/recipes/${detail.id}/verify`, "POST").then(() => {})}
            >
              تأیید متخصص
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr>
              <th style={th}>عنوان</th>
              <th style={th}>وضعیت</th>
              <th style={th}>تأیید</th>
              <th style={th}>مواد / مراحل</th>
              <th style={th}>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {recipes.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid var(--border)" }}>
                <td>
                  <div style={{ fontWeight: 600 }}>{r.titleFa}</div>
                  {r.titleEn && <div style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{r.titleEn}</div>}
                </td>
                <td>
                  {r.status === "published" ? <Chip tone="mint">منتشرشده</Chip> : r.status === "draft" ? <Chip tone="neutral">چینش‌شده</Chip> : <Chip tone="warm">بایگانی‌شده</Chip>}
                </td>
                <td>{r.verifiedBy ? "✅" : "—"}</td>
                <td style={{ fontSize: 12 }}>{r.ingredientCount} / {r.stepCount}</td>
                <td>
                  <Button onClick={() => openDetail(r.id)}>جزئیات</Button>
                </td>
              </tr>
            ))}
            {recipes.length === 0 && !loading && (
              <tr>
                <td colSpan={5} style={{ padding: 16, color: "var(--muted-foreground)" }}>رسپی‌ی یافت نشد.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- exercises */

function ExercisesSection() {
  const [exercises, setExercises] = useState<ExerciseRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ExerciseDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    const res = await fetch(`/api/v1/admin/exercises?${params.toString()}`);
    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "بارگذاری ناموفق.");
      return;
    }
    const body = await res.json();
    setExercises(body.exercises);
    const plansRes = await fetch("/api/v1/admin/workout-plans");
    if (plansRes.ok) {
      const plansBody = await plansRes.json();
      setPlans(plansBody.plans);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  async function openDetail(id: string) {
    setDetailError(null);
    const res = await fetch(`/api/v1/admin/exercises/${id}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setDetailError(body?.messageFa ?? "بارگذاری جزئیات ناموفق است.");
      return;
    }
    const body = await res.json();
    setDetail(body.exercise as ExerciseDetail);
  }

  async function act(path: string, method: string, payload?: unknown) {
    setError(null);
    const res = await fetch(path, {
      method,
      headers: payload !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "عملیات ناموفق بود.");
      return;
    }
    await load();
    if (detail && path.includes(detail.id as string)) await openDetail(detail.id as string);
  }

  return (
    <>
      <Card>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            style={{ minWidth: 220, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
            placeholder="جستجوی حرکت…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button onClick={load} disabled={loading}>{loading ? "در حال بارگذاری…" : "بارگذاری"}</Button>
        </div>
        {error && <div style={{ color: "var(--destructive)", marginTop: 8 }}>{error}</div>}
        {detailError && <div style={{ color: "var(--destructive)", marginTop: 8 }}>{detailError}</div>}
      </Card>

      {detail && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>جزئیات حرکت: {detail.nameFa as string}</h3>
            <Button variant="ghost" onClick={() => setDetail(null)}>بستن</Button>
          </div>
          <div style={{ fontSize: 13, display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <span>دسته: {detail.category as string}</span>
            <span>ماهور اصلی: {detail.primaryMuscle as string}</span>
            <span>سطح: {detail.difficulty as string}</span>
            {(detail.verifiedBy as string | null) && <span>تأییدشده توسط: {detail.verifiedBy as string}</span>}
          </div>
          <div style={{ fontSize: 13, marginBottom: 12 }}>
            رسانه‌ها ({(detail.media as unknown[]).length}):
            {(detail.media as Array<Record<string, unknown>>).length === 0 ? (
              <span style={{ color: "var(--muted-foreground)" }}> —</span>
            ) : (
              <ul style={{ margin: "4px 0 0" }}>
                {(detail.media as Array<Record<string, unknown>>).map((m, i) => (
                  <li key={i}>{m.mediaType as string} · {m.licenseNote as string}{m.licenseSource ? ` (${m.licenseSource as string})` : ""}</li>
                ))}
              </ul>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {detail.status !== "published" && (
              <Button onClick={() => act(`/api/v1/admin/exercises/${detail.id}/status`, "POST", { status: "published" }).then(() => {})}>
                انتشار
              </Button>
            )}
            <Button variant="ghost" onClick={() => act(`/api/v1/admin/exercises/${detail.id}/verify`, "POST").then(() => {})}>
              تأیید مربی
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <h3 style={{ margin: "0 0 8px" }}>حرکات</h3>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr>
              <th style={th}>نام حرکت</th>
              <th style={th}>دسته</th>
              <th style={th}>وضعیت</th>
              <th style={th}>تأیید</th>
              <th style={th}>رسانه</th>
              <th style={th}>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {exercises.map((x) => (
              <tr key={x.id} style={{ borderTop: "1px solid var(--border)" }}>
                <td>
                  <div style={{ fontWeight: 600 }}>{x.nameFa}</div>
                  {x.nameEn && <div style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{x.nameEn}</div>}
                </td>
                <td>{x.category}</td>
                <td>{x.status === "published" ? <Chip tone="mint">منتشرشده</Chip> : x.status === "draft" ? <Chip tone="neutral">چینش‌شده</Chip> : <Chip tone="warm">بایگانی‌شده</Chip>}</td>
                <td>{x.verifiedBy ? "✅" : "—"}</td>
                <td>{x.mediaCount}</td>
                <td><Button onClick={() => openDetail(x.id)}>جزئیات</Button></td>
              </tr>
            ))}
            {exercises.length === 0 && !loading && (
              <tr><td colSpan={6} style={{ padding: 16, color: "var(--muted-foreground)" }}>حرکتی یافت نشد.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 8px" }}>برنامه‌های تمرینی (template)</h3>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr>
              <th style={th}>عنوان</th>
              <th style={th}>هدف</th>
              <th style={th}>سطح</th>
              <th style={th}>وضعیت</th>
              <th style={th}>تعداد حرکت</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id} style={{ borderTop: "1px solid var(--border)" }}>
                <td style={{ fontWeight: 600 }}>{p.titleFa}</td>
                <td>{p.goalType ?? "—"}</td>
                <td>{p.level ?? "—"}</td>
                <td>{p.isActive ? <Chip tone="mint">فعال</Chip> : <Chip tone="neutral">غیرفعال</Chip>}</td>
                <td>{p.exerciseCount}</td>
              </tr>
            ))}
            {plans.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 16, color: "var(--muted-foreground)" }}>برنامه‌ای یافت نشد.</td></tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}

const th: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 10px",
  color: "var(--muted-foreground)",
  fontWeight: 600,
};
