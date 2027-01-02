"use client";

/**
 * P6-T01 — Super Admin shell.
 *
 * Admin sign-in + the dashboard summary (user counts, DAU/MAU, AI usage and
 * cost, errors). The shell reads the session's roles/permissions from
 * /api/v1/admin/me and gates itself on real RBAC, not on assumptions.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { AdminUsersPanel } from "./AdminUsersPanel";
import { AdminFoodsPanel } from "./AdminFoodsPanel";
import { AdminContentPanel } from "./AdminContentPanel";
import { AdminAiPanel } from "./AdminAiPanel";
import { AdminHomePanel } from "./AdminHomePanel";
import { AdminQcPanel } from "./AdminQcPanel";
import { AdminPlansPanel } from "./AdminPlansPanel";
import { toFaDigits } from "@/lib/fa";

interface AdminRole {
  key: string;
  nameFa: string;
  description: string | null;
}

interface AdminContext {
  userId: string;
  displayName: string | null;
  email: string | null;
  roles: AdminRole[];
  permissions: string[];
}

interface Dashboard {
  users: { total: number; active: number; suspended: number; newToday: number };
  activity: { dau: number; mau: number };
  ai: {
    requests30d: number;
    requestsByFeature: Array<{ feature: string; count: number }>;
    costMicroUsd30d: number;
    costByProvider: Array<{ provider: string; costMicroUsd: number }>;
  };
  errors: { aiErrors24h: number; aiErrorsByCode: Array<{ errorCode: string; count: number }> };
  generatedAt: string;
}

function microUsdToFa(micro: number): string {
  // micro-USD → USD with 2 decimals
  const usd = micro / 1_000_000;
  return `$${usd.toFixed(2)}`;
}

export function AdminShell() {
  const [admin, setAdmin] = useState<AdminContext | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [tab, setTab] = useState<"dashboard" | "users" | "foods" | "content" | "ai" | "home" | "qc" | "plans">("dashboard");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadMe = useCallback(async () => {
    const res = await fetch("/api/v1/admin/me");
    if (res.ok) {
      const body = await res.json();
      setAdmin(body.admin);
    } else {
      setAdmin(null);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    const res = await fetch("/api/v1/admin/dashboard");
    if (res.ok) {
      const body = await res.json();
      setDashboard(body.dashboard);
    }
  }, []);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  useEffect(() => {
    if (admin) void loadDashboard();
  }, [admin, loadDashboard]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const res = await fetch("/api/v1/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "ورود ناموفق بود.");
      return;
    }
    const body = await res.json();
    setAdmin(body.admin);
    setPassword("");
  }

  if (!admin) {
    return (
      <div style={{ maxWidth: 420, margin: "0 auto" }}>
        <Card>
          <h2 style={{ margin: "0 0 8px", fontWeight: 800, color: "var(--forest)" }}>ورود به پنل مدیریت</h2>
          <p style={{ color: "var(--text-muted)", fontSize: 13, marginBottom: 16 }}>
            فقط حساب‌های دارای نقش ادمین می‌توانند وارد شوند.
          </p>
          <form onSubmit={login} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <input
              type="email"
              placeholder="ایمیل"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{
                width: "100%",
                border: "1px solid var(--border, #d9e2d3)",
                borderRadius: 10,
                padding: "0.55rem 0.7rem",
                fontSize: 14,
                fontFamily: "inherit",
              }}
              required
            />
            <input
              type="password"
              placeholder="رمز عبور"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{
                width: "100%",
                border: "1px solid var(--border, #d9e2d3)",
                borderRadius: 10,
                padding: "0.55rem 0.7rem",
                fontSize: 14,
                fontFamily: "inherit",
              }}
              required
            />
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? "در حال ورود…" : "ورود"}
            </Button>
          </form>
          {error && <p style={{ color: "var(--coral, #c0392b)", fontSize: 13, marginTop: 12 }}>{error}</p>}
        </Card>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: "0 0 4px", fontWeight: 800, color: "var(--forest)" }}>
              {admin.displayName ?? "مدیر"}
            </h2>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>{admin.email}</p>
          </div>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", alignItems: "center" }}>
            {admin.roles.map((role) => (
              <Chip key={role.key} tone="neutral">{role.nameFa}</Chip>
            ))}
          </div>
        </div>
        {(admin.permissions.includes("analytics.view") || admin.permissions.includes("users.view") || admin.permissions.includes("content.manage") || admin.permissions.includes("notifications.manage") || admin.permissions.includes("ai.manage") || admin.permissions.includes("qc.view") || admin.permissions.includes("plans.manage") || admin.permissions.includes("foods.view") || admin.permissions.includes("recipes.edit") || admin.permissions.includes("exercises.edit")) && (
          <div style={{ display: "flex", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
            {admin.permissions.includes("analytics.view") && (
              <button
                type="button"
                onClick={() => setTab("dashboard")}
                style={tabBtn(tab === "dashboard")}
              >
                داشبورد
              </button>
            )}
            {admin.permissions.includes("users.view") && (
              <button
                type="button"
                onClick={() => setTab("users")}
                style={tabBtn(tab === "users")}
              >
                مدیریت کاربران
              </button>
            )}
            {(admin.permissions.includes("recipes.edit") || admin.permissions.includes("exercises.edit")) && (
              <button
                type="button"
                onClick={() => setTab("content")}
                style={tabBtn(tab === "content")}
              >
                محتوای آموزشی
              </button>
            )}
            {admin.permissions.includes("foods.view") && (
              <button
                type="button"
                onClick={() => setTab("foods")}
                style={tabBtn(tab === "foods")}
              >
                مدیریت غذاها
              </button>
            )}
            {admin.permissions.includes("ai.manage") && (
              <button
                type="button"
                onClick={() => setTab("ai")}
                style={tabBtn(tab === "ai")}
              >
                مدیریت AI
              </button>
            )}
            {(admin.permissions.includes("content.manage") || admin.permissions.includes("notifications.manage")) && (
              <button
                type="button"
                onClick={() => setTab("home")}
                style={tabBtn(tab === "home")}
              >
                محتوا و اعلان‌ها
              </button>
            )}
            {admin.permissions.includes("qc.view") && (
              <button
                type="button"
                onClick={() => setTab("qc")}
                style={tabBtn(tab === "qc")}
              >
                کنترل کیفیت
              </button>
            )}
            {admin.permissions.includes("plans.manage") && (
              <button
                type="button"
                onClick={() => setTab("plans")}
                style={tabBtn(tab === "plans")}
              >
                پلن‌های اشتراک
              </button>
            )}
          </div>
        )}
        <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.7 }}>
          {admin.permissions.length} اعطا دسترسی · نقش‌ها از RBAC سند ۱۳ (۹ نقش)
        </p>
      </Card>

      {tab === "users" ? (
        <AdminUsersPanel permissions={admin.permissions} />
      ) : tab === "foods" ? (
        <AdminFoodsPanel permissions={admin.permissions} />
      ) : tab === "content" ? (
        <AdminContentPanel permissions={admin.permissions} />
      ) : tab === "ai" ? (
        <AdminAiPanel permissions={admin.permissions} />
      ) : tab === "home" ? (
        <AdminHomePanel permissions={admin.permissions} />
      ) : tab === "qc" ? (
        <AdminQcPanel permissions={admin.permissions} />
      ) : tab === "plans" ? (
        <AdminPlansPanel permissions={admin.permissions} />
      ) : !dashboard ? (
        <Card>
          <p style={{ color: "var(--text-muted)" }}>در حال بارگذاری داشبورد…</p>
        </Card>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
            <Card>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>کاربران کل</span>
              <span style={{ fontSize: 20, fontWeight: 800, color: "var(--forest)" }}>{toFaDigits(dashboard.users.total)}</span>
            </Card>
            <Card>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>فعال / تعلیق‌شده</span>
              <span style={{ fontSize: 20, fontWeight: 800, color: "var(--forest)" }}>
                {toFaDigits(dashboard.users.active)} / {toFaDigits(dashboard.users.suspended)}
              </span>
            </Card>
            <Card>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>ثبت‌نام امروز</span>
              <span style={{ fontSize: 20, fontWeight: 800, color: "var(--forest)" }}>{toFaDigits(dashboard.users.newToday)}</span>
            </Card>
            <Card>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>DAU / MAU</span>
              <span style={{ fontSize: 20, fontWeight: 800, color: "var(--forest)" }}>
                {toFaDigits(dashboard.activity.dau)} / {toFaDigits(dashboard.activity.mau)}
              </span>
            </Card>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            <Card>
              <h3 style={{ margin: "0 0 8px", fontWeight: 700, color: "var(--forest)", fontSize: 14 }}>مصرف AI (۳۰ روز)</h3>
              <p style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 800 }}>
                {toFaDigits(dashboard.ai.requests30d)} درخواست
              </p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text-muted)", lineHeight: 1.8 }}>
                {dashboard.ai.requestsByFeature.slice(0, 4).map((f) => (
                  <li key={f.feature}>
                    {f.feature}: {toFaDigits(f.count)}
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <h3 style={{ margin: "0 0 8px", fontWeight: 700, color: "var(--forest)", fontSize: 14 }}>هزینه AI (۳۰ روز)</h3>
              <p style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 800 }}>
                {microUsdToFa(dashboard.ai.costMicroUsd30d)}
              </p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text-muted)", lineHeight: 1.8 }}>
                {dashboard.ai.costByProvider.slice(0, 4).map((p) => (
                  <li key={p.provider}>
                    {p.provider}: {microUsdToFa(p.costMicroUsd)}
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <h3 style={{ margin: "0 0 8px", fontWeight: 700, color: "var(--forest)", fontSize: 14 }}>خطاها (۲۴ ساعت)</h3>
              <p style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 800, color: "var(--coral, #c0392b)" }}>
                {toFaDigits(dashboard.errors.aiErrors24h)} خطا در AI
              </p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text-muted)", lineHeight: 1.8 }}>
                {dashboard.errors.aiErrorsByCode.slice(0, 4).map((c) => (
                  <li key={c.errorCode}>{c.errorCode}: {toFaDigits(c.count)}</li>
                ))}
                {dashboard.errors.aiErrorsByCode.length === 0 && <li>هیچ خطایی در ۲۴ ساعت اخیر</li>}
              </ul>
            </Card>
          </div>

          <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
            زمان تکمیل: {new Date(dashboard.generatedAt).toLocaleString()} · داده‌های واقعی از دیتابیس
          </p>
        </>
      )}
    </div>
  );
}


function tabBtn(active: boolean): React.CSSProperties {
  return {
    border: "1px solid var(--border, #d9e2d3)",
    background: active ? "var(--forest)" : "var(--surface, #fff)",
    color: active ? "#fff" : "var(--text)",
    borderRadius: 8,
    padding: "0.4rem 0.8rem",
    fontSize: 13,
    fontFamily: "inherit",
    cursor: "pointer",
  };
}
