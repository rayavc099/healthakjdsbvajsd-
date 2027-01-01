/**
 * P4-T12 — the weight-goal trajectory line (هدف محرک + خط منبری).
 *
 * The trajectory is a conservative plan, never a promise: the weekly rate
 * stays inside a safe band, the anchor is a real weight, and nothing is
 * invented when the goal is missing.
 */
import { describe, expect, it } from "vitest";
import { buildWeightGoalLine, SAFE_WEEKLY_GAIN_KG, SAFE_WEEKLY_LOSE_KG } from "./weight";

describe("buildWeightGoalLine (P4-T12)", () => {
  it("builds a decreasing motivating trajectory for a lose goal", () => {
    const line = buildWeightGoalLine({
      anchorWeightKg: 75,
      anchorDate: "2026-12-01",
      targetWeightKg: 70,
      goalType: "lose",
    });
    expect(line.available).toBe(true);
    expect(line.anchorWeightKg).toBe(75);
    expect(line.anchorDate).toBe("2026-12-01");
    expect(line.targetWeightKg).toBe(70);
    expect(line.weeklyRateKg).toBe(SAFE_WEEKLY_LOSE_KG);
    expect(line.projectedWeeks).toBe(Math.ceil(5 / SAFE_WEEKLY_LOSE_KG));
    expect(line.points.length).toBe(line.projectedWeeks + 1);
    expect(line.points[0]).toEqual({ date: "2026-12-01", weightKg: 75 });
    expect(line.points[line.points.length - 1].weightKg).toBe(70);
    // strictly decreasing
    for (let i = 1; i < line.points.length; i += 1) {
      expect(line.points[i].weightKg).toBeLessThan(line.points[i - 1].weightKg);
    }
    expect(line.noteFa).toContain("پیش‌بینی");
    expect(line.projectedDate).not.toBeNull();
  });

  it("builds an increasing trajectory for a gain goal", () => {
    const line = buildWeightGoalLine({
      anchorWeightKg: 60,
      anchorDate: "2026-12-01",
      targetWeightKg: 64,
      goalType: "gain",
    });
    expect(line.available).toBe(true);
    expect(line.weeklyRateKg).toBe(SAFE_WEEKLY_GAIN_KG);
    expect(line.points[line.points.length - 1].weightKg).toBe(64);
    for (let i = 1; i < line.points.length; i += 1) {
      expect(line.points[i].weightKg).toBeGreaterThan(line.points[i - 1].weightKg);
    }
  });

  it("clamps the weekly rate so it never overshoots a small distance", () => {
    const line = buildWeightGoalLine({
      anchorWeightKg: 70.2,
      anchorDate: "2026-12-01",
      targetWeightKg: 70,
      goalType: "lose",
    });
    expect(line.weeklyRateKg).toBeLessThan(SAFE_WEEKLY_LOSE_KG);
    expect(line.weeklyRateKg).toBeLessThanOrEqual(0.2);
    expect(line.projectedWeeks).toBe(1);
    expect(line.points[line.points.length - 1].weightKg).toBe(70);
  });

  it("makes a flat line for a maintain goal at the anchor", () => {
    const line = buildWeightGoalLine({
      anchorWeightKg: 70,
      anchorDate: "2026-12-01",
      targetWeightKg: 70,
      goalType: "maintain",
    });
    expect(line.available).toBe(true);
    expect(line.weeklyRateKg).toBe(0);
    expect(line.projectedWeeks).toBe(0);
    expect(line.points).toEqual([{ date: "2026-12-01", weightKg: 70 }]);
    expect(line.noteFa).toContain("حفظ وزن");
  });

  it("is not available when the goal or the anchor is missing", () => {
    expect(buildWeightGoalLine({ anchorWeightKg: 75, anchorDate: "2026-12-01", targetWeightKg: null, goalType: "lose" }).available).toBe(false);
    expect(buildWeightGoalLine({ anchorWeightKg: null, anchorDate: "2026-12-01", targetWeightKg: 70, goalType: "lose" }).available).toBe(false);
    expect(buildWeightGoalLine({ anchorWeightKg: 75, anchorDate: "", targetWeightKg: 70, goalType: "lose" }).available).toBe(false);
    expect(buildWeightGoalLine({ anchorWeightKg: 75, anchorDate: "2026-12-01", targetWeightKg: 70, goalType: "weird" }).available).toBe(false);
    const missing = buildWeightGoalLine({ anchorWeightKg: 75, anchorDate: "2026-12-01", targetWeightKg: 70, goalType: "lose" });
    expect(missing.noteFa.length).toBeGreaterThan(0);
  });

  it("rounds the trajectory to one decimal and keeps dates weekly apart", () => {
    const line = buildWeightGoalLine({
      anchorWeightKg: 80.5,
      anchorDate: "2026-11-01",
      targetWeightKg: 76.3,
      goalType: "lose",
    });
    for (const point of line.points) {
      expect(Number.isInteger(Math.round(point.weightKg * 10))).toBe(true);
    }
    for (let i = 1; i < line.points.length; i += 1) {
      const prev = Date.parse(`${line.points[i - 1].date}T00:00:00Z`);
      const curr = Date.parse(`${line.points[i].date}T00:00:00Z`);
      expect(curr - prev).toBe(7 * 24 * 3600 * 1000);
    }
  });
});
