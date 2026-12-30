import { eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { userGoals, userProfiles, users, type UserRow } from "@/data/schema";

export function toPublicUser(user: UserRow) {
  return {
    id: user.id,
    phone: user.phone,
    email: user.email,
    displayName: user.displayName,
    timezone: user.timezone,
    locale: user.locale,
    createdAt: user.createdAt,
  };
}

export async function getOrCreateUserByPhone(phone: string): Promise<UserRow> {
  const db = getDb();
  const [existing] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  if (existing) {
    await db.update(users).set({ lastActiveAt: new Date() }).where(eq(users.id, existing.id));
    return { ...existing, lastActiveAt: new Date() };
  }
  const [created] = await db
    .insert(users)
    .values({ id: crypto.randomUUID(), phone, status: "active", lastActiveAt: new Date() })
    .returning();
  return created;
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase().trim())).limit(1);
  return user ?? null;
}

export async function getProfileByUserId(userId: string) {
  const db = getDb();
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  return profile ?? null;
}

export async function getCurrentGoalRow(userId: string) {
  const db = getDb();
  const all = await db.select().from(userGoals).where(eq(userGoals.userId, userId));
  return (
    all
      .filter((g) => g.supersededAt == null)
      .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null
  );
}

export async function isOnboardingRequired(userId: string): Promise<boolean> {
  const profile = await getProfileByUserId(userId);
  return profile == null;
}
