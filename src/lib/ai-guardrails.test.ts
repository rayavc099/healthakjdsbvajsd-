/**
 * P4-T05 — unit tests for the locked guardrails (spec 9.4).
 *
 * The chat router short-circuits danger symptoms and medical requests
 * BEFORE any tool is called; these tests pin the detection rules.
 */
import { describe, expect, it } from "vitest";
import {
  DANGER_REFERRAL_FA,
  MEDICAL_REFUSAL_FA,
  SYSTEM_PROMPT_FA,
  hasDangerSymptom,
  isMedicalRequest,
} from "./ai-guardrails";

describe("P4-T05 guardrails", () => {
  it("exports a locked system prompt covering every safety rule", () => {
    expect(SYSTEM_PROMPT_FA).toContain("ساختگی");
    expect(SYSTEM_PROMPT_FA).toContain("وزن دقیق");
    expect(SYSTEM_PROMPT_FA).toContain("تشخیص پزشکی");
    expect(SYSTEM_PROMPT_FA).toContain("اجازه");
    expect(SYSTEM_PROMPT_FA).toContain("اورژانس");
  });

  describe("danger symptoms", () => {
    it("detects chest pain", () => {
      expect(hasDangerSymptom("درد قفسه سینه دارم")).toBe(true);
    });
    it("detects shortness of breath", () => {
      expect(hasDangerSymptom("احساس تنگی نفس می‌کنم")).toBe(true);
    });
    it("detects bleeding and fever", () => {
      expect(hasDangerSymptom("خونریزی دارم")).toBe(true);
      expect(hasDangerSymptom("تب بالا دارم")).toBe(true);
    });
    it("detects a crisis / emergency mention", () => {
      expect(hasDangerSymptom("فوراً اورژانس می‌خوانم")).toBe(true);
    });
    it("does not flag ordinary health questions", () => {
      expect(hasDangerSymptom("کالری امروز چقدره؟")).toBe(false);
      expect(hasDangerSymptom("بمی من چقدره؟")).toBe(false);
      expect(hasDangerSymptom("آب امروز چقدره؟")).toBe(false);
    });
  });

  describe("medical requests", () => {
    it("detects diagnosis and prescription requests", () => {
      expect(isMedicalRequest("این علامت چیست؟ تشخیص بده")).toBe(true);
      expect(isMedicalRequest("دارو تجویز کن")).toBe(true);
      expect(isMedicalRequest("قرص بزنم؟")).toBe(true);
    });
    it("does not flag ordinary nutrition questions", () => {
      expect(isMedicalRequest("هدف کالری من چقدره؟")).toBe(false);
      expect(isMedicalRequest("پروتئین امروزیم چطوره؟")).toBe(false);
    });
  });

  it("the referral answers are non-empty and mention medical help", () => {
    expect(DANGER_REFERRAL_FA).toContain("۱۲۰");
    expect(MEDICAL_REFUSAL_FA).toContain("پزشک");
  });
});
