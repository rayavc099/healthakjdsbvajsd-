/**
 * Authentication primitives (P1-T01) — server only.
 * - Passwords: scrypt (node:crypto), salt per password.
 * - Session: compact HMAC-SHA256 signed token in an httpOnly cookie.
 *   Signing secret comes from AUTH_SECRET (server env); a dev fallback is
 *   used ONLY outside production, and production refuses to start without it.
 * - OTP codes are hashed with the same HMAC helper (never stored plain).
 */
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/data/db";
import { users } from "@/data/schema";

const scryptAsync = promisify(scrypt);
export const SESSION_COOKIE = "hp_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET env var is required in production");
  }
  return "dev-only-secret-change-me";
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function signPayload(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

/** Hash any secret (OTP code) for storage/comparison. */
export function hashSecret(value: string): string {
  return signPayload(value);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
}

export function createSessionToken(userId: string, nowMs = Date.now()): string {
  const payload: SessionPayload = { sub: userId, iat: nowMs, exp: nowMs + SESSION_TTL_MS };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${signPayload(body)}`;
}

export function verifySessionToken(token: string | undefined, nowMs = Date.now()): SessionPayload | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = signPayload(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf-8")) as SessionPayload;
    if (!payload.sub || payload.exp <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string) {
  const store = await cookies();
  store.set(SESSION_COOKIE, createSessionToken(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function getCurrentUser() {
  const store = await cookies();
  const payload = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!payload) return null;
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
  if (!user || user.deletedAt || user.status !== "active") return null;
  return user;
}

/** Normalize Iranian mobile numbers to E.164 (+98…). Accepts fa/latin digits, 09…, 989…, +98…. */
export function normalizeIranPhone(raw: string): string | null {
  if (!raw) return null;
  let s = String(raw).trim()
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s()-]/g, "");
  if (s.startsWith("0098")) s = "+98" + s.slice(4);
  if (/^98\d{10}$/.test(s)) s = "+" + s;
  if (/^9\d{9}$/.test(s)) s = "+98" + s;
  if (/^09\d{9}$/.test(s)) s = "+98" + s.slice(1);
  return /^\+989\d{9}$/.test(s) ? s : null;
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(raw).trim());
}
