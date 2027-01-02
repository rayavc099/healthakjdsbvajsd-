"use client";

/**
 * P6-T06 — admin content & notifications panel.
 *
 * Home banners (draft/published), content categories, FAQ/guide pages,
 * targeted notifications with scheduling, and the delivery report. All
 * actions go through the RBAC-gated API routes.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { toFaDigits } from "@/lib/fa";

interface BannerRow { id: string; titleFa: string; subtitleFa: string | null; imageKey: string | null; linkTarget: string | null; status: string; sortOrder: number; }
interface CategoryRow { id: string; key: string; nameFa: string; descriptionFa: string | null; sortOrder: number; isActive: boolean; }
interface PageRow { id: string; key: string; slug: string; titleFa: string; status: string; sortOrder: number; }
interface NotificationRow { id: string; audience: string; titleFa: string; bodyFa: string; channel: string; scheduledAt: string | null; sentAt: string | null; status: string; }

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

export function AdminHomePanel({ permissions }: { permissions: string[] }) {
  const canManageContent = permissions.includes("content.manage");
  const canManageNotifications = permissions.includes("notifications.manage");

  const [banners, setBanners] = useState<BannerRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [pages, setPages] = useState<PageRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [report, setReport] = useState<{ total: number; sent: number; scheduled: number; failed: number; draft: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [bannerForm, setBannerForm] = useState({ titleFa: "", subtitleFa: "", linkTarget: "", status: "draft", sortOrder: "" });
  const [categoryForm, setCategoryForm] = useState({ key: "", nameFa: "", descriptionFa: "", sortOrder: "" });
  const [pageForm, setPageForm] = useState({ key: "", slug: "", titleFa: "", status: "draft", sortOrder: "" });
  const [notifForm, setNotifForm] = useState({ audience: "all", titleFa: "", bodyFa: "", channel: "inapp", scheduledAt: "" });

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    const tasks: Array<Promise<Response>> = [];
    if (canManageContent) {
      tasks.push(
        fetch("/api/v1/admin/home/banners?includeDrafts=true"),
        fetch("/api/v1/admin/home/categories?includeInactive=true"),
        fetch("/api/v1/admin/home/pages?includeDrafts=true"),
      );
    }
    if (canManageNotifications) {
      tasks.push(fetch("/api/v1/admin/notifications?includeAll=true"), fetch("/api/v1/admin/notifications/report"));
    }
    if (tasks.length === 0) return;
    const results = await Promise.all(tasks);
    setBusy(false);
    if (results.some((r) => !r.ok)) {
      setError("بارگذاری اطلاعات با خطا مواجه شد.");
      return;
    }
    const [bannersRes, categoriesRes, pagesRes, notifRes, reportRes] = results;
    const bannersBody = await bannersRes.json();
    const categoriesBody = await categoriesRes.json();
    const pagesBody = await pagesRes.json();
    const notifBody = await notifRes.json();
    const reportBody = await reportRes.json();
    setBanners(bannersBody.banners ?? []);
    setCategories(categoriesBody.categories ?? []);
    setPages(pagesBody.pages ?? []);
    setNotifications(notifBody.notifications ?? []);
    setReport(reportBody.report ?? null);
  }, [canManageContent, canManageNotifications]);

  useEffect(() => { void load(); }, [load]);

  const post = async (url: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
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

  const del = async (url: string) => {
    setBusy(true);
    setError(null);
    const res = await fetch(url, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.message ?? "خطا در انجام عملیات.");
    }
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

  const createBanner = () =>
    handle(async () => {
      if (!bannerForm.titleFa.trim()) throw new Error("عنوان بنر الزامی است.");
      await post("/api/v1/admin/home/banners", {
        titleFa: bannerForm.titleFa.trim(),
        subtitleFa: bannerForm.subtitleFa.trim() || null,
        linkTarget: bannerForm.linkTarget.trim() || null,
        status: bannerForm.status,
        sortOrder: Number(bannerForm.sortOrder || 0),
      });
      setBannerForm({ titleFa: "", subtitleFa: "", linkTarget: "", status: "draft", sortOrder: "" });
      setNotice("بنر جدید با موفقیت اضافه شد.");
    });

  const toggleBanner = (banner: BannerRow) =>
    handle(async () => {
      const next = banner.status === "published" ? "draft" : "published";
      await patch(`/api/v1/admin/home/banners/${banner.id}`, { status: next });
      setNotice("وضعیت بنر تغییر کرد.");
    });

  const removeBanner = (banner: BannerRow) =>
    handle(async () => {
      await del(`/api/v1/admin/home/banners/${banner.id}`);
      setNotice("بنر حذف شد.");
    });

  const createCategory = () =>
    handle(async () => {
      if (!categoryForm.key.trim() || !categoryForm.nameFa.trim()) throw new Error("کلید و نام دسته الزامی هستند.");
      await post("/api/v1/admin/home/categories", {
        key: categoryForm.key.trim(),
        nameFa: categoryForm.nameFa.trim(),
        descriptionFa: categoryForm.descriptionFa.trim() || null,
        sortOrder: Number(categoryForm.sortOrder || 0),
      });
      setCategoryForm({ key: "", nameFa: "", descriptionFa: "", sortOrder: "" });
      setNotice("دسته جدید با موفقیت اضافه شد.");
    });

  const toggleCategory = (category: CategoryRow) =>
    handle(async () => {
      await patch(`/api/v1/admin/home/categories/${category.id}`, { isActive: !category.isActive });
      setNotice("وضعیت دسته تغییر کرد.");
    });

  const removeCategory = (category: CategoryRow) =>
    handle(async () => {
      await del(`/api/v1/admin/home/categories/${category.id}`);
      setNotice("دسته حذف شد.");
    });

  const createPage = () =>
    handle(async () => {
      if (!pageForm.key.trim() || !pageForm.slug.trim() || !pageForm.titleFa.trim()) {
        throw new Error("کلید، اسلاگ و عنوان الزامی هستند.");
      }
      await post("/api/v1/admin/home/pages", {
        key: pageForm.key.trim(),
        slug: pageForm.slug.trim(),
        titleFa: pageForm.titleFa.trim(),
        status: pageForm.status,
        sortOrder: Number(pageForm.sortOrder || 0),
      });
      setPageForm({ key: "", slug: "", titleFa: "", status: "draft", sortOrder: "" });
      setNotice("صفحه جدید با موفقیت اضافه شد.");
    });

  const togglePage = (page: PageRow) =>
    handle(async () => {
      const next = page.status === "published" ? "draft" : "published";
      await patch(`/api/v1/admin/home/pages/${page.id}`, { status: next });
      setNotice("وضعیت صفحه تغییر کرد.");
    });

  const removePage = (page: PageRow) =>
    handle(async () => {
      await del(`/api/v1/admin/home/pages/${page.id}`);
      setNotice("صفحه حذف شد.");
    });

  const sendNotification = () =>
    handle(async () => {
      if (!notifForm.titleFa.trim() || !notifForm.bodyFa.trim()) throw new Error("عنوان و متن اعلان الزامی هستند.");
      const result = await post("/api/v1/admin/notifications", {
        audience: notifForm.audience,
        titleFa: notifForm.titleFa.trim(),
        bodyFa: notifForm.bodyFa.trim(),
        channel: notifForm.channel,
        scheduledAt: notifForm.scheduledAt.trim() || null,
      });
      setNotice(`اعلان با وضعیت ${result.notification.status} ذخیره شد.`);
      setNotifForm({ audience: "all", titleFa: "", bodyFa: "", channel: "inapp", scheduledAt: "" });
    });

  const sendNow = (n: NotificationRow) =>
    handle(async () => {
      await post(`/api/v1/admin/notifications/${n.id}/send`);
      setNotice("اعلانส่ง شد.");
    });

  const removeNotification = (n: NotificationRow) =>
    handle(async () => {
      await del(`/api/v1/admin/notifications/${n.id}`);
      setNotice("اعلان حذف شد.");
    });

  if (!canManageContent && !canManageNotifications) {
    return (
      <Card>
        <p style={{ color: "var(--text-muted)" }}>برای مدیریت محتوا یا اعلان‌ها، مجوز لازم است.</p>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0, fontWeight: 800, color: "var(--forest)" }}>محتوا و اعلان‌ها</h3>
          <Button variant="secondary" onClick={() => void load()} disabled={busy}>
            {busy ? "در حال بارگذاری…" : "به‌روزرسانی"}
          </Button>
        </div>
        <p style={{ margin: "4px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
          بنر خانه، دسته‌بندی‌ها، صفحات FAQ/راهنما، اعلان هدفمند و زمان‌بندی، گزارش تحویل
        </p>
      </Card>

      {error && (
        <Card><p style={{ margin: 0, color: "var(--coral, #c0392b)", fontSize: 13 }}>{error}</p></Card>
      )}
      {notice && (
        <Card><p style={{ margin: 0, color: "var(--forest)", fontSize: 13 }}>{notice}</p></Card>
      )}

      {canManageNotifications && report && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>گزارش تحویل اعلان‌ها</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>کل</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{toFaDigits(report.total)}</span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>ارسال‌شده</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{toFaDigits(report.sent)}</span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>زمان‌بندی‌شده</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{toFaDigits(report.scheduled)}</span>
            </div>
            <div style={{ background: "var(--bg-soft, #f5f8f3)", borderRadius: 8, padding: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>ناموفق</span>
              <span style={{ display: "block", fontSize: 18, fontWeight: 800 }}>{toFaDigits(report.failed)}</span>
            </div>
          </div>
        </Card>
      )}

      {canManageContent && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>بنر خانه</h3>
          {banners.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز بنر تعریف نشده.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 10 }}>
              <thead>
                <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                  <th style={{ padding: "6px 4px" }}>عنوان</th>
                  <th style={{ padding: "6px 4px" }}>وضعیت</th>
                  <th style={{ padding: "6px 4px" }}>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {banners.map((b) => (
                  <tr key={b.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                    <td style={{ padding: "6px 4px" }}>{b.titleFa}{b.subtitleFa ? ` — ${b.subtitleFa}` : ""}</td>
                    <td style={{ padding: "6px 4px" }}>
                      <Chip tone={b.status === "published" ? "mint" : "neutral"}>{b.status === "published" ? "منتشر شده" : "پیش‌نشان"}</Chip>
                    </td>
                    <td style={{ padding: "6px 4px", display: "flex", gap: 6 }}>
                      <Button size="md" variant="ghost" onClick={() => void toggleBanner(b)} disabled={busy}>تبدیل وضعیت</Button>
                      <Button size="md" variant="ghost" onClick={() => void removeBanner(b)} disabled={busy}>حذف</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
            <input style={inline()} placeholder="عنوان بنر" value={bannerForm.titleFa} onChange={(e) => setBannerForm({ ...bannerForm, titleFa: e.target.value })} />
            <input style={inline()} placeholder="توضیح (اختیاری)" value={bannerForm.subtitleFa} onChange={(e) => setBannerForm({ ...bannerForm, subtitleFa: e.target.value })} />
            <input style={inline()} placeholder="لینک داخلی (اختیاری)" value={bannerForm.linkTarget} onChange={(e) => setBannerForm({ ...bannerForm, linkTarget: e.target.value })} />
            <select style={inline()} value={bannerForm.status} onChange={(e) => setBannerForm({ ...bannerForm, status: e.target.value })}>
              <option value="draft">پیش‌نشان</option>
              <option value="published">منتشر شده</option>
            </select>
            <input style={inline()} placeholder="ترتیب" value={bannerForm.sortOrder} onChange={(e) => setBannerForm({ ...bannerForm, sortOrder: e.target.value })} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Button variant="primary" onClick={() => void createBanner()} disabled={busy}>افزودن بنر</Button>
          </div>
        </Card>
      )}

      {canManageContent && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>دسته‌بندی‌ها</h3>
          {categories.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز دسته تعریف نشده.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 10 }}>
              <thead>
                <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                  <th style={{ padding: "6px 4px" }}>کلید</th>
                  <th style={{ padding: "6px 4px" }}>نام</th>
                  <th style={{ padding: "6px 4px" }}>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                    <td style={{ padding: "6px 4px", fontFamily: "monospace" }}>{c.key}</td>
                    <td style={{ padding: "6px 4px" }}>{c.nameFa}</td>
                    <td style={{ padding: "6px 4px", display: "flex", gap: 6 }}>
                      <Button size="md" variant="ghost" onClick={() => void toggleCategory(c)} disabled={busy}>{c.isActive ? "غیرفعال" : "فعال"}</Button>
                      <Button size="md" variant="ghost" onClick={() => void removeCategory(c)} disabled={busy}>حذف</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
            <input style={inline()} placeholder="کلید (faq)" value={categoryForm.key} onChange={(e) => setCategoryForm({ ...categoryForm, key: e.target.value })} />
            <input style={inline()} placeholder="نام فارسی" value={categoryForm.nameFa} onChange={(e) => setCategoryForm({ ...categoryForm, nameFa: e.target.value })} />
            <input style={inline()} placeholder="توضیح (اختیاری)" value={categoryForm.descriptionFa} onChange={(e) => setCategoryForm({ ...categoryForm, descriptionFa: e.target.value })} />
            <input style={inline()} placeholder="ترتیب" value={categoryForm.sortOrder} onChange={(e) => setCategoryForm({ ...categoryForm, sortOrder: e.target.value })} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Button variant="primary" onClick={() => void createCategory()} disabled={busy}>افزودن دسته</Button>
          </div>
        </Card>
      )}

      {canManageContent && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>صفحات FAQ و راهنما</h3>
          {pages.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز صفحه تعریف نشده.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 10 }}>
              <thead>
                <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                  <th style={{ padding: "6px 4px" }}>کلید / اسلاگ</th>
                  <th style={{ padding: "6px 4px" }}>عنوان</th>
                  <th style={{ padding: "6px 4px" }}>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((p) => (
                  <tr key={p.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                    <td style={{ padding: "6px 4px", fontFamily: "monospace" }}>{p.key} / {p.slug}</td>
                    <td style={{ padding: "6px 4px" }}>{p.titleFa}</td>
                    <td style={{ padding: "6px 4px", display: "flex", gap: 6 }}>
                      <Button size="md" variant="ghost" onClick={() => void togglePage(p)} disabled={busy}>تبدیل وضعیت</Button>
                      <Button size="md" variant="ghost" onClick={() => void removePage(p)} disabled={busy}>حذف</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
            <input style={inline()} placeholder="کلید (faq_energy)" value={pageForm.key} onChange={(e) => setPageForm({ ...pageForm, key: e.target.value })} />
            <input style={inline()} placeholder="اسلاگ (faq-energy)" value={pageForm.slug} onChange={(e) => setPageForm({ ...pageForm, slug: e.target.value })} />
            <input style={inline()} placeholder="عنوان فارسی" value={pageForm.titleFa} onChange={(e) => setPageForm({ ...pageForm, titleFa: e.target.value })} />
            <select style={inline()} value={pageForm.status} onChange={(e) => setPageForm({ ...pageForm, status: e.target.value })}>
              <option value="draft">پیش‌نشان</option>
              <option value="published">منتشر شده</option>
            </select>
            <input style={inline()} placeholder="ترتیب" value={pageForm.sortOrder} onChange={(e) => setPageForm({ ...pageForm, sortOrder: e.target.value })} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Button variant="primary" onClick={() => void createPage()} disabled={busy}>افزودن صفحه</Button>
          </div>
        </Card>
      )}

      {canManageNotifications && (
        <Card>
          <h3 style={{ margin: "0 0 10px", fontWeight: 800, color: "var(--forest)" }}>اعلان‌ها</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginBottom: 10 }}>
            <select style={inline()} value={notifForm.audience} onChange={(e) => setNotifForm({ ...notifForm, audience: e.target.value })}>
              <option value="all">همه کاربران</option>
              <option value="plan">بر اساس پلن</option>
              <option value="activity">بر اساس فعالیت</option>
              <option value="manual_users">لیست دستی</option>
            </select>
            <input style={inline()} placeholder="عنوان" value={notifForm.titleFa} onChange={(e) => setNotifForm({ ...notifForm, titleFa: e.target.value })} />
            <input style={inline()} placeholder="متن" value={notifForm.bodyFa} onChange={(e) => setNotifForm({ ...notifForm, bodyFa: e.target.value })} />
            <select style={inline()} value={notifForm.channel} onChange={(e) => setNotifForm({ ...notifForm, channel: e.target.value })}>
              <option value="inapp">درون‌اپ</option>
              <option value="push">push</option>
              <option value="sms">SMS</option>
            </select>
            <input style={inline()} placeholder="زمان‌بندی (اختیاری)" value={notifForm.scheduledAt} onChange={(e) => setNotifForm({ ...notifForm, scheduledAt: e.target.value })} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <Button variant="primary" onClick={() => void sendNotification()} disabled={busy}>ارسال اعلان</Button>
          </div>
          {notifications.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>هنوز اعلان ارسال نشده.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "right", borderBottom: "1px solid var(--border, #d9e2d3)" }}>
                  <th style={{ padding: "6px 4px" }}>عنوان</th>
                  <th style={{ padding: "6px 4px" }}>گیرندگان</th>
                  <th style={{ padding: "6px 4px" }}>وضعیت</th>
                  <th style={{ padding: "6px 4px" }}>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {notifications.map((n) => (
                  <tr key={n.id} style={{ borderBottom: "1px solid var(--border, #eef2ec)" }}>
                    <td style={{ padding: "6px 4px" }}>{n.titleFa}</td>
                    <td style={{ padding: "6px 4px" }}>{n.audience}</td>
                    <td style={{ padding: "6px 4px" }}>
                      <Chip tone={n.status === "sent" ? "mint" : n.status === "scheduled" ? "water" : "neutral"}>{n.status}</Chip>
                    </td>
                    <td style={{ padding: "6px 4px", display: "flex", gap: 6 }}>
                      <Button size="md" variant="ghost" onClick={() => void sendNow(n)} disabled={busy}>ارسال</Button>
                      <Button size="md" variant="ghost" onClick={() => void removeNotification(n)} disabled={busy}>حذف</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </div>
  );
}
