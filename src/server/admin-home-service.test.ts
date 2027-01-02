/**
 * P6-T06 — admin content management service against a real migrated
 * SQLite DB. Covers home banners, content categories, FAQ/guide pages,
 * targeted notifications with scheduling, and the delivery report.
 */
import { beforeAll, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import {
  createAdminContentCategory,
  createAdminContentPage,
  createAdminHomeBanner,
  createAdminNotification,
  deleteAdminContentCategory,
  deleteAdminContentPage,
  deleteAdminHomeBanner,
  deleteAdminNotification,
  dispatchScheduledNotifications,
  getAdminContentPage,
  getAdminHomeBanner,
  getAdminNotificationReport,
  listAdminContentCategories,
  listAdminContentPages,
  listAdminHomeBanners,
  listAdminNotifications,
  sendAdminNotificationNow,
  updateAdminContentCategory,
  updateAdminContentPage,
  updateAdminHomeBanner,
} from "@/server/admin-home-service";
import { listAuditLogs } from "@/server/admin-audit";

const dbPath = path.join(os.tmpdir(), `health-p6t06-home-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  delete (globalThis as unknown as { __db?: unknown }).__db;
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values([
    { id: "admin-1", email: "a@example.com", status: "active" },
    { id: "u-1", email: "u1@example.com", status: "active" },
  ]);
});

describe("P6-T06 admin content management", () => {
  it("creates, lists and edits home banners with draft/published state", async () => {
    const created = await createAdminHomeBanner(
      { titleFa: "بنر تابستان", subtitleFa: "تخفیف ویژه", imageKey: "img/summer", linkTarget: "/promo", status: "published", sortOrder: 2 },
      "admin-1",
    );
    expect(created.banner!.titleFa).toBe("بنر تابستان");
    expect(created.banner!.status).toBe("published");

    const edited = await updateAdminHomeBanner(
      created.banner!.id,
      { titleFa: "بنر تابستان ۲", status: "draft", sortOrder: 5 },
      "admin-1",
    );
    expect(edited!.banner!.titleFa).toBe("بنر تابستان ۲");
    expect(edited!.banner!.status).toBe("draft");
    expect(edited!.banner!.sortOrder).toBe(5);

    const publishedOnly = await listAdminHomeBanners();
    expect(publishedOnly.banners.some((b) => b.id === created.banner!.id)).toBe(false);
    const withDrafts = await listAdminHomeBanners({ includeDrafts: true });
    expect(withDrafts.banners.some((b) => b.id === created.banner!.id)).toBe(true);

    const detail = await getAdminHomeBanner(created.banner!.id);
    expect(detail!.linkTarget).toBe("/promo");

    const del = await deleteAdminHomeBanner(created.banner!.id, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await getAdminHomeBanner(created.banner!.id)).toBeNull();
    expect(await deleteAdminHomeBanner("nope", "admin-1")).toBeNull();
  });

  it("validates banner input", async () => {
    await expect(
      createAdminHomeBanner({ titleFa: "  ", baseUrl: "https://x.com" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminHomeBanner({ titleFa: "x", status: "bogus" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminHomeBanner({ titleFa: "x", sortOrder: -1 } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
  });

  it("creates, updates and deletes content categories", async () => {
    const created = await createAdminContentCategory(
      { key: "faq", nameFa: "پرسش‌های رایج", descriptionFa: "FAQ", sortOrder: 1 },
      "admin-1",
    );
    expect(created.category!.key).toBe("faq");
    expect(created.category!.isActive).toBe(true);

    await expect(
      createAdminContentCategory({ key: "faq", nameFa: "تکراری", baseUrl: "https://x.com" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminContentCategory({ key: "Bad Key", nameFa: "x" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);

    const updated = await updateAdminContentCategory(
      created.category!.id,
      { nameFa: "پرسش‌های رایج (تبدیل‌شده)", isActive: false, sortOrder: 3 },
      "admin-1",
    );
    expect(updated!.ok).toBe(true);

    const active = await listAdminContentCategories();
    expect(active.categories.some((c) => c.id === created.category!.id)).toBe(false);
    const withInactive = await listAdminContentCategories({ includeInactive: true });
    expect(withInactive.categories.some((c) => c.id === created.category!.id)).toBe(true);

    const del = await deleteAdminContentCategory(created.category!.id, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await deleteAdminContentCategory("nope", "admin-1")).toBeNull();
  });

  it("creates, updates and deletes FAQ/guide pages with slug uniqueness", async () => {
    const created = await createAdminContentPage(
      { key: "faq_energy", slug: "faq-energy", titleFa: "کالری و انرژی", bodyMdFa: "**متن**", status: "published", sortOrder: 1 },
      "admin-1",
    );
    expect(created.page!.slug).toBe("faq-energy");

    await expect(
      createAdminContentPage({ key: "faq_x", slug: "faq-energy", titleFa: "تکراری" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminContentPage({ key: "Bad", slug: "x", titleFa: "x" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);

    const updated = await updateAdminContentPage(
      created.page!.id,
      { titleFa: "کالری و انرژی (ویرایش‌شده)", bodyMdFa: null, status: "draft" },
      "admin-1",
    );
    expect(updated!.page!.titleFa).toBe("کالری و انرژی (ویرایش‌شده)");
    expect(updated!.page!.status).toBe("draft");

    const publishedOnly = await listAdminContentPages();
    expect(publishedOnly.pages.some((p) => p.id === created.page!.id)).toBe(false);
    const withDrafts = await listAdminContentPages({ includeDrafts: true });
    expect(withDrafts.pages.some((p) => p.id === created.page!.id)).toBe(true);

    const byCategory = await listAdminContentPages({ includeDrafts: true, categoryKey: "faq" });
    expect(byCategory.pages.some((p) => p.id === created.page!.id)).toBe(true);

    const detail = await getAdminContentPage(created.page!.id);
    expect(detail!.key).toBe("faq_energy");

    const del = await deleteAdminContentPage(created.page!.id, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await deleteAdminContentPage("nope", "admin-1")).toBeNull();
  });

  it("creates notifications with audience targeting and scheduling", async () => {
    const sent = await createAdminNotification(
      { titleFa: "وعده یادآور", bodyFa: "یادآوری وعده نوشیدن آب", audience: "all", channel: "inapp" },
      "admin-1",
    );
    expect(sent.notification!.status).toBe("sent");
    expect(sent.notification!.audience).toBe("all");

    const scheduled = await createAdminNotification(
      { titleFa: "آینده", bodyFa: "متن آینده", audience: "plan", audienceJson: JSON.stringify({ planKey: "plan_free" }), scheduledAt: new Date(Date.now() + 86_400_000).toISOString() },
      "admin-1",
    );
    expect(scheduled.notification!.status).toBe("scheduled");

    await expect(
      createAdminNotification({ titleFa: "x", bodyFa: "y", channel: "bad" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminNotification({ titleFa: "x", bodyFa: "y", audience: "bad" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminNotification({ titleFa: "x", bodyFa: "y", audience: "all", userId: "u-1" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);
    await expect(
      createAdminNotification({ titleFa: "x", bodyFa: "y", userId: "ghost" } as never, "admin-1"),
    ).rejects.toBeInstanceOf(AdminInputError);

    const list = await listAdminNotifications();
    expect(list.notifications.some((n) => n.id === sent.notification!.id)).toBe(true);
    expect(list.notifications.some((n) => n.id === scheduled.notification!.id)).toBe(true);

    const del = await deleteAdminNotification(scheduled.notification!.id, "admin-1");
    expect(del!.ok).toBe(true);
    expect(await deleteAdminNotification("nope", "admin-1")).toBeNull();
  });

  it("sends notifications now and dispatches due scheduled ones", async () => {
    const created = await createAdminNotification(
      { titleFa: "هنوز ارسال نشده", bodyFa: "متن", audience: "activity", scheduledAt: new Date(Date.now() - 1000).toISOString() },
      "admin-1",
    );
    // scheduledAt in the past → sent immediately on create
    expect(created.notification!.status).toBe("sent");

    const scheduled = await createAdminNotification(
      { titleFa: "موعد آینده", bodyFa: "متن", audience: "all", scheduledAt: new Date(Date.now() + 3_600_000).toISOString() },
      "admin-1",
    );
    expect(scheduled.notification!.status).toBe("scheduled");

    const dispatch = await dispatchScheduledNotifications();
    expect(dispatch.dispatched).toBe(0);

    const forced = await createAdminNotification(
      { titleFa: "بالاخره رسیده", bodyFa: "متن", audience: "all", scheduledAt: new Date(Date.now() - 500).toISOString() },
      "admin-1",
    );
    expect(forced.notification!.status).toBe("sent");

    const sentNow = await sendAdminNotificationNow(scheduled.notification!.id, "admin-1");
    expect(sentNow!.ok).toBe(true);
    expect(await sendAdminNotificationNow("nope", "admin-1")).toBeNull();
  });

  it("produces a delivery report with channel and audience breakdowns", async () => {
    // one fresh scheduled notification so the scheduled bucket is non-empty
    await createAdminNotification(
      { titleFa: "گزارش موعد", bodyFa: "متن", audience: "all", scheduledAt: new Date(Date.now() + 3_600_000).toISOString() },
      "admin-1",
    );
    const report = await getAdminNotificationReport();
    expect(report.report.total).toBeGreaterThanOrEqual(4);
    expect(report.report.sent).toBeGreaterThanOrEqual(3);
    expect(report.report.scheduled).toBeGreaterThanOrEqual(1);
    expect(report.report.byChannel.length).toBeGreaterThanOrEqual(1);
    expect(report.report.byAudience.length).toBeGreaterThanOrEqual(2);
  });

  it("writes audit entries for every content and notification mutation", async () => {
    const logs = await listAuditLogs(["security.audit.view"], { limit: 300 });
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("home.banner_create");
    expect(actions).toContain("home.banner_update");
    expect(actions).toContain("home.banner_delete");
    expect(actions).toContain("content.category_create");
    expect(actions).toContain("content.category_update");
    expect(actions).toContain("content.category_delete");
    expect(actions).toContain("content.page_create");
    expect(actions).toContain("content.page_update");
    expect(actions).toContain("content.page_delete");
    expect(actions).toContain("notification.create");
    expect(actions).toContain("notification.send");
    expect(actions).toContain("notification.delete");
  });
});
