/**
 * احراز هویت دومرحله‌ای بر پایه‌ی رمز یک‌بار مصرفِ مبتنی بر زمان (TOTP / RFC 6238).
 * پیاده‌سازی بدونِ وابستگیِ بیرونی با node:crypto — همان الگوریتمی که
 * Google Authenticator، Microsoft Authenticator، Aegis و FreeOTP استفاده می‌کنند.
 *
 * پارامترهای استاندارد: الگوریتم SHA-1، ۶ رقم، گامِ ۳۰ ثانیه، پذیرشِ ±۱ گامِ همسایه
 * (برای جبرانِ اختلافِ ساعتِ کمِ بینِ گوشی و سرور).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** گام زمانی استاندارد: ۳۰ ثانیه */
export const TOTP_PERIOD_SECONDS = 30;
/** تعداد ارقام کد */
export const TOTP_DIGITS = 6;
/** پذیرشِ کدِ گامِ قبل/بعد برای جبرانِ تأخیرِ ساعت */
export const TOTP_ALLOWED_DRIFT = 1;

/* ------------------------------ Base32 (RFC 4648) ------------------------------ */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** رمزگذاری بایت‌ها به base32 بدونِ «=» (فرمِ متداول در برنامه‌های احرازکننده) */
export function base32Encode(buffer: Buffer): string {
  let output = '';
  let bits = 0;
  let value = 0;
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

/** رمزگشایی base32 (با یا بدونِ «=»؛ حروف کوچک هم پذیرفته می‌شود) */
export function base32Decode(text: string): Buffer {
  const clean = String(text ?? '').toUpperCase().replace(/[=\s-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error('نویسه‌ی نامعتبر در رمز base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/* ------------------------------------ TOTP ------------------------------------ */

/** کلیدِ تصادفیِ ۲۰ بایتی در قالب base32 (۱۶۰ بیتِ آنتروپی — توصیه‌ی RFC 4226) */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** محاسبه‌ی کدِ TOTP برای یک شماره‌ی گام مشخص */
export function totpAt(secret: string, counter: number, digits = TOTP_DIGITS): string {
  const key = base32Decode(secret);
  const stepBuffer = Buffer.alloc(8);
  stepBuffer.writeBigUInt64BE(BigInt(Math.floor(counter)));
  const digest = createHmac('sha1', key).update(stepBuffer).digest();
  // برشِ پویا (dynamic truncation) مطابق RFC 4226 §5.3
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  const code = binary % 10 ** digits;
  return String(code).padStart(digits, '0');
}

/** شماره‌ی گامِ جاری بر اساس زمان (میلی‌ثانیه) و گامِ ۳۰ ثانیه‌ای */
export const totpCounter = (nowMs: number = Date.now(), periodSeconds = TOTP_PERIOD_SECONDS): number =>
  Math.floor(nowMs / 1000 / periodSeconds);

/** تبدیل ارقام فارسی/عربی به لاتین تا کدِ تایپ‌شده با صفحه‌کلید فارسی هم پذیرفته شود */
export function normalizeDigits(input: string): string {
  return String(input ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/\D/g, '');
}

/**
 * بررسی کد کاربر؛ کدِ گامِ جاری و ±۱ گامِ همسایه پذیرفته می‌شود.
 * مقایسه با timingSafeEqual انجام می‌شود تا زمانِ مقایسه سرنخ ندهد.
 */
export function verifyTotp(secret: string, code: string, nowMs: number = Date.now(), drift = TOTP_ALLOWED_DRIFT): boolean {
  const normalized = normalizeDigits(code);
  if (!/^\d{6}$/.test(normalized)) return false;
  const counter = totpCounter(nowMs);
  for (let offset = -drift; offset <= drift; offset += 1) {
    const expected = totpAt(secret, counter + offset);
    const expectedBuffer = Buffer.from(expected, 'utf8');
    const receivedBuffer = Buffer.from(normalized, 'utf8');
    if (expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer)) return true;
  }
  return false;
}

/** نشانیِ استاندارد otpauth:// برای افزودن دستی به برنامه‌ی احرازکننده */
export function otpauthUri(secret: string, account: string, issuer = 'Hamyar-ERP'): string {
  const label = encodeURIComponent(`${issuer}:${account || 'user'}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
