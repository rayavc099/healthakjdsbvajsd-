"use client";

/**
 * P7-T01 — admin subscription plan management panel.
 *
 * Plan CRUD (Free/Premium/Pro), admin-editable limits (photo analyses/day,
 * AI requests/day, meal/workout plans/month, recipe access, advanced
 * reports, shopping list, data export) and monthly/yearly pricing. Every
 * action goes through the RBAC-gated API routes.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface PlanRow {
  id: string;
  key: string;
  nameFa: string;
  priceMonthlyToman: number | null;
  priceYearlyToman: number | null;
  limitsJson: Record<string, unknown>;
  sortOrder: number;
  isActive: boolean;
}

interface LimitForm {
  photoAnalysesPerDay: string;
  aiRequestsPerDay: string;
  mealPlansPerMonth: string;
  workoutPlansPerMonth: string;
  recipesAccess: string;
  advancedReports: string;
  shoppingList: string;
  dataExport: string;
}

const EMPTY_FORM: LimitForm = {
  photoAnalysesPerDay: "0",
  aiRequestsPerDay: "0",
  mealPlansPerMonth: "0",
  workoutPlansPerMonth: "0",
  recipesAccess: "none",
  advancedReports: "false",
  shoppingList: "false",
  dataExport: "false",
};

function inline(overrides: Partial<React.CSSProperties> = {}): React.CSSProperties {
  return {
    border: "1px solid var(--border, #d9e2d3)",
    borderRadius: 8,
    padding: "0.4rem 0.6rem",
    fontSize: 13,
    fontFamily: "inherit",
    ...overrides,
  };
}

export function AdminPlansPanel({ permissions }: { permissions: string[] }) {
  const canManage = permissions.includes("plans.manage");
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<LimitForm>(EMPTY_FORM);
  const [meta, setMeta] = useState({ key: "", nameFa: "", priceMonthlyToman: "", priceYearlyToman: "", sortOrder: "", isActive: true });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/admin/plans");
    setBusy(false);
    if (!res.ok) {
      setError("بارگذاری پلن‌ها با خطا مواجه شد.");
      return;
    }
    const body = await res.json();
    setPlans(body.plans ?? []);
    if (body.plans && body.plans.length > 0) {
      selectPlan(body.plans[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);

  const selectPlan = (plan: PlanRow) => {
    setSelectedId(plan.id);
    setMeta({
      key: plan.key,
      nameFa: plan.nameFa,
      priceMonthlyToman: plan.priceMonthlyToman?.toString() ?? "",
      priceYearlyToman: plan.priceYearlyToman?.toString() ?? "",
      sortOrder: plan.sortOrder.toString(),
      isActive: plan.isActive,
    });
    const l = plan.limitsJson ?? {};
    setForm({
      photoAnalysesPerDay: String(l.photoAnalysesPerDay ?? 0),
      aiRequestsPerDay: String(l.aiRequestsPerDay ?? 0),
      mealPlansPerMonth: String(l.mealPlansPerMonth ?? 0),
      workoutPlansPerMonth: String(l.workoutPlansPerMonth ?? 0),
      recipesAccess: String(l.recipesAccess ?? "none"),
      advancedReports: String(l.advancedReports ?? false),
      shoppingList: String(l.shoppingList ?? false),
      dataExport: String(l.dataExport ?? false),
    });
  };

  useEffect(() => { void load(); }, [load]);

  const post = async (url: string, body: unknown) => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.message ?? "خطا در انجام عملیات.");
    }
    return res.json();
  };

  const patch = async (url: string, body: unknown) => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.message ?? "خطا در انجام عملیات.");
    }
    return res.json();
  };

  const handle = async (fn: () => Promise<void>) => {
    setNotice(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "خطای ناشناخته.");
    }
  };

  const buildLimits = (): Record<string, unknown> => ({
    photoAnalysesPerDay: Number(form.photoAnalysesPerDay || 0),
    aiRequestsPerDay: Number(form.aiRequestsPerDay || 0),
    mealPlansPerMonth: Number(form.mealPlansPerMonth || 0),
    workoutPlansPerMonth: Number(form.workoutPlansPerMonth || 0),
    recipesAccess: form.recipesAccess,
    advancedReports: form.advancedReports === "true",
    shoppingList: form.shoppingList === "true",
    dataExport: form.dataExport === "true",
  });

  const savePlan = () =>
    handle(async () => {
      await patch(`/api/v1/admin/plans/${selectedId}`, {
        key: meta.key.trim(),
        nameFa: meta.nameFa.trim(),
        priceMonthlyToman: meta.priceMonthlyToman ? Number(meta.priceMonthlyToman) : null,
        priceYearlyToman: meta.priceYearlyToman ? Number(meta.priceYearlyToman) : null,
        sortOrder: Number(meta.sortOrder || 0),
        isActive: meta.isActive,
        limitsJson: buildLimits(),
      });
      setNotice("پلن به‌روزرسانی شد.");
    });

  const createPlan = () =>
    handle(async () => {
      if (!meta.key.trim() || !meta.nameFa.trim()) throw new Error("کلید و نام فارسی الزامی هستند.");
      await post("/api/v1/admin/plans", {
        key: meta.key.trim(),
        nameFa: meta.nameFa.trim(),
        priceMonthlyToman: meta.priceMonthlyToman ? Number(meta.priceMonthlyToman) : null,
        priceYearlyToman: meta.priceYearlyToman ? Number(meta.priceYearlyToman) : null,
        sortOrder: Number(meta.sortOrder || 0),
        isActive: meta.isActive,
        limitsJson: buildLimits(),
      });
      setNotice("پلن جدید با موفقیت اضافه شد.");
    });

  const removePlan = () =>
    handle(async () => {
      if (!selectedId) throw new Error("پلن انتخاب نشده.");
      await fetch(`/api/v1/admin/plans/${selectedId}`, { method: "DELETE" });
      setNotice("پلن حذف شد.");
    });

  if (!canManage) {
    return (
      <Card>
        <p style={{ color: "var(--text-muted)" }}>برای مدیریت پلن‌ها، مجوز لازم است.</p>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0, fontWeight: 800, color: "var(--forest)" }}>مدیریت پلن‌های اشتراک</h3>
          <Button variant="secondary" onClick={() => void load()} disabled={busy}>
            {busy ? "در حال بارگذاری…" : "به‌روزرسانی"}
          </Button>
        </div>
        <p style={{ margin: "4px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          پلن Free/Premium/Pro — محدودیت‌ها و قیمت از اینجا قابل تنظیم‌اند (سند ۱۲)
        </p>
      </Card>

      {error && <Card><p style={{ margin: 0, color: "var(--coral, #c0392b)", fontSize: 13 }}>{error}</p></Card>}
      {notice && <Card><p style={{ margin: 0, color: "var(--forest)", fontSize: 13 }}>{notice}</p></Card>}

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>پلن‌ها</h3>
        {plans.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز پلن تعریف نشده.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>کلید</th>
                <th style={{ padding: "6px 4px" }}>نام</th>
                <th style={{ padding: "6px 4px" }}>قیمت</th>
                <th style={{ padding: "6px 4px" }}>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => selectPlan(p)}
                  style={{
                    borderBottom: "1px solid var(--border, #eef2ec)",
                    cursor: "pointer",
                    background: p.id === selectedId ? "var(--bg-soft, #f5f8f3)" : undefined,
                  }}
                >
                  <td style={{ padding: "6px 4px", fontFamily: "monospace" }}>{p.key}</td>
                  <td style={{ padding: "6px 4px" }}>{p.nameFa}</td>
                  <td style={{ padding: "6px 4px" }}>
                    {p.priceMonthlyToman ? `${toFaDigits(p.priceMonthlyToman)} تومان/ماه` : "نامشخص"}
                  </td>
                  <td style={{ padding: "6px 4px" }}>
                    <Chip tone={p.isActive ? "mint" : "neutral"}>{p.isActive ? "فعال" : "غیرفعال"}</Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {selectedId && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>ویرایش پلن</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, marginBottom: 10 }}>
            <input style={inline()} placeholder="کلید (free)" value={meta.key} onChange={(e) => setMeta({ ...meta, key: e.target.value })} />
            <input style={inline()} placeholder="نام فارسی" value={meta.nameFa} onChange={(e) => setMeta({ ...meta, nameFa: e.target.value })} />
            <input style={inline()} placeholder="قیمت ماهانه (تومان)" value={meta.priceMonthlyToman} onChange={(e) => setMeta({ ...meta, priceMonthlyToman: e.target.value })} />
            <input style={inline()} placeholder="قیمت سالانه (تومان)" value={meta.priceYearlyToman} onChange={(e) => setMeta({ ...meta, priceYearlyToman: e.target.value })} />
            <input style={inline()} placeholder="ترتیب" value={meta.sortOrder} onChange={(e) => setMeta({ ...meta, sortOrder: e.target.value })} />
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={meta.isActive} onChange={(e) => setMeta({ ...meta, isActive: e.target.checked })} />
              فعال
            </label>
          </div>

          <h4 style={{ margin: "10px 0 6px", fontWeight: 700 }}>محدودیت‌ها (سند ۱۲)</h4>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
            <input style={inline()} placeholder="تحلیل تصویر/روز" value={form.photoAnalysesPerDay} onChange={(e) => setForm({ ...form, photoAnalysesPerDay: e.target.value })} />
            <input style={inline()} placeholder="درخواست AI/روز" value={form.aiRequestsPerDay} onChange={(e) => setForm({ ...form, aiRequestsPerDay: e.target.value })} />
            <input style={inline()} placeholder="برنامه غذایی/ماه" value={form.mealPlansPerMonth} onChange={(e) => setForm({ ...form, mealPlansPerMonth: e.target.value })} />
            <input style={inline()} placeholder="برنامه تمرینی/ماه" value={form.workoutPlansPerMonth} onChange={(e) => setForm({ ...form, workoutPlansPerMonth: e.target.value })} />
            <select style={inline()} value={form.recipesAccess} onChange={(e) => setForm({ ...form, recipesAccess: e.target.value })}>
              <option value="none">دسترسی رسپی: بدون</option>
              <option value="basic">دسترسی رسپی: پایه</option>
              <option value="all">دسترسی رسپی: کامل</option>
            </select>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={form.advancedReports === "true"} onChange={(e) => setForm({ ...form, advancedReports: String(e.target.checked) })} />
              گزارش پیشرفته
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={form.shoppingList === "true"} onChange={(e) => setForm({ ...form, shoppingList: String(e.target.checked) })} />
              فهرست خرید
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={form.dataExport === "true"} onChange={(e) => setForm({ ...form, dataExport: String(e.target.checked) })} />
              دریافت داده
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <Button variant="primary" onClick={() => void savePlan()} disabled={busy}>ذخیره پلن</Button>
            <Button variant="danger" onClick={() => void removePlan()} disabled={busy}>حذف پلن</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
