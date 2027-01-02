"use client";

/**
 * P6-T02 — admin user management panel.
 *
 * Search/filter the user list, suspend/activate (with reason), change the
 * plan, request or perform account deletion, and open the audited health
 * data view. All actions go through the RBAC-gated API routes.
 */

import { useCallback, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface AdminUserRow {
  id: string;
  phone: string | null;
  email: string | null;
  displayName: string | null;
  status: string;
  suspendedReason: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  deletionRequestedAt: string | null;
  planKey: string | null;
  subscriptionStatus: string | null;
}

export function AdminUsersPanel({ permissions }: { permissions: string[] }) {
  const canManage = permissions.includes("users.manage");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<{ user: string; data: unknown } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (statusFilter) params.set("status", statusFilter);
    if (planFilter) params.set("plan", planFilter);
    const res = await fetch(`/api/v1/admin/users?${params.toString()}`);
    setLoading(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "بارگذاری ناموفق.");
      return;
    }
    const body = await res.json();
    setUsers(body.users);
    setTotal(body.total);
  }, [search, statusFilter, planFilter]);

  async function changeStatus(user: AdminUserRow, status: "active" | "suspended") {
    let reason = "";
    if (status === "suspended") {
      reason = window.prompt("دلیل تعلیق کاربر را وارد کن:") ?? "";
      if (!reason.trim()) return;
    }
    const res = await fetch(`/api/v1/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status, reason: reason || null }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "عملیات ناموفق بود.");
      return;
    }
    setError(null);
    await load();
  }

  async function changePlan(user: AdminUserRow, planKey: string) {
    if (!planKey) return;
    const res = await fetch(`/api/v1/admin/users/${user.id}/plan`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ planKey }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "تغییر پلن ناموفق بود.");
      return;
    }
    setError(null);
    await load();
  }

  async function deleteUser(user: AdminUserRow) {
    const confirmed = window.confirm(
      `حذف حساب کاربری «${user.displayName ?? user.email ?? user.id}» permanent است و همه‌ی داده‌هایش (داده سلامت، پلن، محتوا) نابود می‌شود. ادامه?`,
    );
    if (!confirmed) return;
    const res = await fetch(`/api/v1/admin/users/${user.id}/deletion`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmPermanent: true }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "حذف ناموفق بود.");
      return;
    }
    setError(null);
    await load();
  }

  async function viewHealth(user: AdminUserRow) {
    const res = await fetch(`/api/v1/admin/users/${user.id}/health`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body?.messageFa ?? "داده سلامت قابل دسترس نیست.");
      return;
    }
    const body = await res.json();
    setHealth({ user: user.displayName ?? user.id, data: body.health });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <Card>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <input
            placeholder="جست‌وجو: نام، ایمیل، گوشی، شناسه"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load()}
            style={{ flex: "1 1 220px", border: "1px solid var(--border, #d9e2d3)", borderRadius: 10, padding: "0.5rem 0.7rem", fontFamily: "inherit", fontSize: 14 }}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{ border: "1px solid var(--border, #d9e2d3)", borderRadius: 10, padding: "0.5rem 0.7rem", fontFamily: "inherit", fontSize: 14 }}
          >
            <option value="">همه وضعیت‌ها</option>
            <option value="active">فعال</option>
            <option value="suspended">تعلیق‌شده</option>
          </select>
          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
            style={{ border: "1px solid var(--border, #d9e2d3)", borderRadius: 10, padding: "0.5rem 0.7rem", fontFamily: "inherit", fontSize: 14 }}
          >
            <option value="">همه پلن‌ها</option>
            <option value="free">free</option>
            <option value="premium">premium</option>
            <option value="pro">pro</option>
          </select>
          <Button type="button" variant="primary" onClick={load} disabled={loading}>
            {loading ? "بارگذاری…" : "جست‌وجو"}
          </Button>
        </div>
        <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          {toFaDigits(total)} کاربر · داده سلامت فقط با مجوز users.manage و ثبت ممیزی قابل دسترس است
        </p>
      </Card>

      {error && <Card><p style={{ color: "var(--coral, #c0392b)", fontSize: 13, margin: 0 }}>{error}</p></Card>}

      <Card style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
              <th style={th}>کاربر</th>
              <th style={th}>وضعیت</th>
              <th style={th}>پلن</th>
              <th style={th}>آخرین فعالیت</th>
              <th style={th}>عملیات</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} style={{ borderTop: "1px solid var(--border, #eee)" }}>
                <td style={td}>
                  <div style={{ fontWeight: 600 }}>{u.displayName ?? "—"}</div>
                  <div style={{ color: "var(--text-muted)", fontSize: 12 }}>{u.email ?? u.phone ?? u.id}</div>
                  {u.deletionRequestedAt && <div style={{ color: "var(--coral, #c0392b)", fontSize: 11 }}>درخواست حذف ثبت‌شده</div>}
                </td>
                <td style={td}>
                  <Chip tone={u.status === "active" ? "mint" : "coral"}>
                    {u.status === "active" ? "فعال" : "تعلیق‌شده"}
                  </Chip>
                  {u.suspendedReason && <div style={{ color: "var(--text-muted)", fontSize: 11, marginTop: 4 }}>{u.suspendedReason}</div>}
                </td>
                <td style={td}>{u.planKey ?? "—"}</td>
                <td style={td}>{u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleDateString() : "—"}</td>
                <td style={td}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button style={miniBtn} onClick={() => viewHealth(u)}>داده سلامت</button>
                    {canManage && u.status === "active" && (
                      <button style={miniBtn} onClick={() => changeStatus(u, "suspended")}>تعلیق</button>
                    )}
                    {canManage && u.status === "suspended" && (
                      <button style={miniBtn} onClick={() => changeStatus(u, "active")}>فعال‌سازی</button>
                    )}
                    {canManage && (
                      <>
                        <select
                          defaultValue=""
                          onChange={(e) => { void changePlan(u, e.target.value); e.target.value = ""; }}
                          style={{ border: "1px solid var(--border, #d9e2d3)", borderRadius: 8, padding: "0.3rem 0.5rem", fontFamily: "inherit", fontSize: 12 }}
                        >
                          <option value="">تغییر پلن…</option>
                          <option value="free">free</option>
                          <option value="premium">premium</option>
                          <option value="pro">pro</option>
                        </select>
                        <button style={{ ...miniBtn, color: "var(--coral, #c0392b)" }} onClick={() => deleteUser(u)}>حذف</button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr><td colSpan={5} style={{ ...td, color: "var(--text-muted)", textAlign: "center" }}>هنوز کاربری یافت نشده.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      {health && (
        <Card>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: "0 0 8px", fontWeight: 700, color: "var(--forest)", fontSize: 14 }}>
              داده سلامت — {health.user}
            </h3>
            <Button type="button" variant="ghost" onClick={() => setHealth(null)}>بستن</Button>
          </div>
          <pre style={{ background: "var(--surface-2, #f4f7f2)", padding: 12, borderRadius: 10, fontSize: 12, overflowX: "auto" }}>
            {JSON.stringify(health.data, null, 2)}
          </pre>
          <p style={{ color: "var(--text-muted)", fontSize: 11, margin: "8px 0 0" }}>
            این دسترسی در لاگ ممیزی با عمل user.health_access ثبت شد.
          </p>
        </Card>
      )}
    </div>
  );
}

const th: React.CSSProperties = { padding: "0.4rem 0.6rem", fontWeight: 600, fontSize: 12 };
const td: React.CSSProperties = { padding: "0.5rem 0.6rem", verticalAlign: "top" };
const miniBtn: React.CSSProperties = {
  border: "1px solid var(--border, #d9e2d3)",
  background: "var(--surface, #fff)",
  borderRadius: 8,
  padding: "0.3rem 0.55rem",
  fontSize: 12,
  fontFamily: "inherit",
  cursor: "pointer",
};
