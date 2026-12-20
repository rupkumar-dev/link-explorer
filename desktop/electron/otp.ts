export interface PhoneNotification {
  id: string;
  appName: string;
  title: string;
  text: string;
  otpCode: string | null;
  timestamp: number;
}

const OTP_CONTEXT_RE =
  /\b(otp|code|passcode|verification|verify|pin|one[- ]?time|login|auth|security|confirm|secret|cvv|2fa|token)\b/i;

const AMOUNT_BEFORE_RE = /(?:rs\.?|inr|usd|\$|€|£|pkr|₹)\s*$/i;

export function extractOtpCode(title: string, text: string): string | null {
  const combined = `${title || ''} ${text || ''}`.trim();
  if (!combined || !OTP_CONTEXT_RE.test(combined)) {
    return null;
  }

  const matches = [...combined.matchAll(/(?<!\d)(\d{4,8})(?!\d)/g)];
  for (const m of matches) {
    const candidate = m[1];
    const index = m.index ?? 0;
    const prefix = combined.slice(Math.max(0, index - 8), index);
    if (AMOUNT_BEFORE_RE.test(prefix)) continue;
    // Prefer 4-8 digit codes not matching typical calendar years unless 6+ digits
    if (candidate.length === 4 && /^20[2-3]\d$/.test(candidate) && matches.length > 1) {
      continue;
    }
    return candidate;
  }
  return null;
}
