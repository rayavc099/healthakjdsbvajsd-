"use client";

/**
 * P6-T07 — admin Quality Control panel.
 *
 * Shows automated test results, suspicious food data, untrustworthy AI
 * responses, payment/API errors, and live service status — plus the quick
 * stop button for a problematic capability (or the whole gateway).
 * Read-mostly view over the real system state, RBAC-gated (qc.view).
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface TestResult { name: string; passed: boolean; detail: string; }
interface SuspiciousFood { id: string; nameFa: string; category: string; flagReason?: unknown; flaggedAt?: string; verificationStatus?: string; }
interface AiResponse { id: string; feature: string; provider: string; status: string; errorCode: string | null; latencyMs: number | null; createdAt: string; }
interface PaymentError { id: string; gateway: string; status: string; amountToman: number; createdAt: string; }
interface ApiError { feature: string; provider: string; errorCode: string | null; count: number; lastAt: string; }
interface ServiceStatus {
  gateway: { killSwitchActive: boolean; provider: string | null; textModel: string | null; imageModel: string | null };
  featureSwitches: Array<{ feature: string; enabled: boolean }>;
  ai24h: { total: number; errors: number; blocked: number; errorRate: number; avgLatencyMs: number | null };
  generatedAt: string;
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

export function AdminQcPanel({ permissions }: { permissions: string[] }) {
  const canView = permissions.includes("qc.view");
  const canStop = permissions.includes("ai.manage");

  const [summary, setSummary] = useState<{
    suspiciousFoods: { flagged: SuspiciousFood[]; estimated: SuspiciousFood[] };
    aiResponses: AiResponse[];
    paymentErrors: { failedPayments: PaymentError[]; apiErrors: ApiError[] };
    serviceStatus: ServiceStatus;
  } | null>(null);
  const [tests, setTests] = useState<{ results: TestResult[]; passed: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quickStopFeature, setQuickStopFeature] = useState("");

  const load = useCallback(async () => {
    if (!canView) return;
    setBusy(true);
    setError(null);
    const [summaryRes, testsRes] = await Promise.all([
      fetch("/api/v1/admin/qc/summary"),
      fetch("/api/v1/admin/qc/tests"),
    ]);
    setBusy(false);
    if (!summaryRes.ok || !testsRes.ok) {
      setError("بارگذاری پنل کنترل کیفیت با خطا مواجه شد.");
      return;
    }
    setSummary(await summaryRes.json());
    setTests(await testsRes.json());
  }, [canView]);

  useEffect(() => { void load(); }, [load]);

  const quickStop = () => {
    if (!canStop) {
      setError("برای توقف سریع، مجوز ai.manage لازم است.");
      return;
    }
    setNotice(null);
    setBusy(true);
    const body = quickStopFeature
      ? { feature: quickStopFeature, active: true }
      : { active: true };
    fetch("/api/v1/admin/qc/quick-stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(async (res) => {
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.message ?? "خطا در توقف سریع.");
        }
        return res.json();
      })
      .then(() => {
        setNotice(quickStopFeature ? `قابلیت ${quickStopFeature} متوقف شد.` : "گیت‌وی کلی متوقف شد (Kill Switch).");
        void load();
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  if (!canView) {
    return (
      <Card>
        <p style={{ color: "var(--text-muted)" }}>برای پنل کنترل کیفیت، مجوز لازم است.</p>
      </Card>
    );
  }

  const status = summary?.serviceStatus;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0, fontWeight: 800, color: "var(--forest)" }}>پنل کنترل کیفیت (QC)</h3>
          <Button variant="secondary" onClick={() => void load()} disabled={busy}>
            {busy ? "در حال بارگذاری…" : "به‌روزرسانی"}
          </Button>
        </div>
        <p style={{ margin: "4px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          نتایج تست، داده مشکوک، پاسخ‌های نامعتبر AI، خطاهای پرداخت/API و وضعیت سرویس با دکمه توقف سریع
        </p>
      </Card>

      {error && <Card><p style={{ margin: 0, color: "var(--coral, #c0392b)", fontSize: 13 }}>{error}</p></Card>}
      {notice && <Card><p style={{ margin: 0, color: "var(--forest)", fontSize: 13 }}>{notice}</p></Card>}

      {tests && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>نتایج تست‌ها ({tests.passed}/{tests.total})</h3>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>تست</th>
                <th style={{ padding: "6px 4px" }}>نتیجه</th>
                <th style={{ padding: "6px 4px" }}>جزئیات</th>
              </tr>
            </thead>
            <tbody>
              {tests.results.map((t) => (
                <tr key={t.name} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px" }}>{t.name}</td>
                  <td style={{ padding: "6px 4px" }}>
                    <Chip tone={t.passed ? "mint" : "coral"}>{t.passed ? "✅ گذشت" : "❌ ناقص"}</Chip>
                  </td>
                  <td style={{ padding: "6px 4px", color: "var(--text-muted)" }}>{t.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {status && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>وضعیت سرویس</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Kill Switch کلی</span>
              <span style={{ display: "block", fontSize: 16, fontWeight: 800 }}>
                {status.gateway.killSwitchActive ? "فعال 🔴" : "خاموش 🟢"}
              </span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>فراخوان‌های AI (۲۴h)</span>
              <span style={{ display: "block", fontSize: 16, fontWeight: 800 }}>{toFaDigits(status.ai24h.total)}</span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>خطاها / مسدود</span>
              <span style={{ display: "block", fontSize: 16, fontWeight: 800 }}>
                {toFaDigits(status.ai24h.errors)} / {toFaDigits(status.ai24h.blocked)}
              </span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>نرخ خطا / تاخیر</span>
              <span style={{ display: "block", fontSize: 16, fontWeight: 800 }}>
                {status.ai24h.errorRate}% / {status.ai24h.avgLatencyMs ?? "—"} ms
              </span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            {status.featureSwitches.map((f) => (
              <Chip key={f.feature} tone={f.enabled ? "mint" : "coral"}>
                {f.feature}: {f.enabled ? "فعال" : "متوقف"}
              </Chip>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>دکمه توقف سریع</h3>
        {!canStop && (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>برای توقف سریع، مجوز ai.manage لازم است.</p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select style={inline()} value={quickStopFeature} onChange={(e) => setQuickStopFeature(e.target.value)}>
            <option value="">— کل گیت‌وی (Kill Switch) —</option>
            <option value="chat">چت</option>
            <option value="photo_analysis">تحلیل عکس</option>
            <option value="meal_plan">برنامه غذایی</option>
            <option value="workout_plan">برنامه تمرینی</option>
            <option value="voice_parse">تجزیه صدا</option>
          </select>
          <Button variant="danger" onClick={quickStop} disabled={busy || !canStop}>توقف سریع</Button>
        </div>
        <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          با انتخاب capability، فقط آن قابلیت متوقف می‌شود؛ بدون انتخاب، گیت‌وی AI کلی مسدود می‌شود.
        </p>
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>داده غذایی مشکوک</h3>
        {summary && (summary.suspiciousFoods.flagged.length > 0 || summary.suspiciousFoods.estimated.length > 0) ? (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>غذا</th>
                <th style={{ padding: "6px 4px" }}>علت</th>
                <th style={{ padding: "6px 4px" }}>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {summary.suspiciousFoods.flagged.map((f) => (
                <tr key={f.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px" }}>{f.nameFa}</td>
                  <td style={{ padding: "6px 4px" }}>{typeof f.flagReason === "object" && f.flagReason ? (f.flagReason as { reason?: string }).reason : "—"}</td>
                  <td style={{ padding: "6px 4px" }}><Chip tone="coral">علامت‌گذاری‌شده</Chip></td>
                </tr>
              ))}
              {summary.suspiciousFoods.estimated.map((f) => (
                <tr key={f.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px" }}>{f.nameFa}</td>
                  <td style={{ padding: "6px 4px" }}>{f.category}</td>
                  <td style={{ padding: "6px 4px" }}><Chip tone="warm">estimated</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>در ۳۰ روز اخیر غذای مشکوک ثبت نشده.</p>
        )}
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>پاسخ‌های نامعتبر AI (۲۴h)</h3>
        {summary && summary.aiResponses.length > 0 ? (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                <th style={{ padding: "6px 4px" }}>ویژگی</th>
                <th style={{ padding: "6px 4px" }}>Provider</th>
                <th style={{ padding: "6px 4px" }}>وضعیت / خطا</th>
                <th style={{ padding: "6px 4px" }}>تاخیر</th>
              </tr>
            </thead>
            <tbody>
              {summary.aiResponses.map((r) => (
                <tr key={r.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                  <td style={{ padding: "6px 4px" }}>{r.feature}</td>
                  <td style={{ padding: "6px 4px" }}>{r.provider}</td>
                  <td style={{ padding: "6px 4px" }}>{r.status}{r.errorCode ? ` · ${r.errorCode}` : ""}</td>
                  <td style={{ padding: "6px 4px" }}>{r.latencyMs ?? "—"} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>در ۲۴ ساعت اخیر پاسخ نامعتبر AI ثبت نشده.</p>
        )}
      </Card>

      <Card>
        <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>خطای پرداخت و API (۷ روز)</h3>
        {summary && (summary.paymentErrors.failedPayments.length > 0 || summary.paymentErrors.apiErrors.length > 0) ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {summary.paymentErrors.failedPayments.length > 0 && (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                    <th style={{ padding: "6px 4px" }}>gateway</th>
                    <th style={{ padding: "6px 4px" }}>وضعیت</th>
                    <th style={{ padding: "6px 4px" }}>مبلغ</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.paymentErrors.failedPayments.map((p) => (
                    <tr key={p.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                      <td style={{ padding: "6px 4px" }}>{p.gateway}</td>
                      <td style={{ padding: "6px 4px" }}>{p.status}</td>
                      <td style={{ padding: "6px 4px" }}>{toFaDigits(p.amountToman)} تومان</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {summary.paymentErrors.apiErrors.length > 0 && (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                    <th style={{ padding: "6px 4px" }}>ویژگی / Provider</th>
                    <th style={{ padding: "6px 4px" }}>خطا</th>
                    <th style={{ padding: "6px 4px" }}>تعداد</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.paymentErrors.apiErrors.map((e, i) => (
                    <tr key={`${e.feature}-${e.provider}-${e.errorCode}-${i}`} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                      <td style={{ padding: "6px 4px" }}>{e.feature} / {e.provider}</td>
                      <td style={{ padding: "6px 4px" }}>{e.errorCode ?? "—"}</td>
                      <td style={{ padding: "6px 4px" }}>{toFaDigits(e.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>در ۷ روز اخیر خطای پرداخت یا API ثبت نشده.</p>
        )}
      </Card>
    </div>
  );
}
