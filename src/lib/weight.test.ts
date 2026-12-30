import { describe, expect, it } from "vitest";
import {
  calendarMovingAverage,
  computeWeightTrend,
  dailyWeights,
  MAX_WEIGHT_KG,
  MIN_WEIGHT_KG,
  movingAverageSeries,
  validateWeight,
} from "./weight";

/**
 * Weight trend rules (P1-T08).
 * The spec forbids concluding anything from less than two weeks of data and
 * requires the moving average instead of single weigh-ins.
 */

const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;

describe("dailyWeights", () => {
  it("keeps one weigh-in per day", () => {
    const daily = dailyWeights([
      { measuredAt: `${day(1)}T06:00:00.000Z`, weightKg: 80 },
      { measuredAt: `${day(1)}T18:00:00.000Z`, weightKg: 80.6 },
      { measuredAt: `${day(2)}T06:00:00.000Z`, weightKg: 80.2 },
    ]);
    expect(daily).toHaveLength(2);
    expect(daily[0].date).toBe(day(1));
    expect(daily[1].date).toBe(day(2));
  });

  it("keeps the last weigh-in of the day whatever the input order", () => {
    const daily = dailyWeights([
      { measuredAt: `${day(1)}T18:00:00.000Z`, weightKg: 80.6 },
      { measuredAt: `${day(1)}T06:00:00.000Z`, weightKg: 80 },
    ]);
    expect(daily).toHaveLength(1);
    expect(daily[0].weightKg).toBe(80.6);
  });

  it("sorts the days ascending", () => {
    const daily = dailyWeights([
      { measuredAt: `${day(3)}T06:00:00.000Z`, weightKg: 79 },
      { measuredAt: `${day(1)}T06:00:00.000Z`, weightKg: 80 },
    ]);
    expect(daily.map((d) => d.date)).toEqual([day(1), day(3)]);
  });
});

describe("movingAverageSeries (7-day)", () => {
  it("averages the weigh-ins of the last seven days", () => {
    const daily = [
      { date: day(1), weightKg: 80 },
      { date: day(2), weightKg: 78 },
      { date: day(3), weightKg: 76 },
    ];
    const series = movingAverageSeries(daily);
    expect(series[0].movingAverageKg).toBe(80);
    expect(series[1].movingAverageKg).toBe(79);
    expect(series[2].movingAverageKg).toBeCloseTo(78, 1);
  });

  it("never uses more than seven points", () => {
    const daily = Array.from({ length: 20 }, (_, i) => ({ date: day(i + 1), weightKg: 80 - i * 0.1 }));
    const series = movingAverageSeries(daily);
    // The 20th point averages the last 7 values only.
    const expected = daily.slice(13, 20).reduce((a, d) => a + d.weightKg, 0) / 7;
    expect(series[19].movingAverageKg).toBeCloseTo(expected, 1);
  });

  it("uses a calendar window, so a gap does not widen the average", () => {
    // Three weigh-ins on day 1 and one on day 20: the 7-day calendar window of
    // day 20 must only contain day 20 itself, not the old measurement.
    const daily = [
      { date: day(1), weightKg: 80 },
      { date: day(2), weightKg: 80 },
      { date: day(3), weightKg: 80 },
      { date: day(20), weightKg: 78 },
    ];
    const series = movingAverageSeries(daily);
    expect(series[3].movingAverageKg).toBe(78);
  });
});

describe("calendarMovingAverage", () => {
  it("returns null when there is no data in the window", () => {
    const daily = [{ date: day(1), weightKg: 80 }];
    expect(calendarMovingAverage(daily, day(20))).toBeNull();
  });

  it("counts the points inside the window", () => {
    const daily = [
      { date: day(1), weightKg: 80 },
      { date: day(2), weightKg: 79 },
      { date: day(3), weightKg: 78 },
    ];
    const window = calendarMovingAverage(daily, day(3));
    expect(window?.points).toBe(3);
    expect(window?.average).toBeCloseTo(79, 1);
  });
});

describe("computeWeightTrend", () => {
  it("says nothing when there is no data", () => {
    const { trend } = computeWeightTrend([]);
    expect(trend.direction).toBe("unknown");
    expect(trend.changePerWeekKg).toBeNull();
    expect(trend.confidence).toBe("low");
    expect(trend.messageFa).toContain("داده کافی");
  });

  it("refuses to conclude from a single weigh-in", () => {
    const { trend } = computeWeightTrend([{ measuredAt: `${day(1)}T06:00:00.000Z`, weightKg: 80 }]);
    expect(trend.direction).toBe("unknown");
  });

  it("refuses to conclude from one week of data", () => {
    const entries = Array.from({ length: 7 }, (_, i) => ({
      measuredAt: `${day(i + 1)}T06:00:00.000Z`,
      weightKg: 80 - i * 0.1,
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("unknown");
    expect(trend.confidence).toBe("low");
    expect(trend.messageFa).toContain("دو هفته");
  });

  it("mentions that short-term change is mostly water and glycogen", () => {
    const entries = Array.from({ length: 7 }, (_, i) => ({
      measuredAt: `${day(i + 1)}T06:00:00.000Z`,
      weightKg: 80 - i * 0.1,
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.messageFa).toContain("آب");
  });

  it("reports a downward trend after three weeks", () => {
    const entries = Array.from({ length: 21 }, (_, i) => ({
      measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
      weightKg: 80 - i * 0.1,
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("down");
    expect(trend.changePerWeekKg).toBeLessThan(0);
    expect(trend.confidence).toBe("high");
    expect(trend.dayCount).toBe(21);
  });

  it("reports an upward trend after three weeks", () => {
    const entries = Array.from({ length: 21 }, (_, i) => ({
      measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
      weightKg: 80 + i * 0.1,
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("up");
    expect(trend.changePerWeekKg).toBeGreaterThan(0);
  });

  it("calls a stable weight flat", () => {
    const entries = Array.from({ length: 20 }, (_, i) => ({
      measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
      weightKg: 80 + (i % 2 === 0 ? 0.05 : -0.05),
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("flat");
  });

  it("gives medium confidence with two weeks of daily weigh-ins", () => {
    const entries = Array.from({ length: 15 }, (_, i) => ({
      measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
      weightKg: 80 - i * 0.05,
    }));
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("down");
    expect(trend.confidence).toBe("medium");
  });

  it("refuses to conclude when the recent window has too few weigh-ins", () => {
    // 20 daily weigh-ins, then a long gap: the last calendar window holds
    // only the newest entry, so no weekly trend may be claimed.
    const entries = [
      ...Array.from({ length: 20 }, (_, i) => ({
        measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
        weightKg: 80 - i * 0.1,
      })),
      { measuredAt: "2026-12-27T06:00:00.000Z", weightKg: 74.5 },
    ];
    const { trend } = computeWeightTrend(entries);
    expect(trend.direction).toBe("unknown");
    expect(trend.changePerWeekKg).toBeNull();
    expect(trend.messageFa).toContain("داده بیشتری");
  });

  it("mentions the goal weight when there is one", () => {
    const entries = Array.from({ length: 21 }, (_, i) => ({
      measuredAt: `2026-12-${String(i + 1).padStart(2, "0")}T06:00:00.000Z`,
      weightKg: 80 - i * 0.1,
    }));
    const { trend } = computeWeightTrend(entries, { goalWeightKg: 68 });
    expect(trend.messageFa).toContain("۶۸");
  });
});

describe("validateWeight", () => {
  it("accepts a realistic weight", () => {
    const r = validateWeight(75.4);
    expect(r.valid).toBe(true);
    expect(r.value).toBe(75.4);
  });

  it("rounds to one decimal", () => {
    expect(validateWeight(75.46).value).toBe(75.5);
  });

  it("rejects nonsense values", () => {
    expect(validateWeight("abc").valid).toBe(false);
    expect(validateWeight(MIN_WEIGHT_KG - 1).valid).toBe(false);
    expect(validateWeight(MAX_WEIGHT_KG + 1).valid).toBe(false);
    expect(validateWeight(0).valid).toBe(false);
  });

  it("gives a Persian message", () => {
    expect(validateWeight(10).messageFa).toContain("کیلوگرم");
  });
});
