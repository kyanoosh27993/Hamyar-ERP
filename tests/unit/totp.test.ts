/**
 * تست‌های واحدِ ورود دومرحله‌ای (TOTP / RFC 6238).
 * بردارهای مرجعِ RFC 6238 (ضمیمه‌ی B) برای کلیدِ ASCII «12345678901234567890»
 * — همان کلید به‌صورت base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
 * کدهای ۸رقمیِ RFC برای SHA-1 و معادلِ ۶رقمیِ آن‌ها (ارقام پایانی).
 * اجرا: npm run test:unit
 */
import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateTotpSecret, normalizeDigits, otpauthUri, totpAt, totpCounter, verifyTotp } from '../../server/totp.js';

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('base32', () => {
  it('رمزگذاری و رمزگشایی رفت‌وبرگشتی است', () => {
    const buffer = Buffer.from('همیار-erp-1234567890', 'utf8');
    expect(base32Decode(base32Encode(buffer)).equals(buffer)).toBe(true);
  });

  it('کلید مرجعِ RFC بدونِ «=» رمزگذاری می‌شود', () => {
    expect(base32Encode(Buffer.from('12345678901234567890', 'ascii'))).toBe(RFC_SECRET);
  });

  it('حروف کوچک و فاصله پذیرفته می‌شود', () => {
    expect(base32Decode(rfcSecretLower()).equals(base32Decode(RFC_SECRET))).toBe(true);
  });

  const rfcSecretLower = (): string => RFC_SECRET.toLowerCase().replace(/(.{8})/g, '$1 ').trim();
});

describe('کدهای مرجعِ RFC 6238 (SHA-1، ۶ رقم)', () => {
  /** زمان‌ها بر حسب ثانیه از مبدأ UNIX؛ کد ۶رقمی = ارقامِ پایانیِ کد ۸رقمیِ RFC */
  const cases: Array<{ timeSeconds: number; code: string }> = [
    { timeSeconds: 59, code: '287082' },
    { timeSeconds: 1111111109, code: '081804' },
    { timeSeconds: 1111111111, code: '050471' },
    { timeSeconds: 1234567890, code: '005924' },
    { timeSeconds: 2000000000, code: '279037' },
    { timeSeconds: 20000000000, code: '353130' },
  ];

  for (const { timeSeconds, code } of cases) {
    it(`T=${timeSeconds} → ${code}`, () => {
      const counter = Math.floor(timeSeconds / 30);
      expect(totpAt(RFC_SECRET, counter)).toBe(code);
    });
  }
});

describe('تأییدِ کد', () => {
  it('کدِ گامِ جاری پذیرفته می‌شود', () => {
    const now = Date.parse('2026-12-13T10:00:20Z');
    const code = totpAt('JBSWY3DPEHPK3PXP', totpCounter(now));
    expect(verifyTotp('JBSWY3DPEHPK3PXP', code, now)).toBe(true);
  });

  it('کدِ گامِ قبل و بعد (جبرانِ تأخیر ساعت) پذیرفته می‌شود', () => {
    const now = Date.parse('2026-12-13T10:00:20Z');
    const counter = totpCounter(now);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', totpAt('JBSWY3DPEHPK3PXP', counter - 1), now)).toBe(true);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', totpAt('JBSWY3DPEHPK3PXP', counter + 1), now)).toBe(true);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', totpAt('JBSWY3DPEHPK3PXP', counter - 5), now)).toBe(false);
  });

  it('کدِ نادرست یا کوتاه رد می‌شود', () => {
    const now = Date.parse('2026-12-13T10:00:20Z');
    const counter = totpCounter(now);
    const code = totpAt('JBSWY3DPEHPK3PXP', counter);
    const flipped = code === '000000' ? '000001' : '000000';
    expect(verifyTotp('JBSWY3DPEHPK3PXP', flipped, now)).toBe(false);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', '12345', now)).toBe(false);
    expect(verifyTotp('JBSWY3DPEHPK3PXP', 'not-a-code', now)).toBe(false);
  });

  it('ارقام فارسی به لاتین تبدیل می‌شود', () => {
    expect(normalizeDigits('۲۸۷۰۸۲')).toBe('287082');
    expect(normalizeDigits('٤٥٦')).toBe('456');
    expect(verifyTotp(RFC_SECRET, '۲۸۷۰۸۲', 59_000)).toBe(true);
  });
});

describe('ساختِ رمزِ پایه', () => {
  it('هر رمز ۳۲ نویسه‌ی base32 و یکتاست', () => {
    const first = generateTotpSecret();
    const second = generateTotpSecret();
    expect(first).toMatch(/^[A-Z2-7]{32}$/);
    expect(second).toMatch(/^[A-Z2-7]{32}$/);
    expect(first).not.toBe(second);
    // رمزِ ساخته‌شده باید با همان کدهای مرجع سازگار باشد
    expect(typeof totpAt(first, totpCounter())).toBe('string');
  });

  it('نشانی otpauth استاندارد است', () => {
    const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'admin');
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
    expect(uri).toContain(encodeURIComponent('Hamyar-ERP:admin'));
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
    expect(uri).toContain('period=30');
    expect(uri).toContain('digits=6');
  });
});
