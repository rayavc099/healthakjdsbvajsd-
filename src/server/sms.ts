/**
 * SMS provider abstraction (Decision D-04).
 * Today: log provider (development) — OTP codes are returned to the caller
 * ONLY when APP_ENV is not production (see auth routes).
 * Connecting a real Iranian provider (Kavenegar/Melipayamak) = implementing
 * `sendOtpSms` against their API with SMS_PROVIDER_API_KEY from server env.
 * The API key never reaches the client.
 */
export async function sendOtpSms(phoneE164: string, code: string): Promise<void> {
  const apiKey = process.env.SMS_PROVIDER_API_KEY;
  if (!apiKey) {
    // Development provider: log only, no external call.
    console.log(`[sms:dev] OTP for ${phoneE164}: ${code}`);
    return;
  }
  // TODO(P1, with real D-04 credentials): call the chosen provider's HTTP API here.
  throw new Error("SMS provider credentials set but provider integration not wired yet (D-04)");
}
