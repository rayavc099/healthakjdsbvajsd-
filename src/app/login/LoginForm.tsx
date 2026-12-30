"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card } from "@/components/ui";
import styles from "../auth-flow.module.css";

type Mode = "otp" | "email";

async function postJson(url: string, payload: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.messageFa || "خطایی رخ داد؛ دوباره تلاش کن.");
  return data;
}

export function LoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const next = search.get("next") || "";
  const [mode, setMode] = useState<Mode>("otp");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // OTP state
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);

  // Email state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isRegister, setIsRegister] = useState(false);

  async function goAfterAuth(data: { onboardingRequired?: boolean }) {
    router.push(next && next.startsWith("/") ? next : data.onboardingRequired ? "/onboarding" : "/");
    router.refresh();
  }

  async function requestOtp() {
    setError(null);
    setBusy(true);
    try {
      const data = await postJson("/api/v1/auth/otp/request", { phone });
      setOtpSent(true);
      setDevCode(data.devCode ?? null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp() {
    setError(null);
    setBusy(true);
    try {
      const data = await postJson("/api/v1/auth/otp/verify", { phone, code });
      await goAfterAuth(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitEmail() {
    setError(null);
    setBusy(true);
    try {
      const data = await postJson(isRegister ? "/api/v1/auth/register" : "/api/v1/auth/login", { email, password });
      await goAfterAuth(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.brandMark}>
        <h1 className={styles.brandName}>هلث‌پل</h1>
        <p className={styles.brandTagline}>سلامت، تغذیه و تناسب‌اندام — ساده و هوشمند</p>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="روش ورود">
        <button type="button" className={`${styles.tab} ${mode === "otp" ? styles.tabActive : ""}`} onClick={() => { setMode("otp"); setError(null); }}>
          ورود با موبایل
        </button>
        <button type="button" className={`${styles.tab} ${mode === "email" ? styles.tabActive : ""}`} onClick={() => { setMode("email"); setError(null); }}>
          ورود با ایمیل
        </button>
      </div>

      {error ? <div className={styles.errorBox} role="alert">{error}</div> : null}

      {mode === "otp" ? (
        <Card>
          <form
            className={styles.form}
            onSubmit={(e) => { e.preventDefault(); void (otpSent ? verifyOtp() : requestOtp()); }}
          >
            <div>
              <label className={styles.stepTitle} htmlFor="phone" style={{ fontSize: 15 }}>شماره موبایل</label>
              <input
                id="phone"
                className={`${styles.textInput} ${styles.ltrInput}`}
                inputMode="tel"
                autoComplete="tel"
                placeholder="09123456789"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={otpSent}
                required
              />
            </div>
            {otpSent ? (
              <>
                <div>
                  <label className={styles.stepTitle} htmlFor="code" style={{ fontSize: 15 }}>کد تأیید پیامک‌شده</label>
                  <input
                    id="code"
                    className={`${styles.textInput} ${styles.ltrInput}`}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    required
                  />
                </div>
                {devCode ? (
                  <div className={styles.devCodeBox}>
                    حالت توسعه — کد آزمایشی: <strong dir="ltr">{devCode}</strong>
                    <div>در نسخه واقعی این کد با پیامک ارسال می‌شود.</div>
                  </div>
                ) : null}
              </>
            ) : null}
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? "در حال بررسی…" : otpSent ? "تأیید و ورود" : "دریافت کد تأیید"}
            </Button>
            {otpSent ? (
              <Button type="button" variant="ghost" onClick={() => { setOtpSent(false); setDevCode(null); setCode(""); }}>
                تغییر شماره و بازگشت
              </Button>
            ) : null}
          </form>
        </Card>
      ) : (
        <Card>
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); void submitEmail(); }}>
            <div>
              <label className={styles.stepTitle} htmlFor="email" style={{ fontSize: 15 }}>ایمیل</label>
              <input id="email" className={`${styles.textInput} ${styles.ltrInput}`} type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div>
              <label className={styles.stepTitle} htmlFor="password" style={{ fontSize: 15 }}>رمز عبور</label>
              <input id="password" className={`${styles.textInput} ${styles.ltrInput}`} type="password" autoComplete={isRegister ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
            </div>
            <Button type="submit" size="lg" disabled={busy}>{busy ? "در حال بررسی…" : isRegister ? "ثبت‌نام و ادامه" : "ورود"}</Button>
            <Button type="button" variant="ghost" onClick={() => setIsRegister((v) => !v)}>
              {isRegister ? "حساب دارم؛ وارد شو" : "حساب ندارم؛ ثبت‌نام کن"}
            </Button>
          </form>
        </Card>
      )}

      <p style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
        با ورود، شرایط استفاده و حریم خصوصی را می‌پذیري. این اپ ابزار سلامت عمومی و آموزشی است و جایگزین نظر پزشک نیست.
      </p>
    </div>
  );
}
