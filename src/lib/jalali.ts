/**
 * Jalali (Persian) calendar conversion.
 * Implementation uses Intl's Persian calendar (ICU) as the conversion oracle —
 * the same calendar the fa-IR UI renders — so entry, storage and display can
 * never disagree. Verified against known anchors in jalali.test.ts.
 */
export const JALALI_MONTHS_FA = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
] as const;

const DAY_MS = 86_400_000;

function jalaliParts(date: Date): { jy: number; jm: number; jd: number } {
  const parts = new Intl.DateTimeFormat("en-u-ca-persian", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { jy: get("year"), jm: get("month"), jd: get("day") };
}

export function gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  return jalaliParts(new Date(Date.UTC(gy, gm - 1, gd)));
}

/** Gregorian epoch-ms of 1 Farvardin of Jalali year jy (searched around 20 March). */
function nowruzMs(jy: number): number {
  const gy = jy + 621;
  const start = Date.UTC(gy, 2, 18); // 18 March
  for (let i = 0; i < 7; i++) {
    const ms = start + i * DAY_MS;
    const p = jalaliParts(new Date(ms));
    if (p.jy === jy && p.jm === 1 && p.jd === 1) return ms;
  }
  throw new RangeError(`Nowruz not found for Jalali year ${jy}`);
}

export function isLeapJalaliYear(jy: number): boolean {
  return Math.round((nowruzMs(jy + 1) - nowruzMs(jy)) / DAY_MS) === 366;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaliYear(jy) ? 30 : 29;
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  if (jm < 1 || jm > 12) throw new RangeError(`invalid Jalali month: ${jm}`);
  if (jd < 1 || jd > jalaliMonthLength(jy, jm)) throw new RangeError(`invalid Jalali day: ${jy}/${jm}/${jd}`);
  const dayIndex = jm <= 6 ? (jm - 1) * 31 + (jd - 1) : 186 + (jm - 7) * 30 + (jd - 1);
  const d = new Date(nowruzMs(jy) + dayIndex * DAY_MS);
  return { gy: d.getUTCFullYear(), gm: d.getUTCMonth() + 1, gd: d.getUTCDate() };
}

export function jalaliToISODate(jy: number, jm: number, jd: number): string {
  const { gy, gm, gd } = jalaliToGregorian(jy, jm, jd);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${gy}-${p(gm)}-${p(gd)}`;
}

/** Full years between an ISO birth date and `now` (age for formulas). */
export function ageInYearsAt(isoBirthDate: string, now: Date = new Date()): number {
  const [by, bm, bd] = isoBirthDate.split("-").map(Number);
  let age = now.getFullYear() - by;
  const m = now.getMonth() + 1;
  if (m < bm || (m === bm && now.getDate() < bd)) age -= 1;
  return age;
}
