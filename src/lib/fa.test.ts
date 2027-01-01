import { describe, expect, it } from "vitest";
import { faSearchKey, formatFaNumber, normalizeFaText, parseFaNumber, smoothFaText, toFaDigits } from "./fa";

describe("toFaDigits", () => {
  it("converts latin digits and separators", () => {
    expect(toFaDigits("1250.5")).toBe("۱۲۵۰٫۵");
    expect(toFaDigits("1,250")).toBe("۱٬۲۵۰");
  });
});

describe("formatFaNumber", () => {
  it("groups thousands and rounds by default", () => {
    expect(formatFaNumber(2100)).toBe("۲٬۱۰۰");
    expect(formatFaNumber(999.6)).toBe("۱٬۰۰۰");
  });
  it("supports decimals", () => {
    expect(formatFaNumber(24.5, { decimals: 1 })).toBe("۲۴٫۵");
  });
  it("can disable grouping (e.g. BMI display)", () => {
    expect(formatFaNumber(1250, { thousandSeparator: false })).toBe("۱۲۵۰");
  });
});

describe("parseFaNumber", () => {
  it("parses Persian digits with decimal separator", () => {
    expect(parseFaNumber("۲۴٫۵")).toBe(24.5);
    expect(parseFaNumber("۱۷۵")).toBe(175);
  });
  it("parses grouped and latin input", () => {
    expect(parseFaNumber("۲٬۱۰۰")).toBe(2100);
    expect(parseFaNumber("2100")).toBe(2100);
    expect(parseFaNumber(" ۷۰.۵ ")).toBe(70.5);
  });
  it("rejects garbage", () => {
    expect(parseFaNumber("")).toBeNull();
    expect(parseFaNumber("abc")).toBeNull();
  });
});

describe("normalizeFaText (food search)", () => {
  it("unifies ZWNJ and space spellings", () => {
    expect(normalizeFaText("نیم‌فاصله")).toBe(normalizeFaText("نیم فاصله"));
    expect(normalizeFaText("ته‌دیگ")).toBe("ته دیگ");
  });
  it("maps Arabic letters to Persian", () => {
    expect(normalizeFaText("يك كتاب")).toBe("یک کتاب");
    expect(normalizeFaText("مدرسة")).toBe("مدرسه");
  });
  it("lowercases latin and collapses whitespace", () => {
    expect(normalizeFaText("  Cooked   Rice ")).toBe("cooked rice");
  });
});

describe("faSearchKey (compact food-search key)", () => {
  it("collapses ZWNJ, space and no-space spellings to one key", () => {
    expect(faSearchKey("برنج پخته")).toBe("برنجپخته");
    expect(faSearchKey("برنج‌پخته")).toBe("برنجپخته");
    expect(faSearchKey("برنجپخته")).toBe("برنجپخته");
  });
  it("maps Arabic letters before removing spaces", () => {
    expect(faSearchKey("كباب")).toBe(faSearchKey("کباب"));
  });
  it("keeps latin text searchable", () => {
    expect(faSearchKey("Cooked Rice")).toBe("cookedrice");
  });
  it("is empty for blank input", () => {
    expect(faSearchKey("   ")).toBe("");
  });
});

describe("smoothFaText (P4-T07 display character smoothing)", () => {
  it("converts ASCII double quotes to alternating Persian « »", () => {
    expect(smoothFaText('گفت "کالری" و "پروتئین"')).toBe("گفت «کالری» و «پروتئین»");
  });
  it("converts ASCII single quotes to Persian curly quotes", () => {
    expect(smoothFaText("وعده‌ی 'غذا'")).toBe("وعده‌ی ‘غذا’");
  });
  it("collapses stray whitespace to a single space", () => {
    expect(smoothFaText("  کالری   امروز  ")).toBe("کالری امروز");
  });
  it("preserves ZWNJ inside food names", () => {
    expect(smoothFaText("عدس‌پلو وته‌دیگ")).toBe("عدس‌پلو وته‌دیگ");
  });
  it("removes space before closing punctuation and keeps one after opening quotes", () => {
    expect(smoothFaText("انرژی  «هدف»")).toBe("انرژی «هدف»");
  });
  it("keeps digits and units intact", () => {
    expect(smoothFaText("۱۵۰۰ کالری و ۸ گرم پروتئین")).toBe("۱۵۰۰ کالری و ۸ گرم پروتئین");
  });
  it("is empty for blank input", () => {
    expect(smoothFaText("   ")).toBe("");
  });
});
