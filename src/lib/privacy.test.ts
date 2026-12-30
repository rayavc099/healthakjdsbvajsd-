import { describe, expect, it } from "vitest";
import {
  CONSENT_DEFINITIONS,
  CONSENT_KEYS,
  CONSENT_POLICY_VERSION,
  defaultConsentStates,
  defaultUserSettings,
  evaluateConsentChange,
  formatMicroUsd,
  isConsentKey,
  isVolumeUnit,
  isWeightUnit,
  kgToLb,
  lbToKg,
  lToMl,
  mlToL,
  summarizeAiUsage,
  validateSettings,
} from "./privacy";

/**
 * Privacy & settings domain tests (P1-T09).
 *
 * The promise under test: optional consents are denied until the user says
 * yes, required consents cannot be silently revoked, and the export/usage
 * numbers come from real data.
 */
describe("unit preferences", () => {
  it("defaults to metric (Iran-first)", () => {
    expect(defaultUserSettings()).toEqual({ weightUnit: "kg", volumeUnit: "ml" });
  });

  it("recognises only supported units", () => {
    expect(isWeightUnit("kg")).toBe(true);
    expect(isWeightUnit("lb")).toBe(true);
    expect(isWeightUnit("oz")).toBe(false);
    expect(isVolumeUnit("ml")).toBe(true);
    expect(isVolumeUnit("l")).toBe(true);
    expect(isVolumeUnit("cup")).toBe(false);
  });

  it("converts weight both ways with the exact physical constant", () => {
    const kg = 75;
    const lb = kgToLb(kg);
    expect(lb).toBeCloseTo(165.3467, 4);
    expect(lbToKg(lb)).toBeCloseTo(kg, 9);
  });

  it("converts volume both ways", () => {
    expect(lToMl(1.5)).toBe(1500);
    expect(mlToL(1500)).toBe(1.5);
  });

  it("validates a settings patch and keeps the other field", () => {
    const result = validateSettings({ weightUnit: "lb" });
    expect(result.valid).toBe(true);
    expect(result.settings?.weightUnit).toBe("lb");
    // volumeUnit was not sent, so the default stands.
    expect(result.settings?.volumeUnit).toBe("ml");
  });

  it("rejects an unknown unit with a Persian message", () => {
    const result = validateSettings({ volumeUnit: "cup" as never });
    expect(result.valid).toBe(false);
    expect(result.settings).toBeNull();
    expect(result.issues[0].messageFa).toContain("واحد حجم");
  });
});

describe("consents", () => {
  it("knows only the documented consent keys", () => {
    for (const key of CONSENT_KEYS) expect(isConsentKey(key)).toBe(true);
    expect(isConsentKey("sell_my_data")).toBe(false);
  });

  it("denies every optional consent by default", () => {
    const states = defaultConsentStates();
    expect(states.health_data).toBe(true);
    expect(states.ai_personalization).toBe(false);
    expect(states.ai_training).toBe(false);
    expect(states.analytics).toBe(false);
    expect(states.marketing).toBe(false);
  });

  it("covers every consent key with a definition", () => {
    expect(CONSENT_DEFINITIONS.map((d) => d.key).sort()).toEqual([...CONSENT_KEYS].sort());
    for (const def of CONSENT_DEFINITIONS) {
      expect(def.titleFa.length).toBeGreaterThan(0);
      expect(def.descriptionFa.length).toBeGreaterThan(0);
    }
  });

  it("refuses to revoke the required health-data consent", () => {
    const result = evaluateConsentChange({ key: "health_data", granted: false });
    expect(result.ok).toBe(false);
    expect(result.messageFa).toContain("حساب را حذف کنید");
  });

  it("allows granting and revoking an optional consent", () => {
    expect(evaluateConsentChange({ key: "ai_training", granted: true }).ok).toBe(true);
    expect(evaluateConsentChange({ key: "ai_training", granted: false }).ok).toBe(true);
  });

  it("uses a versioned consent policy", () => {
    expect(CONSENT_POLICY_VERSION).toMatch(/^v\d+$/);
  });
});

describe("AI usage summary", () => {
  const now = new Date("2026-12-27T12:00:00.000Z");

  it("counts today's requests and the last 30 days separately", () => {
    const summary = summarizeAiUsage({
      usage: [
        {
          feature: "chat",
          tokensIn: 100,
          tokensOut: 50,
          costMicroUsd: 10,
          createdAt: new Date("2026-12-27T08:00:00.000Z"),
        },
        {
          feature: "chat",
          tokensIn: 200,
          tokensOut: 100,
          costMicroUsd: 20,
          createdAt: new Date("2026-12-26T08:00:00.000Z"),
        },
        {
          feature: "photo_analysis",
          tokensIn: 10,
          tokensOut: 5,
          costMicroUsd: 5,
          createdAt: new Date("2026-11-01T08:00:00.000Z"),
        },
      ],
      now,
      dailyLimit: 10,
    });

    expect(summary.requestsToday).toBe(1);
    expect(summary.requestsLast30Days).toBe(2); // the November row is outside the window
    expect(summary.tokensInLast30Days).toBe(300);
    expect(summary.tokensOutLast30Days).toBe(150);
    expect(summary.costMicroUsdLast30Days).toBe(30);
    expect(summary.remainingToday).toBe(9);
    expect(summary.byFeature).toEqual([{ feature: "chat", requests: 2 }]);
  });

  it("reports no remaining cap when the plan has no limit", () => {
    const summary = summarizeAiUsage({ usage: [], now, dailyLimit: null });
    expect(summary.remainingToday).toBeNull();
    expect(summary.requestsToday).toBe(0);
    expect(summary.byFeature).toEqual([]);
  });

  it("never reports a negative remaining count", () => {
    const usage = Array.from({ length: 12 }, () => ({
      feature: "chat",
      tokensIn: 1,
      tokensOut: 1,
      costMicroUsd: 1,
      createdAt: new Date("2026-12-27T08:00:00.000Z"),
    }));
    const summary = summarizeAiUsage({ usage, now, dailyLimit: 10 });
    expect(summary.remainingToday).toBe(0);
  });

  it("formats the cost in Persian", () => {
    expect(formatMicroUsd(0)).toBe("۰");
    expect(formatMicroUsd(2_500_000)).toContain("دلار");
    expect(formatMicroUsd(500)).toContain("کمتر از");
  });
});
