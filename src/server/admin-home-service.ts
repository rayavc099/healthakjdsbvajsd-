/**
 * P6-T06 — admin content management (home banners, content categories,
 * FAQ/guide pages) and targeted notifications with scheduling + delivery
 * report (spec 13).
 *
 * Banners and categories carry draft/published status like content_pages;
 * every mutation is audited. Notifications support audience targeting
 * (all / plan / activity / manual user list) and scheduling (scheduledAt
 * in the future flips status to `scheduled`; sending happens at dispatch
 * time, and the delivery report counts sent/failed per channel).
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { contentCategories, contentPages, homeBanners, notifications, users } from "@/data/schema";
import { AdminInputError } from "@/server/admin-users-service";
import { writeAudit } from "@/server/admin-audit";

export const CONTENT_STATUSES = ["draft", "published"] as const;
export const NOTIFICATION_CHANNELS = ["inapp", "push", "sms"] as const;
export const NOTIFICATION_AUDIENCES = ["all", "plan", "activity", "manual_users"] as const;

function validateContentStatus(status: string): asserts status is "draft" | "published" {
  if (!(CONTENT_STATUSES as readonly string[]).includes(status)) {
    throw new AdminInputError("INVALID_CONTENT_STATUS", "وضعیت فقط draft یا published مجاز است.");
  }
}

function validateChannel(channel: string): asserts channel is "inapp" | "push" | "sms" {
  if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) {
    throw new AdminInputError("INVALID_CHANNEL", "کانال فقط inapp، push یا sms مجاز است.");
  }
}

function validateAudience(audience: string): asserts audience is "all" | "plan" | "activity" | "manual_users" {
  if (!(NOTIFICATION_AUDIENCES as readonly string[]).includes(audience)) {
    throw new AdminInputError("INVALID_AUDIENCE", "گیرندگان فقط all، plan، activity یا manual_users مجاز است.");
  }
}

/* -------------------------------------------------------------- banners */

export interface AdminHomeBanner {
  id: string;
  titleFa: string;
  subtitleFa: string | null;
  imageKey: string | null;
  linkTarget: string | null;
  status: string;
  sortOrder: number;
  updatedByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listAdminHomeBanners({ includeDrafts = false }: { includeDrafts?: boolean } = {}) {
  const db = getDb();
  const rows = await db
    .select()
    .from(homeBanners)
    .where(includeDrafts ? undefined : eq(homeBanners.status, "published"))
    .orderBy(desc(homeBanners.sortOrder), desc(homeBanners.createdAt));
  return {
    banners: rows.map((r) => ({
      ...r,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
  };
}

export async function getAdminHomeBanner(bannerId: string) {
  const db = getDb();
  const [row] = await db.select().from(homeBanners).where(eq(homeBanners.id, bannerId)).limit(1);
  if (!row) return null;
  return {
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export async function createAdminHomeBanner(
  input: { titleFa: string; subtitleFa?: string | null; imageKey?: string | null; linkTarget?: string | null; status?: string; sortOrder?: number },
  actorUserId: string,
) {
  const db = getDb();
  const titleFa = input.titleFa?.trim();
  if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان بنر الزامی است.");
  const status = input.status ?? "draft";
  validateContentStatus(status);
  if (input.sortOrder !== undefined && (!Number.isFinite(input.sortOrder) || input.sortOrder < 0)) {
    throw new AdminInputError("VALIDATION_ERROR", "ترتیب باید عدد غیرمنفی باشد.");
  }

  const [banner] = await db
    .insert(homeBanners)
    .values({
      id: randomUUID(),
      titleFa,
      subtitleFa: input.subtitleFa?.trim() || null,
      imageKey: input.imageKey?.trim() || null,
      linkTarget: input.linkTarget?.trim() || null,
      status,
      sortOrder: input.sortOrder ?? 0,
      updatedByAdminId: actorUserId,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "home.banner_create",
    entityType: "home_banner",
    entityId: banner.id,
    afterJson: { titleFa, status, sortOrder: input.sortOrder ?? 0 },
  });
  return { ok: true, banner: await getAdminHomeBanner(banner.id) };
}

export async function updateAdminHomeBanner(
  bannerId: string,
  input: { titleFa?: string; subtitleFa?: string | null; imageKey?: string | null; linkTarget?: string | null; status?: string; sortOrder?: number },
  actorUserId: string,
) {
  const db = getDb();
  const [existing] = await db.select().from(homeBanners).where(eq(homeBanners.id, bannerId)).limit(1);
  if (!existing) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date(), updatedByAdminId: actorUserId };
  const before: Record<string, unknown> = {};
  if (input.titleFa !== undefined) {
    const titleFa = input.titleFa.trim();
    if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان بنر الزامی است.");
    before.titleFa = existing.titleFa;
    patch.titleFa = titleFa;
  }
  if (input.subtitleFa !== undefined) {
    before.subtitleFa = existing.subtitleFa;
    patch.subtitleFa = input.subtitleFa?.trim() || null;
  }
  if (input.imageKey !== undefined) {
    before.imageKey = existing.imageKey;
    patch.imageKey = input.imageKey?.trim() || null;
  }
  if (input.linkTarget !== undefined) {
    before.linkTarget = existing.linkTarget;
    patch.linkTarget = input.linkTarget?.trim() || null;
  }
  if (input.status !== undefined) {
    validateContentStatus(input.status);
    before.status = existing.status;
    patch.status = input.status;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isFinite(input.sortOrder) || input.sortOrder < 0) {
      throw new AdminInputError("VALIDATION_ERROR", "ترتیب باید عدد غیرمنفی باشد.");
    }
    before.sortOrder = existing.sortOrder;
    patch.sortOrder = input.sortOrder;
  }

  await db.update(homeBanners).set(patch).where(eq(homeBanners.id, bannerId));
  await writeAudit({
    actorUserId,
    action: "home.banner_update",
    entityType: "home_banner",
    entityId: bannerId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true, banner: await getAdminHomeBanner(bannerId) };
}

export async function deleteAdminHomeBanner(bannerId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(homeBanners).where(eq(homeBanners.id, bannerId)).limit(1);
  if (!existing) return null;
  await db.delete(homeBanners).where(eq(homeBanners.id, bannerId));
  await writeAudit({
    actorUserId,
    action: "home.banner_delete",
    entityType: "home_banner",
    entityId: bannerId,
    beforeJson: { titleFa: existing.titleFa, status: existing.status },
  });
  return { ok: true };
}

/* ------------------------------------------------------------ categories */

export interface AdminContentCategory {
  id: string;
  key: string;
  nameFa: string;
  descriptionFa: string | null;
  sortOrder: number;
  isActive: boolean;
  updatedByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function listAdminContentCategories({ includeInactive = false }: { includeInactive?: boolean } = {}) {
  const db = getDb();
  const rows = await db
    .select()
    .from(contentCategories)
    .where(includeInactive ? undefined : eq(contentCategories.isActive, true))
    .orderBy(desc(contentCategories.sortOrder), desc(contentCategories.nameFa));
  return {
    categories: rows.map((r) => ({
      ...r,
      isActive: Boolean(r.isActive),
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
  };
}

export async function createAdminContentCategory(
  input: { key: string; nameFa: string; descriptionFa?: string | null; sortOrder?: number; isActive?: boolean },
  actorUserId: string,
) {
  const db = getDb();
  const key = input.key?.trim().toLowerCase();
  const nameFa = input.nameFa?.trim();
  if (!key || !nameFa) throw new AdminInputError("VALIDATION_ERROR", "کلید و نام دسته الزامی هستند.");
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    throw new AdminInputError("INVALID_CATEGORY_KEY", "کلید دسته فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
  }
  const [existing] = await db.select({ id: contentCategories.id }).from(contentCategories).where(eq(contentCategories.key, key)).limit(1);
  if (existing) throw new AdminInputError("CATEGORY_EXISTS", "دسته با این کلید قبلاً وجود دارد.");

  const [category] = await db
    .insert(contentCategories)
    .values({
      id: randomUUID(),
      key,
      nameFa,
      descriptionFa: input.descriptionFa?.trim() || null,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
      updatedByAdminId: actorUserId,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "content.category_create",
    entityType: "content_category",
    entityId: category.id,
    afterJson: { key, nameFa, sortOrder: input.sortOrder ?? 0 },
  });
  return { ok: true, category: { ...category, isActive: Boolean(category.isActive), createdAt: new Date(category.createdAt).toISOString(), updatedAt: new Date(category.updatedAt).toISOString() } };
}

export async function updateAdminContentCategory(
  categoryId: string,
  input: { key?: string; nameFa?: string; descriptionFa?: string | null; sortOrder?: number; isActive?: boolean },
  actorUserId: string,
) {
  const db = getDb();
  const [existing] = await db.select().from(contentCategories).where(eq(contentCategories.id, categoryId)).limit(1);
  if (!existing) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date(), updatedByAdminId: actorUserId };
  const before: Record<string, unknown> = {};
  if (input.key !== undefined) {
    const key = input.key.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(key)) {
      throw new AdminInputError("INVALID_CATEGORY_KEY", "کلید دسته فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
    }
    const [dup] = await db.select({ id: contentCategories.id }).from(contentCategories).where(eq(contentCategories.key, key)).limit(1);
    if (dup && dup.id !== categoryId) throw new AdminInputError("CATEGORY_EXISTS", "دسته با این کلید قبلاً وجود دارد.");
    before.key = existing.key;
    patch.key = key;
  }
  if (input.nameFa !== undefined) {
    const nameFa = input.nameFa.trim();
    if (!nameFa) throw new AdminInputError("VALIDATION_ERROR", "نام دسته الزامی است.");
    before.nameFa = existing.nameFa;
    patch.nameFa = nameFa;
  }
  if (input.descriptionFa !== undefined) {
    before.descriptionFa = existing.descriptionFa;
    patch.descriptionFa = input.descriptionFa?.trim() || null;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isFinite(input.sortOrder) || input.sortOrder < 0) {
      throw new AdminInputError("VALIDATION_ERROR", "ترتیب باید عدد غیرمنفی باشد.");
    }
    before.sortOrder = existing.sortOrder;
    patch.sortOrder = input.sortOrder;
  }
  if (input.isActive !== undefined) {
    before.isActive = existing.isActive;
    patch.isActive = input.isActive;
  }

  await db.update(contentCategories).set(patch).where(eq(contentCategories.id, categoryId));
  await writeAudit({
    actorUserId,
    action: "content.category_update",
    entityType: "content_category",
    entityId: categoryId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true };
}

export async function deleteAdminContentCategory(categoryId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(contentCategories).where(eq(contentCategories.id, categoryId)).limit(1);
  if (!existing) return null;
  await db.delete(contentCategories).where(eq(contentCategories.id, categoryId));
  await writeAudit({
    actorUserId,
    action: "content.category_delete",
    entityType: "content_category",
    entityId: categoryId,
    beforeJson: { key: existing.key, nameFa: existing.nameFa },
  });
  return { ok: true };
}

/* -------------------------------------------------------- content pages */

export async function listAdminContentPages({ includeDrafts = false, categoryKey = "" }: { includeDrafts?: boolean; categoryKey?: string } = {}) {
  const db = getDb();
  const rows = await db
    .select()
    .from(contentPages)
    .where(includeDrafts ? undefined : eq(contentPages.status, "published"))
    .orderBy(desc(contentPages.sortOrder), desc(contentPages.titleFa));
  const pages = rows.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt).toISOString(),
    updatedAt: new Date(r.updatedAt).toISOString(),
  }));
  const filtered = categoryKey ? pages.filter((p) => p.key.startsWith(`${categoryKey}_`)) : pages;
  return { pages: filtered };
}

export async function getAdminContentPage(pageId: string) {
  const db = getDb();
  const [row] = await db.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1);
  if (!row) return null;
  return {
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export async function createAdminContentPage(
  input: { key: string; slug: string; titleFa: string; bodyMdFa?: string | null; status?: string; sortOrder?: number },
  actorUserId: string,
) {
  const db = getDb();
  const key = input.key?.trim();
  const slug = input.slug?.trim();
  const titleFa = input.titleFa?.trim();
  if (!key || !slug || !titleFa) throw new AdminInputError("VALIDATION_ERROR", "کلید، اسلاگ و عنوان الزامی هستند.");
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    throw new AdminInputError("INVALID_PAGE_KEY", "کلید صفحه فقط حرف کوچک انگلیسی، عدد و زیرخط مجاز است.");
  }
  const status = input.status ?? "draft";
  validateContentStatus(status);
  const [dupKey] = await db.select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.key, key)).limit(1);
  if (dupKey) throw new AdminInputError("PAGE_EXISTS", "صفحه با این کلید قبلاً وجود دارد.");
  const [dupSlug] = await db.select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.slug, slug)).limit(1);
  if (dupSlug) throw new AdminInputError("SLUG_EXISTS", "این اسلاگ قبلاً وجود دارد.");

  const [page] = await db
    .insert(contentPages)
    .values({
      id: randomUUID(),
      key,
      slug,
      titleFa,
      bodyMdFa: input.bodyMdFa ?? null,
      status,
      sortOrder: input.sortOrder ?? 0,
      updatedByAdminId: actorUserId,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "content.page_create",
    entityType: "content_page",
    entityId: page.id,
    afterJson: { key, slug, titleFa, status },
  });
  return { ok: true, page: await getAdminContentPage(page.id) };
}

export async function updateAdminContentPage(
  pageId: string,
  input: { slug?: string; titleFa?: string; bodyMdFa?: string | null; status?: string; sortOrder?: number },
  actorUserId: string,
) {
  const db = getDb();
  const [existing] = await db.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1);
  if (!existing) return null;

  const patch: Record<string, unknown> = { updatedAt: new Date(), updatedByAdminId: actorUserId };
  const before: Record<string, unknown> = {};
  if (input.slug !== undefined) {
    const slug = input.slug.trim();
    if (!slug) throw new AdminInputError("VALIDATION_ERROR", "اسلاگ الزامی است.");
    const [dup] = await db.select({ id: contentPages.id }).from(contentPages).where(eq(contentPages.slug, slug)).limit(1);
    if (dup && dup.id !== pageId) throw new AdminInputError("SLUG_EXISTS", "این اسلاگ قبلاً وجود دارد.");
    before.slug = existing.slug;
    patch.slug = slug;
  }
  if (input.titleFa !== undefined) {
    const titleFa = input.titleFa.trim();
    if (!titleFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان الزامی است.");
    before.titleFa = existing.titleFa;
    patch.titleFa = titleFa;
  }
  if (input.bodyMdFa !== undefined) {
    before.bodyMdFa = existing.bodyMdFa;
    patch.bodyMdFa = input.bodyMdFa;
  }
  if (input.status !== undefined) {
    validateContentStatus(input.status);
    before.status = existing.status;
    patch.status = input.status;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isFinite(input.sortOrder) || input.sortOrder < 0) {
      throw new AdminInputError("VALIDATION_ERROR", "ترتیب باید عدد غیرمنفی باشد.");
    }
    before.sortOrder = existing.sortOrder;
    patch.sortOrder = input.sortOrder;
  }

  await db.update(contentPages).set(patch).where(eq(contentPages.id, pageId));
  await writeAudit({
    actorUserId,
    action: "content.page_update",
    entityType: "content_page",
    entityId: pageId,
    beforeJson: before,
    afterJson: patch,
  });
  return { ok: true, page: await getAdminContentPage(pageId) };
}

export async function deleteAdminContentPage(pageId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(contentPages).where(eq(contentPages.id, pageId)).limit(1);
  if (!existing) return null;
  await db.delete(contentPages).where(eq(contentPages.id, pageId));
  await writeAudit({
    actorUserId,
    action: "content.page_delete",
    entityType: "content_page",
    entityId: pageId,
    beforeJson: { key: existing.key, slug: existing.slug, titleFa: existing.titleFa },
  });
  return { ok: true };
}

/* ----------------------------------------------------------- notifications */

export interface AdminNotificationView {
  id: string;
  userId: string | null;
  audience: string;
  audienceJson: unknown;
  titleFa: string;
  bodyFa: string;
  channel: string;
  scheduledAt: string | null;
  sentAt: string | null;
  status: string;
  createdByAdminId: string | null;
  createdAt: string;
}

export async function listAdminNotifications({ includeAll = false }: { includeAll?: boolean } = {}) {
  const db = getDb();
  const rows = await db
    .select()
    .from(notifications)
    .orderBy(desc(notifications.createdAt));
  const list = rows.map((r) => ({
    ...r,
    audienceJson: r.audienceJson ? safeParse(r.audienceJson) : null,
    scheduledAt: r.scheduledAt ? new Date(r.scheduledAt).toISOString() : null,
    sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
  const filtered = includeAll ? list : list.filter((n) => n.status !== "draft");
  return { notifications: filtered };
}

function safeParse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return raw; }
}

export async function createAdminNotification(
  input: {
    userId?: string | null;
    audience?: string;
    audienceJson?: string | null;
    titleFa: string;
    bodyFa: string;
    channel?: string;
    scheduledAt?: string | null;
  },
  actorUserId: string,
) {
  const db = getDb();
  const titleFa = input.titleFa?.trim();
  const bodyFa = input.bodyFa?.trim();
  if (!titleFa || !bodyFa) throw new AdminInputError("VALIDATION_ERROR", "عنوان و متن اعلان الزامی هستند.");
  const channel = input.channel ?? "inapp";
  validateChannel(channel);
  const audience = input.audience ?? (input.userId ? "manual_users" : "all");
  validateAudience(audience);
  if (input.userId) {
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (!exists) throw new AdminInputError("UNKNOWN_USER", "کاربر یافت نشد.");
  }
  if (audience !== "manual_users" && input.userId) {
    throw new AdminInputError("INVALID_AUDIENCE_USER", "ارسال به کاربر خاص فقط با گیرندگان manual_users مجاز است.");
  }
  const scheduledAt = input.scheduledAt?.trim() ? new Date(input.scheduledAt) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
    throw new AdminInputError("INVALID_SCHEDULE", "زمان‌بندی نامعتبر است.");
  }

  const status = scheduledAt && scheduledAt.getTime() > Date.now() ? "scheduled" : "sent";
  const [row] = await db
    .insert(notifications)
    .values({
      id: randomUUID(),
      userId: input.userId ?? null,
      audience,
      audienceJson: input.audienceJson ?? null,
      titleFa,
      bodyFa,
      channel,
      scheduledAt: scheduledAt ?? null,
      sentAt: status === "sent" ? new Date() : null,
      status,
      createdByAdminId: actorUserId,
    })
    .returning();

  await writeAudit({
    actorUserId,
    action: "notification.create",
    entityType: "notification",
    entityId: row.id,
    afterJson: { audience, channel, status, scheduledAt: input.scheduledAt ?? null },
  });
  return { ok: true, notification: { ...row, audienceJson: row.audienceJson ? safeParse(row.audienceJson) : null, scheduledAt: row.scheduledAt ? new Date(row.scheduledAt).toISOString() : null, sentAt: row.sentAt ? new Date(row.sentAt).toISOString() : null, createdAt: new Date(row.createdAt).toISOString() } };
}

export async function sendAdminNotificationNow(notificationId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(notifications).where(eq(notifications.id, notificationId)).limit(1);
  if (!existing) return null;
  await db.update(notifications).set({ status: "sent", sentAt: new Date() }).where(eq(notifications.id, notificationId));
  await writeAudit({
    actorUserId,
    action: "notification.send",
    entityType: "notification",
    entityId: notificationId,
    afterJson: { channel: existing.channel, audience: existing.audience },
  });
  return { ok: true };
}

export async function deleteAdminNotification(notificationId: string, actorUserId: string) {
  const db = getDb();
  const [existing] = await db.select().from(notifications).where(eq(notifications.id, notificationId)).limit(1);
  if (!existing) return null;
  await db.delete(notifications).where(eq(notifications.id, notificationId));
  await writeAudit({
    actorUserId,
    action: "notification.delete",
    entityType: "notification",
    entityId: notificationId,
    beforeJson: { titleFa: existing.titleFa, status: existing.status },
  });
  return { ok: true };
}

/* ------------------------------------------------- delivery report */

export async function getAdminNotificationReport() {
  const db = getDb();
  const rows = await db
    .select({
      total: sql<number>`count(*)`,
      sent: sql<number>`sum(case when ${notifications.status} = 'sent' then 1 else 0 end)`,
      scheduled: sql<number>`sum(case when ${notifications.status} = 'scheduled' then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${notifications.status} = 'failed' then 1 else 0 end)`,
      draft: sql<number>`sum(case when ${notifications.status} = 'draft' then 1 else 0 end)`,
    })
    .from(notifications);

  const byChannel = await db
    .select({
      channel: notifications.channel,
      total: sql<number>`count(*)`,
      sent: sql<number>`sum(case when ${notifications.status} = 'sent' then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${notifications.status} = 'failed' then 1 else 0 end)`,
    })
    .from(notifications)
    .groupBy(notifications.channel)
    .orderBy(desc(notifications.channel));

  const byAudience = await db
    .select({
      audience: notifications.audience,
      total: sql<number>`count(*)`,
      sent: sql<number>`sum(case when ${notifications.status} = 'sent' then 1 else 0 end)`,
    })
    .from(notifications)
    .groupBy(notifications.audience)
    .orderBy(desc(notifications.audience));

  const [summary] = rows;
  return {
    report: {
      total: Number(summary?.total ?? 0),
      sent: Number(summary?.sent ?? 0),
      scheduled: Number(summary?.scheduled ?? 0),
      failed: Number(summary?.failed ?? 0),
      draft: Number(summary?.draft ?? 0),
      byChannel: byChannel.map((r) => ({
        channel: r.channel,
        total: Number(r.total),
        sent: Number(r.sent ?? 0),
        failed: Number(r.failed ?? 0),
      })),
      byAudience: byAudience.map((r) => ({
        audience: r.audience,
        total: Number(r.total),
        sent: Number(r.sent ?? 0),
      })),
    },
  };
}

/**
 * Dispatch pass: flips `scheduled` notifications due now to `sent`.
 * Returns the number dispatched (kept side-effect-free and audit-free
 * for the scheduler; only the DB write + count matter).
 */
export async function dispatchScheduledNotifications() {
  const db = getDb();
  const due = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.status, "scheduled"), lte(notifications.scheduledAt, new Date())));
  if (due.length === 0) return { ok: true, dispatched: 0 };
  await db
    .update(notifications)
    .set({ status: "sent", sentAt: new Date() })
    .where(and(eq(notifications.status, "scheduled"), lte(notifications.scheduledAt, new Date())));
  return { ok: true, dispatched: due.length };
}
