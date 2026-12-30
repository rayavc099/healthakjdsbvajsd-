import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  hashPassword,
  isValidEmail,
  normalizeIranPhone,
  verifyPassword,
  verifySessionToken,
} from "./auth";

describe("password hashing (scrypt)", () => {
  it("hashes and verifies, rejects wrong password", async () => {
    const stored = await hashPassword("correct-horse-42");
    expect(stored).not.toContain("correct-horse");
    expect(await verifyPassword("correct-horse-42", stored)).toBe(true);
    expect(await verifyPassword("wrong", stored)).toBe(false);
  });
});

describe("session token", () => {
  it("round-trips and expires", () => {
    const now = 1_700_000_000_000;
    const token = createSessionToken("user_1", now);
    expect(verifySessionToken(token, now + 1000)?.sub).toBe("user_1");
    expect(verifySessionToken(token, now + 31 * 24 * 3600 * 1000)).toBeNull();
  });
  it("rejects tampered tokens", () => {
    const token = createSessionToken("user_1");
    expect(verifySessionToken(token.slice(0, -3) + "xxx")).toBeNull();
    expect(verifySessionToken("garbage")).toBeNull();
    expect(verifySessionToken(undefined)).toBeNull();
  });
});

describe("normalizeIranPhone", () => {
  it("accepts common Iranian formats", () => {
    expect(normalizeIranPhone("09123456789")).toBe("+989123456789");
    expect(normalizeIranPhone("9123456789")).toBe("+989123456789");
    expect(normalizeIranPhone("+989123456789")).toBe("+989123456789");
    expect(normalizeIranPhone("00989123456789")).toBe("+989123456789");
    expect(normalizeIranPhone("۰۹۱۲۳۴۵۶۷۸۹")).toBe("+989123456789");
    expect(normalizeIranPhone("0912 345 6789")).toBe("+989123456789");
  });
  it("rejects non-mobile/invalid numbers", () => {
    expect(normalizeIranPhone("08123456789")).toBeNull();
    expect(normalizeIranPhone("123")).toBeNull();
    expect(normalizeIranPhone("")).toBeNull();
  });
});

describe("isValidEmail", () => {
  it("basic validation", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail("nope")).toBe(false);
  });
});
