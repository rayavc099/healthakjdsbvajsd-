"use client";

/**
 * P6-T03 — Nutrition Editor food-management panel.
 *
 * Browse reference foods (search/filter, inactive included, suspicious
 * estimated rows flagged), open the detail editor (fields, aliases,
 * per-100g nutrients, portions), verify, flag suspicious data, and merge
 * duplicates. Every action goes through the RBAC-gated API routes and is
 * audited on the server.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface AdminFoodRow {
  id: string;
  nameFa: string;
  nameEn: string | null;
  category: string;
  preparationMethod: string;
  imageUrl: string | null;
  verificationStatus: string;
  verifiedBy: string | null;
  sourceId: string | null;
  sourceRef: string | null;
  isActive: boolean;
  aliasCount: number;
  nutrientCount: number;
  createdAt: string;
  updatedAt: string;
}

interface AdminFoodDetail {
  id: string;
  nameFa: string;
  nameEn: string | null;
  category: string;
  preparationMethod: string;
  imageUrl: string | null;
  verificationStatus: string;
  verifiedBy: string | null;
  sourceId: string | null;
  sourceRef: string | null;
  sourceVersion: string | null;
  isActive: boolean;
  source: { key: string; nameFa: string } | null;
  nutrients: Array<{ key: string; amountPer100g: number }>;
  portions: Array<{ unit: string; labelFa: string; gramsPerUnit: number | null; mlPerUnit: number | null; isDefault: boolean }>;
  aliases: string[];
}

const CATEGORY_FA: Record<string, string> = {
  grain: "غله",
  meat: "گوشت",
  dairy: "شیر و فرآورده‌های آن",
  legume: "حبوبات",
  vegetable: "سبزی",
  fruit: "میوه",
  nut: "مرغان و تخم‌مرغ",
  oil: "روغن و چربی",
  drink: "نوشیدنی",
  prepared: "تهیه‌شده",
  restaurant: "رستوران",
  iranian: "غذاهای ایرانی",
  packaged: "بسته‌بندی‌شده",
  supplement: "مکمل",
};

const PREPARATION_FA: Record<string, string> = {
  raw: "خام",
  cooked: "پخته",
  fried: "سرخ‌شده",
  grilled: "کباب‌شده",
  baked: "داخلی‌پز",
  boiled: "جوش‌زده",
};

export function AdminFoodsPanel({ permissions }: { permissions: string[] }) {
  const canEdit = permissions.includes("foods.edit");
  const canVerify = permissions.includes("foods.verify");
  const [foods, setFoods] = useState<AdminFoodRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminFoodDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (categoryFilter) params.set("category", categoryFilter);
    if (statusFilter) params.set("verificationStatus", statusFilter);
    if (includeInactive) params.set("includeInactive", "true");
    const res = await fetch(`/api/v1/admin/foods?${params.toString()}`);
    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "بارگذاری ناموفق.");
      return;
    }
    const body = await res.json();
    setFoods(body.foods);
    setTotal(body.total);
  }, [search, categoryFilter, statusFilter, includeInactive]);

  useEffect(() => {
    load();
  }, [load]);

  async function openDetail(id: string) {
    setDetailError(null);
    const res = await fetch(`/api/v1/admin/foods/${id}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setDetailError(body?.messageFa ?? "بارگذاری جزئیات ناموفق است.");
      return;
    }
    const body = await res.json();
    setDetail(body.food);
  }

  async function act(action: () => Promise<void>, done?: string) {
    await action();
    await load();
    if (done) setDetailError(null);
  }

  const verify = async (id: string) =>
    act(async () => {
      const res = await fetch(`/api/v1/admin/foods/${id}/verify`, { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      if (detail?.id === id) await openDetail(id);
    });

  const flag = async (id: string, reason: string) =>
    act(async () => {
      const res = await fetch(`/api/v1/admin/foods/${id}/flag`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) throw new Error(await res.text());
      if (detail?.id === id) await openDetail(id);
    });

  const deactivate = async (id: string) =>
    act(async () => {
      const res = await fetch(`/api/v1/admin/foods/${id}/deactivate`, { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      if (detail?.id === id) setDetail(null);
    });

  const merge = async (sourceId: string, targetId: string) =>
    act(async () => {
      const res = await fetch("/api/v1/admin/foods/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId, targetId }),
      });
      if (!res.ok) throw new Error(await res.text());
      setDetail(null);
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            style={{ minWidth: 220 }}
            placeholder="جستجوی نام غذا…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">همه دسته‌بندی‌ها</option>
            {Object.entries(CATEGORY_FA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">همه سطح‌های اعتبار</option>
            <option value="verified">تأییدشده</option>
            <option value="estimated">برآوردی</option>
            <option value="user_created">توسیعه کاربر</option>
          </select>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            نمایش غیرفعال‌ها
          </label>
          <Button onClick={load} disabled={loading}>
            {loading ? "در حال بارگذاری…" : "بارگذاری"}
          </Button>
          <span style={{ fontSize: 13, color: "var(--muted-foreground)" }}>تعداد کل: {total}</span>
        </div>
        {error && <div style={{ color: "var(--destructive)", marginTop: 8 }}>{error}</div>}
      </Card>

      {detailError && <div style={{ color: "var(--destructive)" }}>{detailError}</div>}

      {detail && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>
              ویرایش غذا: {detail.nameFa}
            </h3>
            <Button variant="ghost" onClick={() => setDetail(null)}>
              بستن
            </Button>
          </div>
          <FoodDetailEditor
            food={detail}
            canEdit={canEdit}
            canVerify={canVerify}
            onSaved={async () => {
              await openDetail(detail.id);
              await load();
            }}
            onVerify={verify}
            onFlag={flag}
            onDeactivate={deactivate}
            onMerge={merge}
          />
        </Card>
      )}

      <Card>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr>
              <th style={th}>نام غذا</th>
              <th style={th}>دسته</th>
              <th style={th}>سطح اعتبار</th>
              <th style={th}>وضعیت</th>
              <th style={th}>منبع</th>
              <th style={th}>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {foods.map((food) => (
              <tr key={food.id} style={{ borderTop: "1px solid var(--border)" }}>
                <td>
                  <div style={{ fontWeight: 600 }}>{food.nameFa}</div>
                  {food.nameEn && <div style={{ fontSize: 12, color: "var(--muted-foreground)" }}>{food.nameEn}</div>}
                </td>
                <td>{CATEGORY_FA[food.category] ?? food.category}</td>
                <td>
                  <VerificationChip status={food.verificationStatus} />
                </td>
                <td>
                  {food.isActive ? (
                    <Chip tone="mint">فعال</Chip>
                  ) : (
                    <Chip tone="neutral">غیرفعال</Chip>
                  )}
                </td>
                <td style={{ fontSize: 12 }}>{food.sourceId ?? "—"}</td>
                <td>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <Button onClick={() => openDetail(food.id)}>
                      ویرایش
                    </Button>
                    {canVerify && food.verificationStatus !== "verified" && (
                      <Button onClick={() => verify(food.id)}>
                        تأیید
                      </Button>
                    )}
                    {canEdit && food.isActive && (
                      <Button onClick={() => deactivate(food.id)}>
                        غیرفعال
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {foods.length === 0 && !loading && (
              <tr>
                <td colSpan={6} style={{ padding: 16, color: "var(--muted-foreground)" }}>
                  غذایی یافت نشد.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

const th: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 10px",
  color: "var(--muted-foreground)",
  fontWeight: 600,
};

function VerificationChip({ status }: { status: string }) {
  if (status === "verified") return <Chip tone="mint">تأییدشده</Chip>;
  if (status === "user_created") return <Chip tone="water">توسیعه کاربر</Chip>;
  return <Chip tone="warm">برآوردی</Chip>;
}

function FoodDetailEditor({
  food,
  canEdit,
  canVerify,
  onSaved,
  onVerify,
  onFlag,
  onDeactivate,
  onMerge,
}: {
  food: AdminFoodDetail;
  canEdit: boolean;
  canVerify: boolean;
  onSaved: () => Promise<void>;
  onVerify: (id: string) => Promise<void>;
  onFlag: (id: string, reason: string) => Promise<void>;
  onDeactivate: (id: string) => Promise<void>;
  onMerge: (sourceId: string, targetId: string) => Promise<void>;
}) {
  const [nameFa, setNameFa] = useState(food.nameFa);
  const [nameEn, setNameEn] = useState(food.nameEn ?? "");
  const [imageUrl, setImageUrl] = useState(food.imageUrl ?? "");
  const [category, setCategory] = useState(food.category);
  const [preparationMethod, setPreparationMethod] = useState(food.preparationMethod);
  const [sourceId, setSourceId] = useState(food.sourceId ?? "");
  const [sourceRef, setSourceRef] = useState(food.sourceRef ?? "");
  const [sourceVersion, setSourceVersion] = useState(food.sourceVersion ?? "");
  const [aliasText, setAliasText] = useState(food.aliases.join("، "));
  const [nutrientText, setNutrientText] = useState(
    food.nutrients.map((n) => `${n.key}=${n.amountPer100g}`).join("\n"),
  );
  const [portionText, setPortionText] = useState(
    food.portions.map((p) => `${p.unit}|${p.labelFa}|${p.gramsPerUnit ?? ""}`).join("\n"),
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [flagReason, setFlagReason] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");

  const save = async () => {
    const res = await fetch(`/api/v1/admin/foods/${food.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nameFa,
        nameEn,
        imageUrl,
        category,
        preparationMethod,
        sourceId,
        sourceRef,
        sourceVersion,
        aliases: aliasText
          .split("،")
          .map((s) => s.trim())
          .filter(Boolean),
        nutrients: Object.fromEntries(
          nutrientText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => line.split("="))
            .filter((parts) => parts.length === 2 && parts[1] !== "")
            .map((parts) => [parts[0], Number(parts[1])]),
        ),
        portions: portionText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const [unit, labelFa, grams] = line.split("|");
            return { unit, labelFa, gramsPerUnit: grams ? Number(grams) : null };
          }),
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setMsg(body?.messageFa ?? "ذخیره ناموفق بود.");
      return;
    }
    setMsg(" ذخیره شد.");
    await onSaved();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <label>
          نام فارسی
          <input value={nameFa} disabled={!canEdit} onChange={(e) => setNameFa(e.target.value)} />
        </label>
        <label>
          نام انگلیسی
          <input value={nameEn} disabled={!canEdit} onChange={(e) => setNameEn(e.target.value)} />
        </label>
        <label>
          آدرس تصویر
          <input value={imageUrl} disabled={!canEdit} onChange={(e) => setImageUrl(e.target.value)} />
        </label>
        <label>
          دسته‌بندی
          <select value={category} disabled={!canEdit} onChange={(e) => setCategory(e.target.value)}>
            {Object.entries(CATEGORY_FA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          روش پخت
          <select
            value={preparationMethod}
            disabled={!canEdit}
            onChange={(e) => setPreparationMethod(e.target.value)}
          >
            {Object.entries(PREPARATION_FA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <label>
          id منبع
          <input value={sourceId} disabled={!canEdit} onChange={(e) => setSourceId(e.target.value)} />
        </label>
        <label>
          شناسه منبع (مثل code USDA)
          <input value={sourceRef} disabled={!canEdit} onChange={(e) => setSourceRef(e.target.value)} />
        </label>
        <label>
          نسخه منبع
          <input
            value={sourceVersion}
            disabled={!canEdit}
            onChange={(e) => setSourceVersion(e.target.value)}
          />
        </label>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label>
          نام‌های مستعار (جدا‌سازی با «،»)
          <input value={aliasText} disabled={!canEdit} onChange={(e) => setAliasText(e.target.value)} />
        </label>
        <div style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
          منبع: {food.source ? `${food.source.nameFa} (${food.source.key})` : "—"}
          {" · "}
          نسخه: {food.sourceVersion ?? "—"}
          {food.verifiedBy && (
            <>
              {" · "}
              تأییدشده توسط: {food.verifiedBy}
            </>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label>
          مواد مغذی (به ازای ۱۰۰ گرم، key=amount)
          <textarea
            rows={6}
            value={nutrientText}
            disabled={!canEdit}
            onChange={(e) => setNutrientText(e.target.value)}
          />
        </label>
        <label>
          پیمانه‌ها (unit|label|grams)
          <textarea
            rows={6}
            value={portionText}
            disabled={!canEdit}
            onChange={(e) => setPortionText(e.target.value)}
          />
        </label>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Button onClick={save} disabled={!canEdit}>
          ذخیره تغییرات
        </Button>
        {canVerify && food.verificationStatus !== "verified" && (
          <Button onClick={() => onVerify(food.id)}>تأیید غذا</Button>
        )}
        {canEdit && food.isActive && <Button onClick={() => onDeactivate(food.id)}>غیرفعال‌سازی</Button>}
      </div>
      {msg && <div>{msg}</div>}

      {canVerify && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            style={{ maxWidth: 360 }}
            placeholder="دلیل علامت‌گذاری داده مشکوک…"
            value={flagReason}
            onChange={(e) => setFlagReason(e.target.value)}
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (!flagReason.trim()) return;
              onFlag(food.id, flagReason.trim());
              setFlagReason("");
            }}
          >
            علامت‌گذاری داده مشکوک
          </Button>
        </div>
      )}

      {canVerify && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 13 }}>ادغام تکراری به:</span>
          <input
            style={{ maxWidth: 220 }}
            placeholder="id غذای هدف"
            value={mergeTarget}
            onChange={(e) => setMergeTarget(e.target.value)}
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (!mergeTarget.trim()) return;
              onMerge(food.id, mergeTarget.trim());
              setMergeTarget("");
            }}
          >
            ادغام
          </Button>
        </div>
      )}
    </div>
  );
}
