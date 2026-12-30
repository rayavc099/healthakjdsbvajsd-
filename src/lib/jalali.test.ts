import { describe, expect, it } from "vitest";
import {
  ageInYearsAt,
  gregorianToJalali,
  isLeapJalaliYear,
  jalaliMonthLength,
  jalaliToGregorian,
  jalaliToISODate,
} from "./jalali";

describe("Jalali conversion anchors (known dates)", () => {
  it("Nowruz boundaries", () => {
    expect(jalaliToISODate(1403, 1, 1)).toBe("2024-03-20");
    expect(jalaliToISODate(1404, 1, 1)).toBe("2025-03-21");
    expect(jalaliToISODate(1405, 1, 1)).toBe("2026-03-21");
  });
  it("historical date 22 Bahman 1357 = 11 Feb 1979", () => {
    expect(jalaliToISODate(1357, 11, 22)).toBe("1979-02-11");
    expect(gregorianToJalali(1979, 2, 11)).toEqual({ jy: 1357, jm: 11, jd: 22 });
  });
  it("round-trips", () => {
    for (const [jy, jm, jd] of [[1370, 6, 15], [1403, 12, 30], [1404, 12, 29], [1399, 7, 1]] as const) {
      const g = jalaliToGregorian(jy, jm, jd);
      expect(gregorianToJalali(g.gy, g.gm, g.gd)).toEqual({ jy, jm, jd });
    }
  });
  it("leap years: 1403 leap, 1404 common", () => {
    expect(isLeapJalaliYear(1403)).toBe(true);
    expect(isLeapJalaliYear(1404)).toBe(false);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1404, 6)).toBe(31);
    expect(jalaliMonthLength(1404, 7)).toBe(30);
  });
  it("rejects invalid Jalali dates", () => {
    expect(() => jalaliToISODate(1404, 12, 30)).toThrow(RangeError);
    expect(() => jalaliToISODate(1404, 13, 1)).toThrow(RangeError);
  });
  it("age calculation", () => {
    expect(ageInYearsAt("2000-03-20", new Date(2026, 2, 19))).toBe(25);
    expect(ageInYearsAt("2000-03-20", new Date(2026, 2, 20))).toBe(26);
  });
});
