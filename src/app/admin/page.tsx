import type { Metadata } from "next";
import { AdminShell } from "./AdminShell";

export const metadata: Metadata = {
  title: "پنل مدیریت | healthakjdsbvajsd",
  description: "ورود ادمین، نقش‌های RBAC و داشبورد خلاصه سیستم.",
};

/**
 * /admin — P6-T01 admin panel.
 *
 * The shell itself is a client component: it asks /api/v1/admin/me for the
 * session's roles/permissions and renders the dashboard only to accounts
 * that actually hold admin roles. Sign-in uses /api/v1/admin/login.
 */
export default function AdminPage() {
  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "1.5rem 1rem 3rem" }}>
      <header style={{ marginBottom: "1rem" }}>
        <h1 style={{ margin: 0, fontWeight: 800, color: "var(--forest)", fontSize: "1.6rem" }}>
          پنل مدیریت
        </h1>
        <p style={{ margin: "4px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
          RBAC نه‌نقشه‌ای (۹ نقش)، لاگ ممیزی و داشبورد خلاصه سیستم.
        </p>
      </header>
      <AdminShell />
    </main>
  );
}
