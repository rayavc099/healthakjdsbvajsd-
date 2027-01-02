/**
 * Admin dashboard summary (P6-T01, spec 13).
 *
 * A read-only overview of the whole system: user counts and DAU/MAU from
 * real activity data, AI consumption and cost from the gateway logs, and
 * error counts. Every number comes from real rows — nothing is invented.
 */

import { and, desc, eq, gte, isNull, lte, lt, sql } from "drizzle-orm";
import { getDb } from "@/data/db";
import { aiUsageLogs, users } from "@/data/schema";

export interface AdminDashboard {
  users: {
    total: number;
    active: number;
    suspended: number;
    newToday: number;
  };
  activity: {
    /** Users active in the last 24h (by lastActiveAt). */
    dau: number;
    /** Users active in the last 30 days. */
    mau: number;
  };
  ai: {
    /** AI requests in the last 30 days, by feature. */
    requests30d: number;
    requestsByFeature: Array<{ feature: string; count: number }>;
    /** Total cost in micro-USD over the last 30 days. */
    costMicroUsd30d: number;
    costByProvider: Array<{ provider: string; costMicroUsd: number }>;
  };
  errors: {
    /** AI requests that failed in the last 24h. */
    aiErrors24h: number;
    aiErrorsByCode: Array<{ errorCode: string; count: number }>;
  };
  generatedAt: string;
}

function startOfDayIso(tz: string, now: Date): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(now);
}

/**
 * Build the dashboard summary. `now` is injectable for deterministic tests.
 */
export async function buildAdminDashboard(
  timeZone: string,
  now: Date = new Date(),
): Promise<AdminDashboard> {
  const db = getDb();

  const userCounts = await db
    .select({
      total: sql<number>`count(*)`,
      active: sql<number>`sum(case when ${users.status} = 'active' then 1 else 0 end)`,
      suspended: sql<number>`sum(case when ${users.status} = 'suspended' then 1 else 0 end)`,
    })
    .from(users)
    .where(isNull(users.deletedAt));

  const todayIso = startOfDayIso(timeZone, now);
  const now24 = new Date(now.getTime() - 24 * 3600 * 1000);
  const now30 = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

  const todayStart = new Date(`${todayIso}T00:00:00.000Z`);
  const todayEnd = new Date(todayStart.getTime() + 86_400_000);
  const [newTodayRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(gte(users.createdAt, todayStart), lt(users.createdAt, todayEnd)));

  const [dauRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(gte(users.lastActiveAt, now24), lte(users.lastActiveAt, now)));

  const [mauRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(gte(users.lastActiveAt, now30), lte(users.lastActiveAt, now)));

  const usageRows = await db
    .select({
      feature: aiUsageLogs.feature,
      provider: aiUsageLogs.provider,
      costMicroUsd: aiUsageLogs.costMicroUsd,
      status: aiUsageLogs.status,
      errorCode: aiUsageLogs.errorCode,
      createdAt: aiUsageLogs.createdAt,
    })
    .from(aiUsageLogs)
    .where(gte(aiUsageLogs.createdAt, now30))
    .orderBy(desc(aiUsageLogs.createdAt))
    .limit(2000);

  const featureCounts = new Map<string, number>();
  const providerCosts = new Map<string, number>();
  let requests30d = 0;
  let costMicroUsd30d = 0;
  for (const row of usageRows) {
    requests30d += 1;
    featureCounts.set(row.feature, (featureCounts.get(row.feature) ?? 0) + 1);
    providerCosts.set(row.provider, (providerCosts.get(row.provider) ?? 0) + (row.costMicroUsd ?? 0));
    costMicroUsd30d += row.costMicroUsd ?? 0;
  }

  const errorRows = usageRows.filter(
    (r) => r.status === "error" && r.createdAt.getTime() >= now24.getTime(),
  );
  const errorCodes = new Map<string, number>();
  for (const row of errorRows) {
    const code = row.errorCode ?? "unknown";
    errorCodes.set(code, (errorCodes.get(code) ?? 0) + 1);
  }

  return {
    users: {
      total: userCounts[0].total,
      active: userCounts[0].active ?? 0,
      suspended: userCounts[0].suspended ?? 0,
      newToday: newTodayRow?.count ?? 0,
    },
    activity: {
      dau: dauRow?.count ?? 0,
      mau: mauRow?.count ?? 0,
    },
    ai: {
      requests30d,
      requestsByFeature: [...featureCounts.entries()]
        .map(([feature, count]) => ({ feature, count }))
        .sort((a, b) => b.count - a.count),
      costMicroUsd30d,
      costByProvider: [...providerCosts.entries()]
        .map(([provider, costMicroUsd]) => ({ provider, costMicroUsd }))
        .sort((a, b) => b.costMicroUsd - a.costMicroUsd),
    },
    errors: {
      aiErrors24h: errorRows.length,
      aiErrorsByCode: [...errorCodes.entries()]
        .map(([errorCode, count]) => ({ errorCode, count }))
        .sort((a, b) => b.count - a.count),
    },
    generatedAt: now.toISOString(),
  };
}
