/**
 * آزمون‌های موتورِ اعلانِ سروری (Web Push):
 *   ۱) تولید و بازسازیِ کلیدهای VAPID
 *   ۲) ساختِ سرآیندِ Authorization (JWT با امضای ES256) و راستی‌آزماییِ امضا
 *   ۳) رمزگذاریِ aes128gcm و رمزگشاییِ برعکس (RFC 8291)
 */
import { describe, expect, it } from 'vitest';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { decryptPayload, encryptPayload, generateVapidKeys, vapidAuthorizationHeader, vapidPairFromKeys } from '../../server/push';

const decode = (text: string) => Buffer.from(text, 'base64url');

describe('کلیدهای VAPID', () => {
  it('کلیدِ عمومیِ تازه باید نقطه‌ی ۶۵ بایتیِ فشرده‌نشده باشد', () => {
    const keys = generateVapidKeys();
    const point = decode(keys.publicKey);
    expect(point.length).toBe(65);
    expect(point[0]).toBe(0x04);
  });

  it('کلیدِ خصوصیِ JWK باید ۳۲ بایت باشد و کلید معتبر بسازد', () => {
    const keys = generateVapidKeys();
    expect(decode(keys.privateKeyJwk.d).length).toBe(32);
    expect(decode(keys.privateKeyJwk.x).length).toBe(32);
    expect(decode(keys.privateKeyJwk.y).length).toBe(32);
    expect(() => createPrivateKey({ key: keys.privateKeyJwk as never, format: 'jwk' })).not.toThrow();
  });

  it('بازسازی از دو رشته‌ی base64url باید با کلیدِ اصلی هم‌ارز باشد', () => {
    const keys = generateVapidKeys();
    const rebuilt = vapidPairFromKeys(keys.publicKey, keys.privateKeyJwk.d);
    expect(rebuilt.publicKey).toBe(keys.publicKey);
    expect(rebuilt.privateKeyJwk.x).toBe(keys.privateKeyJwk.x);
    expect(rebuilt.privateKeyJwk.y).toBe(keys.privateKeyJwk.y);
  });

  it('کلیدِ عمومیِ خراب یا کلیدِ خصوصیِ کوتاه باید رد شود', () => {
    expect(() => vapidPairFromKeys('bad-key', decode('dGVzdA==').toString('base64url').padEnd(43, 'A'))).toThrow();
    const keys = generateVapidKeys();
    expect(() => vapidPairFromKeys(keys.publicKey, 'short')).toThrow();
  });
});

describe('سرآیندِ Authorization با VAPID (JWT / ES256)', () => {
  it('قالب درست «vapid t=…, k=…» با JWT سه‌بخشی', () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorizationHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:test@example.com');
    expect(header.startsWith('vapid t=')).toBe(true);
    expect(header.includes(', k=')).toBe(true);
    const token = header.slice('vapid t='.length, header.indexOf(', k='));
    const parts = token.split('.');
    expect(parts.length).toBe(3);
    const claims = JSON.parse(decode(parts[1]).toString('utf8')) as { aud: string; exp: number; sub: string };
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('mailto:test@example.com');
    expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const head = JSON.parse(decode(parts[0]).toString('utf8')) as { alg: string; typ: string };
    expect(head.alg).toBe('ES256');
    expect(head.typ).toBe('JWT');
  });

  it('امضای JWT باید با کلیدِ عمومیِ همان جفت‌کلید راستی‌آزمایی شود', () => {
    const keys = generateVapidKeys();
    const header = vapidAuthorizationHeader('https://push.example.com/send/xyz', keys, 'mailto:test@example.com', 3600);
    const token = header.slice('vapid t='.length, header.indexOf(', k='));
    const [head, body, signature] = token.split('.');
    const data = `${head}.${body}`;
    const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: keys.privateKeyJwk.x, y: keys.privateKeyJwk.y } as never, format: 'jwk' });
    expect(verify('sha256', Buffer.from(data), { key: publicKey, dsaEncoding: 'ieee-p1363' }, decode(signature))).toBe(true);
    // امضای جعلی رد می‌شود
    const other = generateVapidKeys();
    const otherPublic = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: other.privateKeyJwk.x, y: other.privateKeyJwk.y } as never, format: 'jwk' });
    expect(verify('sha256', Buffer.from(data), { key: otherPublic, dsaEncoding: 'ieee-p1363' }, decode(signature))).toBe(false);
    // sign مستقیم هم باید امضای معتبر بسازد (هم‌خوانیِ dsaEncoding)
    const direct = sign('sha256', Buffer.from(data), { key: createPrivateKey({ key: keys.privateKeyJwk as never, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
    expect(direct.length).toBe(64);
  });
});

describe('رمزگذاریِ aes128gcm (RFC 8291)', () => {
  /** ساختِ یک اشتراکِ ساختگی به‌عنوانِ مرورگرِ دریافت‌کننده */
  function makeReceiver() {
    const pair = generateVapidKeys(); // همان سازنده‌ی کلیدِ P-256 برای دو طرف
    const jwk = pair.privateKeyJwk;
    const point = Buffer.concat([Buffer.from([0x04]), decode(jwk.x), decode(jwk.y)]);
    return {
      jwk,
      p256dh: point.toString('base64url'),
      auth: Buffer.from('0123456789abcdef').toString('base64url'),
    };
  }

  it('رمزگشاییِ برعکس باید متنِ فارسی را کامل برگرداند', () => {
    const receiver = makeReceiver();
    const message = 'سررسید چک ۱۰۲ — بانک ملی — ۵٬۰۰۰٬۰۰۰ ریال';
    const encrypted = encryptPayload(message, receiver.p256dh, receiver.auth);
    // قالبِ هدر: salt(16) + rs(4) + idlen(1) + keyid(65)
    expect(encrypted.readUInt32BE(16)).toBe(4096);
    expect(encrypted[20]).toBe(65);
    expect(encrypted[21]).toBe(0x04);
    const plaintext = decryptPayload(encrypted, receiver.jwk, receiver.auth);
    expect(plaintext.toString('utf8')).toBe(message);
  });

  it('هر بار رمزگذاری، خروجیِ متفاوت (salt و کلیدِ گذرا تازه) می‌سازد', () => {
    const receiver = makeReceiver();
    const first = encryptPayload('پیام', receiver.p256dh, receiver.auth);
    const second = encryptPayload('پیام', receiver.p256dh, receiver.auth);
    expect(first.equals(second)).toBe(false);
    expect(first.subarray(0, 16).equals(second.subarray(0, 16))).toBe(false);
  });

  it('کلیدِ اشتراکِ خراب باید خطا بدهد، نه خروجیِ بی‌معنا', () => {
    expect(() => encryptPayload('پیام', decode('0000').toString('base64url'), Buffer.from('0123456789abcdef').toString('base64url'))).toThrow();
    const receiver = makeReceiver();
    expect(() => encryptPayload('پیام', receiver.p256dh, 'c2hvcnQ=')).toThrow();
  });
});
