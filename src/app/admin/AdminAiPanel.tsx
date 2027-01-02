"use client";

/**
 * P6-T05 — admin AI management panel.
 *
 * Provider catalog, model catalog, API Key Vault (masked — plaintext is
 * shown once at create/rotate and never re-rendered), per-plan spend
 * caps, feature-level + global kill switches, connection testing, and the
 * usage/cost report. All actions go through the RBAC-gated API routes.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface AiModelRow {
  id: string;
  modelKey: string;
  labelFa: string;
  kind: string;
  costPerMillionTokensMicroUsd: number;
  isActive: boolean;
}

interface AiKeyRow {
  id: string;
  labelFa: string;
  maskedKey: string;
  isActive: boolean;
  rotatedAt: string;
}

interface AiProviderRow {
  id: string;
  key: string;
  nameFa: string;
  nameEn: string | null;
  baseUrl: string;
  needsApiKey: boolean;
  isActive: boolean;
  isBound: boolean;
  modelCount: number;
  keyCount: number;
  createdAt: string;
}

interface PlanLimitRow {
  planKey: string;
  dailyCostCapMicroUsd: number;
  monthlyCostCapMicroUsd: number;
}

interface FeatureSwitchRow {
  feature: string;
  enabled: boolean;
}

interface AiSettings {
  killSwitchActive: boolean;
  provider: string;
  textModel: string;
  imageModel: string;
  baseUrl: string;
}

interface UsageReport {
  report: {
    totalCalls: number;
    successCalls: number;
    errorCalls: number;
    blockedCalls: number;
    totalCostMicroUsd: number;
    byFeature: Array<{ feature: string; count: number; costMicroUsd: number }>;
    byProvider: Array<{ provider: string; count: number; costMicroUsd: number }>;
  };
}

function microUsdToFa(micro: number): string {
  return `$${(micro / 1_000_000).toFixed(4)}`;
}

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

export function AdminAiPanel({ permissions }: { permissions: string[] }) {
  const canManage = permissions.includes("ai.manage");
  const canManageKeys = permissions.includes("ai.keys.manage");

  const [providers, setProviders] = useState<AiProviderRow[]>([]);
  const [planLimits, setPlanLimits] = useState<PlanLimitRow[]>([]);
  const [switches, setSwitches] = useState<FeatureSwitchRow[]>([]);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [providerForm, setProviderForm] = useState({ key: "", nameFa: "", nameEn: "", baseUrl: "" });
  const [modelForm, setModelForm] = useState({ providerId: "", modelKey: "", labelFa: "", kind: "text", cost: "" });
  const [keyForm, setKeyForm] = useState({ providerId: "", labelFa: "", apiKey: "" });
  const [limitForm, setLimitForm] = useState({ planKey: "", daily: "", monthly: "" });

  const load = useCallback(async () => {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    const [providersRes, limitsRes, switchesRes, settingsRes, usageRes] = await Promise.all([
      fetch("/api/v1/admin/ai/providers"),
      fetch("/api/v1/admin/ai/plan-limits"),
      fetch("/api/v1/admin/ai/feature-switches"),
      fetch("/api/v1/admin/ai/settings"),
      fetch("/api/v1/admin/ai/usage"),
    ]);
    setBusy(false);
    if (!providersRes.ok || !limitsRes.ok || !switchesRes.ok || !settingsRes.ok || !usageRes.ok) {
      setError("بارگذاری اطلاعات AI با خطا مواجه شد.");
      return;
    }
    const providersBody = await providersRes.json();
    const limitsBody = await limitsRes.json();
    const switchesBody = await switchesRes.json();
    const settingsBody = await settingsRes.json();
    const usageBody = await usageRes.json();
    setProviders(providersBody.providers ?? []);
    setPlanLimits(limitsBody.limits ?? []);
    setSwitches(switchesBody.switches ?? []);
    setSettings(settingsBody.settings ?? null);
    setUsage(usageBody.report ? usageBody : null);
  }, [canManage]);

  useEffect(() => { void load(); }, [load]);

  const post = async (url: string, body?: unknown): Promise<{ ok: boolean; data: any }> => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message ?? "خطا در انجام عملیات.");
    }
    return { ok: true, data: await res.json() };
  };

  const patch = async (url: string, body: unknown): Promise<{ ok: boolean; data: any }> => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.message ?? "خطا در انجام عملیات.");
    }
    return { ok: true, data: await res.json() };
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

  const createProvider = () =>
    handle(async () => {
      if (!providerForm.key.trim() || !providerForm.nameFa.trim() || !providerForm.baseUrl.trim()) {
        throw new Error("کلید، نام فارسی و آدرس پایه الزامی هستند.");
      }
      await post("/api/v1/admin/ai/providers", {
        key: providerForm.key.trim(),
        nameFa: providerForm.nameFa.trim(),
        nameEn: providerForm.nameEn.trim() || null,
        baseUrl: providerForm.baseUrl.trim(),
      });
      setProviderForm({ key: "", nameFa: "", nameEn: "", baseUrl: "" });
      setNotice("Providerใหม่ با موفقیت اضافه شد.");
    });

  const createModel = () =>
    handle(async () => {
      if (!modelForm.providerId || !modelForm.modelKey.trim() || !modelForm.labelFa.trim()) {
        throw new Error("Provider، کلید مدل و نام فارسی الزامی هستند.");
      }
      await post("/api/v1/admin/ai/models", {
        providerId: modelForm.providerId,
        modelKey: modelForm.modelKey.trim(),
        labelFa: modelForm.labelFa.trim(),
        kind: modelForm.kind,
        costPerMillionTokensMicroUsd: Number(modelForm.cost || 0),
      });
      setModelForm({ providerId: "", modelKey: "", labelFa: "", kind: "text", cost: "" });
      setNotice("مدل جدید با موفقیت اضافه شد.");
    });

  const createKey = () =>
    handle(async () => {
      if (!canManageKeys) throw new Error("برای مدیریت کلیدها، مجوز لازم است.");
      if (!keyForm.providerId || !keyForm.labelFa.trim() || !keyForm.apiKey.trim()) {
        throw new Error("Provider، عنوان و کلید API الزامی هستند.");
      }
      const result = await post("/api/v1/admin/ai/keys", {
        providerId: keyForm.providerId,
        labelFa: keyForm.labelFa.trim(),
        apiKey: keyForm.apiKey.trim(),
      });
      // Plaintext is shown exactly once — surface it immediately and clear the form.
      setNotice(`کلید با موفقیت ذخیره شد (کد یک‌باره): ${result.data.plaintextShownOnce}`);
      setKeyForm({ providerId: "", labelFa: "", apiKey: "" });
    });

  const upsertLimit = () =>
    handle(async () => {
      if (!limitForm.planKey.trim()) throw new Error("کد پلن الزامی است.");
      await post("/api/v1/admin/ai/plan-limits", {
        planKey: limitForm.planKey.trim(),
        dailyCostCapMicroUsd: Number(limitForm.daily || 0),
        monthlyCostCapMicroUsd: Number(limitForm.monthly || 0),
      });
      setNotice("سقف مصرف پلن به‌روز شد.");
    });

  const toggleSwitch = (feature: string, enabled: boolean) =>
    handle(async () => {
      await post("/api/v1/admin/ai/feature-switches", { feature, enabled });
      setNotice(`سویچ قابلیت برای ${feature} تغییر کرد.`);
    });

  const toggleKillSwitch = (active: boolean) =>
    handle(async () => {
      await post("/api/v1/admin/ai/kill-switch", { active });
      setNotice("Kill Switch کلی تغییر کرد.");
    });

  const testConnection = () =>
    handle(async () => {
      const result = await post("/api/v1/admin/ai/test-connection");
      setNotice(`تست اتصال: ${result.data.ok ? "موفق" : "ناموفق"} — ${result.data.messageFa}`);
    });

  if (!canManage) {
    return (
      <Card>
        <p style={{ color: "var(--text-muted)" }}>برای مدیریت AI، مجوز لازم است.</p>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0, fontWeight: 800, color: "var(--forest)" }}>مدیریت AI</h3>
          <Button variant="secondary" onClick={() => void load()} disabled={busy}>
            {busy ? "در حال بارگذاری…" : "به‌روزرسانی"}
          </Button>
        </div>
        <p style={{ margin: "4px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          Providerها، مدل‌ها، کلیدهای API (ماسک‌شده)، سقف‌های مصرف، Kill Switch و گزارش مصرف
        </p>
      </Card>

      {error && (
        <Card>
          <p style={{ margin: 0, color: "var(--coral, #c0392b)", fontSize: 13 }}>{error}</p>
        </Card>
      )}
      {notice && (
        <Card>
          <p style={{ margin: 0, color: "var(--forest)", fontSize: 13 }}>{notice}</p>
        </Card>
      )}

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>Providerها</h3>
        {providers.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز Provider تعریف نشده.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>کلید</th>
                <th style={{ padding: "6px 4px" }}>نام</th>
                <th style={{ padding: "6px 4px" }}>آدرس پایه</th>
                <th style={{ padding: "6px 4px" }}>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => (
                <tr key={p.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px", fontFamily: "monospace" }}>{p.key}</td>
                  <td style={{ padding: "6px 4px" }}>
                    {p.nameFa}
                    {p.nameEn ? ` (${p.nameEn})` : ""}
                    {p.isBound && <Chip tone="mint">bound</Chip>}
                  </td>
                  <td style={{ padding: "6px 4px", fontFamily: "monospace", fontSize: 12 }}>{p.baseUrl}</td>
                  <td style={{ padding: "6px 4px" }}>
                    {p.isActive ? "فعال" : "غیرزیمینه"} · {p.modelCount} مدل · {p.keyCount} کلید
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, marginTop: 12 }}>
          <input style={inline()} placeholder="کلید (مثل openai)" value={providerForm.key} onChange={(e) => setProviderForm({ ...providerForm, key: e.target.value })} />
          <input style={inline()} placeholder="نام فارسی" value={providerForm.nameFa} onChange={(e) => setProviderForm({ ...providerForm, nameFa: e.target.value })} />
          <input style={inline()} placeholder="نام انگلیسی (اختیاری)" value={providerForm.nameEn} onChange={(e) => setProviderForm({ ...providerForm, nameEn: e.target.value })} />
          <input style={inline()} placeholder="https://api.example.com/v1" value={providerForm.baseUrl} onChange={(e) => setProviderForm({ ...providerForm, baseUrl: e.target.value })} />
        </div>
        <div style={{ marginTop: 8 }}>
          <Button variant="primary" onClick={() => void createProvider()} disabled={busy}>افزودن Provider</Button>
        </div>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>مدل‌ها</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <select style={inline()} value={modelForm.providerId} onChange={(e) => setModelForm({ ...modelForm, providerId: e.target.value })}>
            <option value="">— Provider —</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.nameFa} ({p.key})</option>
            ))}
          </select>
          <input style={inline()} placeholder="کلید مدل (gpt-4o-mini)" value={modelForm.modelKey} onChange={(e) => setModelForm({ ...modelForm, modelKey: e.target.value })} />
          <input style={inline()} placeholder="نام فارسی" value={modelForm.labelFa} onChange={(e) => setModelForm({ ...modelForm, labelFa: e.target.value })} />
          <select style={inline()} value={modelForm.kind} onChange={(e) => setModelForm({ ...modelForm, kind: e.target.value })}>
            <option value="text">متن</option>
            <option value="image">تصویر</option>
          </select>
          <input style={inline()} placeholder="هزینه بر میلیون توکن (μUSD)" value={modelForm.cost} onChange={(e) => setModelForm({ ...modelForm, cost: e.target.value })} />
        </div>
        <div style={{ marginTop: 8 }}>
          <Button variant="primary" onClick={() => void createModel()} disabled={busy}>افزودن مدل</Button>
        </div>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>API Key Vault</h3>
        {!canManageKeys && (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>برای مدیریت کلیدها، مجوز ai.keys.manage لازم است.</p>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <select style={inline()} value={keyForm.providerId} onChange={(e) => setKeyForm({ ...keyForm, providerId: e.target.value })}>
            <option value="">— Provider —</option>
            {providers.filter((p) => p.needsApiKey).map((p) => (
              <option key={p.id} value={p.id}>{p.nameFa} ({p.key})</option>
            ))}
          </select>
          <input style={inline()} placeholder="عنوان کلید" value={keyForm.labelFa} onChange={(e) => setKeyForm({ ...keyForm, labelFa: e.target.value })} />
          <input style={inline()} placeholder="کلید API (الزامی)" type="password" value={keyForm.apiKey} onChange={(e) => setKeyForm({ ...keyForm, apiKey: e.target.value })} />
        </div>
        <div style={{ marginTop: 8 }}>
          <Button variant="primary" onClick={() => void createKey()} disabled={busy || !canManageKeys}>ذخیره کلید</Button>
        </div>
        <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          کلیدها در سرور ذخیره می‌شوند به‌صورت ماسک‌شده + hash؛ در هیچ پاسخی تحت‌کلید فرستاده نمی‌شوند.
        </p>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>سقف مصرف پلن‌ها</h3>
        {planLimits.length > 0 && (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 10 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>پلن</th>
                <th style={{ padding: "6px 4px" }}>روزانه</th>
                <th style={{ padding: "6px 4px" }}>ماهانه</th>
              </tr>
            </thead>
            <tbody>
              {planLimits.map((l) => (
                <tr key={l.planKey} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px", fontFamily: "monospace" }}>{l.planKey}</td>
                  <td style={{ padding: "6px 4px" }}>{microUsdToFa(l.dailyCostCapMicroUsd)}</td>
                  <td style={{ padding: "6px 4px" }}>{microUsdToFa(l.monthlyCostCapMicroUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <input style={inline()} placeholder="کد پلن (plan_free)" value={limitForm.planKey} onChange={(e) => setLimitForm({ ...limitForm, planKey: e.target.value })} />
          <input style={inline()} placeholder="روزانه (μUSD)" value={limitForm.daily} onChange={(e) => setLimitForm({ ...limitForm, daily: e.target.value })} />
          <input style={inline()} placeholder="ماهانه (μUSD)" value={limitForm.monthly} onChange={(e) => setLimitForm({ ...limitForm, monthly: e.target.value })} />
        </div>
        <div style={{ marginTop: 8 }}>
          <Button variant="primary" onClick={() => void upsertLimit()} disabled={busy}>ذخیره سقف</Button>
        </div>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>Kill Switchها</h3>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <span style={{ fontSize: 13 }}>Kill Switch کلی:</span>
          {settings && (
            <Button
              variant={settings.killSwitchActive ? "danger" : "secondary"}
              onClick={() => void toggleKillSwitch(!settings.killSwitchActive)}
              disabled={busy}
            >
              {settings.killSwitchActive ? "فعال — خاموش کردن" : "خاموش — فعال کردن"}
            </Button>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {switches.map((s) => (
            <Button
              key={s.feature}
              variant={s.enabled ? "secondary" : "danger"}
              onClick={() => void toggleSwitch(s.feature, !s.enabled)}
              disabled={busy}
            >
              {s.enabled ? "✓ " : "✕ "}
              {s.feature}
            </Button>
          ))}
        </div>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>تست اتصال و گزارش مصرف</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <Button variant="secondary" onClick={() => void testConnection()} disabled={busy}>تست اتصال</Button>
        </div>
        {usage && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>مجموع فراخوانی‌ها</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{toFaDigits(usage.report.totalCalls)}</span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>موفق / خطا / مسدود</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>
                {toFaDigits(usage.report.successCalls)} / {toFaDigits(usage.report.errorCalls)} / {toFaDigits(usage.report.blockedCalls)}
              </span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>مجموع هزینه</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{microUsdToFa(usage.report.totalCostMicroUsd)}</span>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
