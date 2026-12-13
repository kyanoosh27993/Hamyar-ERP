/**
 * سناریوی یکپارچه‌ی اعلان‌های سروری (Web Push):
 *   ۱) GET /api/push/config — کلیدِ عمومیِ VAPID (نقطه‌ی ۶۵ بایتیِ معتبر)
 *   ۲) بدونِ احراز هویت، مسیرها بسته‌اند (۴۰۱)
 *   ۳) POST /api/push/subscribe — ثبتِ اشتراکِ ساختگی (کلیدهای P-256 واقعی)
 *   ۴) GET /api/push/subscriptions — اشتراکِ ثبت‌شده دیده می‌شود
 *   ۵) POST /api/push/test — ارسالِ آزمایشیِ سرور با شمارشِ تحویل/شکست (رفتارِ آرام در برابرِ endpointِ ساختگی)
 *   ۶) POST /api/push/unsubscribe — حذفِ اشتراک؛ پس از آن فهرست خالی است
 *
 * پیش‌نیاز: سرور روی http://localhost:8080 با خروجی dist در حال اجرا باشد.
 * اجرا: node tests/e2e/push.mjs
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` ${detail}` : ''}`);
};

import { generateKeyPairSync } from 'node:crypto';

const jsonHeaders = { 'Content-Type': 'application/json' };
const post = async (path, body, headers = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { ...jsonHeaders, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

/* ---------------- ورود ---------------- */
const loginRes = await post('/api/auth/login', { username: 'admin', password: 'admin123' });
const loginBody = await loginRes.json();
const token = loginBody?.token;
check('ورود موفق است', loginRes.status === 200 && Boolean(token));
const authHeaders = { Authorization: `Bearer ${token}` };

/* ---------------- ۱) پیکربندیِ Push ---------------- */
console.log('\n/ کلیدِ عمومیِ VAPID');
const configRes = await fetch(`${BASE}/api/push/config`);
const configBody = await configRes.json();
check('config پاسخِ ۲۰۰ می‌دهد', configRes.status === 200);
check('کلیدِ عمومیِ VAPID منتشر می‌شود', typeof configBody?.publicKey === 'string' && configBody.publicKey.length > 0);
const decodedKey = Buffer.from(configBody?.publicKey ?? '', 'base64url');
check('کلید نقطه‌ی ۶۵ بایتیِ فشرده‌نشده است', decodedKey.length === 65 && decodedKey[0] === 0x04, `${decodedKey.length} بایت`);
check('موضوعِ (sub) VAPID منتشر می‌شود', typeof configBody?.subject === 'string' && configBody.subject.startsWith('mailto:'), configBody?.subject);
const configAgain = await fetch(`${BASE}/api/push/config`);
const configAgainBody = await configAgain.json();
check('کلیدِ عمومی در فراخوانی‌های پیاپی پایدار است', configAgainBody?.publicKey === configBody?.publicKey);

/* ---------------- ۲) محافظت از مسیرها ---------------- */
console.log('\n/ محافظتِ احراز هویت');
const noAuthSubscribe = await post('/api/push/subscribe', { endpoint: 'https://example.com/push' });
check('subscribe بدونِ توکن ۴۰۱ می‌دهد', noAuthSubscribe.status === 401);
const noAuthTest = await post('/api/push/test', undefined);
check('test بدونِ توکن ۴۰۱ می‌دهد', noAuthTest.status === 401);
const noAuthConfig = await fetch(`${BASE}/api/push/config`);
check('config عمومی است (کلید برای اشتراک لازم است)', noAuthConfig.status === 200);

/* ---------------- ۳) ثبتِ اشتراک ---------------- */
console.log('\n/ ثبتِ اشتراک');
// کلیدهای دریافت‌کننده‌ی واقعی (مثل کاری که مرورگر انجام می‌دهد)
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwkPublic = publicKey.export({ format: 'jwk' });
const jwkPrivate = privateKey.export({ format: 'jwk' });
const p256dh = Buffer.concat([Buffer.from([0x04]), Buffer.from(jwkPublic.x, 'base64url'), Buffer.from(jwkPublic.y, 'base64url')]).toString('base64url');
const auth = Buffer.from('0123456789abcdef').toString('base64url');
// endpointِ ساختگی روی خودِ سرور: درخواستِ POST به /api/health شکستِ آرام می‌خورد
const fakeEndpoint = `${BASE}/api/health`;
const subscribeRes = await post('/api/push/subscribe', { endpoint: fakeEndpoint, keys: { p256dh, auth } }, authHeaders);
const subscribeBody = await subscribeRes.json();
check('subscribe پاسخِ ۲۰۰ می‌دهد', subscribeRes.status === 200 && subscribeBody?.subscribed === true);
check('endpointCount منتشر می‌شود', typeof subscribeBody?.endpointCount === 'number', `count=${subscribeBody?.endpointCount}`);
const badSubscribe = await post('/api/push/subscribe', { endpoint: 'not-a-url', keys: { p256dh, auth } }, authHeaders);
check('endpointِ نامعتبر ۴۰۰ می‌گیرد', badSubscribe.status === 400);
const missingKeys = await post('/api/push/subscribe', { endpoint: fakeEndpoint }, authHeaders);
check('کلیدهای غایب ۴۰۰ می‌گیرند', missingKeys.status === 400);

/* ---------------- ۴) فهرستِ اشتراک‌ها ---------------- */
console.log('\n/ فهرستِ اشتراک‌های کاربر');
const listRes = await fetch(`${BASE}/api/push/subscriptions`, { headers: authHeaders });
const listBody = await listRes.json();
check('فهرست پاسخِ ۲۰۰ می‌دهد', listRes.status === 200);
check('اشتراکِ تازه در فهرست است', listBody?.count >= 1 && (listBody?.data ?? []).some((row) => row.endpoint === fakeEndpoint), `count=${listBody?.count}`);
check('کلیدهای محرمانه در فهرست منتشر نمی‌شوند', (listBody?.data ?? []).every((row) => row.p256dh === undefined && row.auth === undefined));

/* ---------------- ۵) ارسالِ آزمایشی ---------------- */
console.log('\n/ ارسالِ آزمایشی از سرور');
const testRes = await post('/api/push/test', undefined, authHeaders);
const testBody = await testRes.json();
check('test پاسخِ ۲۰۰ می‌دهد', testRes.status === 200);
check('شمارشِ ارسال با تعدادِ اشتراک‌ها هم‌خوان است', testBody?.sent === 1, `sent=${testBody?.sent}`);
check('شکستِ endpointِ ساختگی آرام گزارش می‌شود (بدونِ کرش)', typeof testBody?.failed === 'number' && testBody.failed >= 0, `delivered=${testBody?.delivered} failed=${testBody?.failed}`);

/* ---------------- ۶) حذفِ اشتراک ---------------- */
console.log('\n/ حذفِ اشتراک');
const unsubscribeRes = await post('/api/push/unsubscribe', { endpoint: fakeEndpoint }, authHeaders);
const unsubscribeBody = await unsubscribeRes.json();
check('unsubscribe پاسخِ ۲۰۰ می‌دهد و حذف می‌کند', unsubscribeRes.status === 200 && unsubscribeBody?.unsubscribed === true);
const listAfter = await fetch(`${BASE}/api/push/subscriptions`, { headers: authHeaders });
const listAfterBody = await listAfter.json();
check('پس از حذف، فهرست خالی است', (listAfterBody?.data ?? []).every((row) => row.endpoint !== fakeEndpoint));
const unsubscribeAgain = await post('/api/push/unsubscribe', { endpoint: fakeEndpoint }, authHeaders);
const unsubscribeAgainBody = await unsubscribeAgain.json();
check('حذفِ دوباره بی‌خطر است (unsubscribed=false)', unsubscribeAgain.status === 200 && unsubscribeAgainBody?.unsubscribed === false);

console.log(failures ? `\n${failures} بررسی ناموفق` : '\nهمه‌ی بررسی‌های Push سروری موفق ✓');
process.exit(failures ? 1 : 0);
