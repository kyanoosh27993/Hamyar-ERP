/**
 * موتورِ اعلانِ سروری (Web Push) — بدونِ وابستگیِ خارجی
 *
 * سه مسئولیتِ جدا:
 *   ۱) تولید و بازسازیِ کلیدهای VAPID (P-256)
 *   ۲) ساختِ سرآیندِ Authorization با JWTِ امضاشده به ES256 (پروتکلِ VAPID — RFC 8292)
 *   ۳) رمزگذاریِ بارنامه با «aes128gcm» مطابقِ RFC 8291 (رمزگذاریِ پیامِ Push) و
 *      RFC 8188 (قالبِ محتواِ رمزشده)، و ارسالِ آن به endpointِ سرویسِ Push مرورگر
 *
 * همه‌ی عملیاتِ رمزنگاری با ماژولِ استانداردِ node:crypto انجام می‌شود؛ هیچ
 * کتابخانه‌ی بیرونی لازم نیست و کد کاملاً خالص و تست‌پذیر است.
 */
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

/** کلید عمومی به شکلِ «نقطه‌ی فشرده‌نشده» در base64url (۶۵ بایت، با پیشوندِ 0x04) */
export type VapidPrivateKeyJwk = { kty: 'EC'; crv: 'P-256'; x: string; y: string; d: string };

export type VapidKeyPair = {
  /** کلید عمومی برای pushManager.subscribe (applicationServerKey) و سرآیندِ k= */
  publicKey: string;
  /** کلیدِ خصوصی به شکلِ JWK برای امضای JWT */
  privateKeyJwk: VapidPrivateKeyJwk;
};

/** اشتراکِ ثبت‌شده‌ی مرورگر — همان چیزی که از pushManager.subscribe بیرون می‌آید */
export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };

/** نتیجه‌ی یک تلاشِ ارسال؛ «مرده» یعنی ۴۰۴/۴۱۰ و باید از فهرست حذف شود */
export type PushSendResult = { endpoint: string; ok: boolean; status?: number; dead?: boolean; error?: string };

const base64url = (buffer: Buffer): string => buffer.toString('base64url');
const base64urlDecode = (text: string): Buffer => Buffer.from(String(text).replace(/=+$/, ''), 'base64url');

/** نقطه‌ی فشرده‌نشده‌ی 0x04 || x || y از یک JWK */
function uncompressedPoint(jwk: { x: string; y: string }): Buffer {
  return Buffer.concat([Buffer.from([0x04]), base64urlDecode(jwk.x), base64urlDecode(jwk.y)]);
}

function privateFromJwk(jwk: VapidPrivateKeyJwk): ReturnType<typeof createPrivateKey> {
  return createPrivateKey({ key: jwk as unknown as { kty: string; crv: string; x: string; y: string; d: string }, format: 'jwk' });
}

/* ------------------------------ ۱) کلیدهای VAPID ------------------------------ */

/** ساختِ جفت‌کلیدِ تازه؛ خروجی مستقیماً در پایگاهِ داده ذخیره می‌شود */
export function generateVapidKeys(): VapidKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' }) as { kty: 'EC'; crv: 'P-256'; x: string; y: string; d: string };
  return { publicKey: base64url(uncompressedPoint(jwk)), privateKeyJwk: jwk };
}

/**
 * بازسازیِ جفت‌کلید از دو رشته‌ی base64url — سازگار با خروجیِ
 * `npx web-push generate-vapid-keys` (کلیدِ خصوصیِ خامِ ۳۲ بایتی).
 * اگر کلیدها در .env توسط اپراتور تعریف شده باشند از همین مسیر وارد می‌شوند.
 */
export function vapidPairFromKeys(publicKey: string, privateKey: string): VapidKeyPair {
  const point = base64urlDecode(publicKey.trim());
  if (point.length !== 65 || point[0] !== 0x04) throw new Error('VAPID_PUBLIC_KEY نامعتبر است (باید نقطه‌ی ۶۵ بایتیِ base64url باشد)');
  const d = base64urlDecode(privateKey.trim());
  if (d.length !== 32) throw new Error('VAPID_PRIVATE_KEY نامعتبر است (باید ۳۲ بایت در base64url باشد)');
  const jwk: VapidPrivateKeyJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33).toString('base64url'),
    d: d.toString('base64url'),
  };
  // اطمینان از معتبر بودنِ کلیدِ خصوصی پیش از استفاده
  privateFromJwk(jwk);
  return { publicKey: base64url(point), privateKeyJwk: jwk };
}

/* ------------------------------ ۲) JWT با ES256 ------------------------------ */

/**
 * سرآیندِ Authorization به شکلِ «vapid t=<JWT>, k=<کلیدِ عمومی>».
 * ادعای aud برابرِ مبدأِ endpoint و exp دوازده ساعت بعد است (پیشنهادِ RFC 8292).
 */
export function vapidAuthorizationHeader(endpoint: string, vapid: VapidKeyPair, subject: string, ttlSeconds = 12 * 3600): string {
  const audience = new URL(endpoint).origin;
  const now = Math.floor(Date.now() / 1000);
  const headerPart = base64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'));
  const claimPart = base64url(Buffer.from(JSON.stringify({ aud: audience, exp: now + ttlSeconds, sub: subject }), 'utf8'));
  const signed = `${headerPart}.${claimPart}`;
  const signature = sign('sha256', Buffer.from(signed, 'utf8'), { key: privateFromJwk(vapid.privateKeyJwk), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${signed}.${base64url(signature)}, k=${vapid.publicKey}`;
}

/* ------------------------------ ۳) رمزگذاریِ aes128gcm ------------------------------ */

const RECORD_SIZE = 4096;

/**
 * رمزگذاریِ بارنامه برای یک اشتراک، به شکلِ «aes128gcm»:
 *   header = salt(16) ‖ rs(4) ‖ idlen(1) ‖ keyid(نقطه‌ی عمومیِ گذرا، ۶۵ بایت)
 *   بارنامه‌ی نهایی = header ‖ AES-128-GCM(متن ‖ 0x02)
 * بر پایه‌ی ECDH (کلیدِ گذرا × کلیدِ عمومیِ مرورگر) و HKDF-SHA256.
 */
export function encryptPayload(plain: string | Buffer, p256dh: string, auth: string): Buffer {
  const uaPublic = base64urlDecode(p256dh);
  const uaAuth = base64urlDecode(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('کلیدِ عمومیِ اشتراک (p256dh) نامعتبر است');
  if (uaAuth.length < 16) throw new Error('رمزِ احرازِ اشتراک (auth) بسیار کوتاه است');

  const receiverPublic = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: uaPublic.subarray(1, 33).toString('base64url'), y: uaPublic.subarray(33).toString('base64url') },
    format: 'jwk',
  });
  const ephemeral = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const sharedSecret = Buffer.from(diffieHellman({ privateKey: ephemeral.privateKey, publicKey: receiverPublic }));

  const salt = randomBytes(16);
  const asPublic = uncompressedPoint(ephemeral.publicKey.export({ format: 'jwk' }) as { x: string; y: string });

  // PRK و بعد کلید و nonce مطابقِ §۴٫۲ و §۴٫۳ RFC 8291
  const prkInfo = Buffer.concat([Buffer.from('WebPush: info', 'ascii'), Buffer.from([0]), uaPublic, asPublic]);
  const prk = Buffer.from(hkdfSync('sha256', Buffer.concat([sharedSecret, uaAuth]), salt, prkInfo, 32));
  const key = Buffer.from(hkdfSync('sha256', prk, Buffer.alloc(16), Buffer.concat([Buffer.from('Content-Encoding: aes128gcm', 'ascii'), Buffer.from([0])]), 16));
  const nonce = Buffer.from(hkdfSync('sha256', prk, Buffer.alloc(16), Buffer.concat([Buffer.from('Content-Encoding: nonce', 'ascii'), Buffer.from([0])]), 12));

  const header = Buffer.concat([
    salt,
    Buffer.from([(RECORD_SIZE >>> 24) & 0xff, (RECORD_SIZE >>> 16) & 0xff, (RECORD_SIZE >>> 8) & 0xff, RECORD_SIZE & 0xff]),
    Buffer.from([asPublic.length]),
    asPublic,
  ]);
  const plaintext = Buffer.concat([Buffer.isBuffer(plain) ? plain : Buffer.from(plain, 'utf8'), Buffer.from([0x02])]);
  if (plaintext.length > RECORD_SIZE - 17) throw new Error('بارنامه برای یک رکورد بسیار بزرگ است');

  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  cipher.setAAD(header);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([header, encrypted]);
}

/** رمزگشاییِ برعکس؛ فقط برای تست‌های واحد و راستی‌آزماییِ درستیِ رمزگذاری */
export function decryptPayload(body: Buffer, receiverJwk: { x: string; y: string; d: string }, authSecret: string): Buffer {
  if (body.length < 98) throw new Error('بدنه بسیار کوتاه است');
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);

  const receiverPrivate = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', ...receiverJwk }, format: 'jwk' });
  const ephemeralPublic = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: asPublic.subarray(1, 33).toString('base64url'), y: asPublic.subarray(33).toString('base64url') },
    format: 'jwk',
  });
  const sharedSecret = Buffer.from(diffieHellman({ privateKey: receiverPrivate, publicKey: ephemeralPublic }));

  const prkInfo = Buffer.concat([Buffer.from('WebPush: info', 'ascii'), Buffer.from([0]), uncompressedPoint(receiverJwk), Buffer.from(asPublic)]);
  const prk = Buffer.from(hkdfSync('sha256', Buffer.concat([sharedSecret, base64urlDecode(authSecret)]), salt, prkInfo, 32));
  const key = Buffer.from(hkdfSync('sha256', prk, Buffer.alloc(16), Buffer.concat([Buffer.from('Content-Encoding: aes128gcm', 'ascii'), Buffer.from([0])]), 16));
  const nonce = Buffer.from(hkdfSync('sha256', prk, Buffer.alloc(16), Buffer.concat([Buffer.from('Content-Encoding: nonce', 'ascii'), Buffer.from([0])]), 12));

  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAAD(body.subarray(0, 21 + idlen));
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plaintext = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  // علامتِ پایانِ padding (0x02) حذف می‌شود
  return plaintext.subarray(0, plaintext.length - 1);
}

/* ------------------------------ ۴) ارسال ------------------------------ */

/**
 * ارسالِ یک اعلان به endpointِ مرورگر.
 * پاسخِ ۲۰۱ یعنی رسیده است؛ ۴۰۴ و ۴۱۰ یعنی اشتراک مرده و باید حذف شود.
 */
export async function sendPushNotification(
  subscription: PushSubscriptionKeys,
  payload: Record<string, unknown>,
  vapid: VapidKeyPair,
  subject: string,
  ttlSeconds = 12 * 3600,
): Promise<PushSendResult> {
  try {
    const body = encryptPayload(JSON.stringify(payload), subscription.p256dh, subscription.auth);
    const response = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        TTL: String(ttlSeconds),
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        Authorization: vapidAuthorizationHeader(subscription.endpoint, vapid, subject, ttlSeconds),
      },
      body: new Uint8Array(body),
    });
    const dead = response.status === 404 || response.status === 410;
    return { endpoint: subscription.endpoint, ok: response.status === 201 || response.ok, status: response.status, dead };
  } catch (error) {
    return { endpoint: subscription.endpoint, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
