/**
 * سناریوی یکپارچه‌ی مواردِ نقشه‌ی راه (نسخه‌ی ۱.۱):
 *   ۱) مانیتورینگ: /api/health با فیلدهای کامل
 *   ۲) کوکی HttpOnly نشست (ورود → درخواستِ بدونِ هدر با کوکی)
 *   ۳) ورود دومرحله‌ای: setup → verify → ورودِ بدونِ کد (TWO_FACTOR_REQUIRED) → ورودِ با کد → خاموش‌کردن
 *   ۴) داشبوردِ شخصی‌سازی‌شونده: GET/PUT/DELETE چیدمانِ هر کاربر
 *   ۵) ارزش‌افزوده: فاکتورِ فروش با مالیات → گزارشِ ارزش‌افزوده آن را نشان می‌دهد
 *
 * پیش‌نیاز: سرور روی http://localhost:8080 با خروجی dist در حال اجرا باشد.
 * اجرا: node tests/e2e/roadmap-v1-1.mjs
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` ${detail}` : ''}`);
};

/* ---------------- TOTP مستقل (بررسیِ متقاطعِ پیاده‌سازیِ سرور) ---------------- */
import { createHmac } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32decode(text) {
  const clean = String(text).toUpperCase().replace(/[=\s]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = B32.indexOf(char);
    if (index < 0) throw new Error('bad base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function totp(secret, nowMs = Date.now()) {
  const counter = Math.floor(nowMs / 1000 / 30);
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', b32decode(secret)).update(step).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

const jsonHeaders = { 'Content-Type': 'application/json' };
const post = async (path, body, headers = {}) => fetch(`${BASE}${path}`, { method: 'POST', headers: { ...jsonHeaders, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

/* -------------------------------- ۱) سلامت -------------------------------- */
console.log('\n/ مانیتورینگ بر پایه‌ی /api/health');
const health = await fetch(`${BASE}/api/health`);
const healthBody = await health.json();
check('پاسخِ سلامت ۲۰۰ است', health.status === 200);
check('وضعیت ok است', healthBody.ok === true, `uptime=${healthBody.uptimeSeconds}s`);
check('فیلد نسخه منتشر می‌شود', typeof healthBody.version === 'string' && healthBody.version.length > 0, healthBody.version);
check('فیلد حافظه و نسخه‌ی Node موجود است', Number.isFinite(healthBody.memoryMb) && typeof healthBody.nodeVersion === 'string');
check('فیلد پایگاه داده موجود است', typeof healthBody.storage === 'string', healthBody.storage);

/* ---------------------- ورود و کوکیِ HttpOnly ---------------------- */
console.log('\n/ کوکی HttpOnly نشست');
const loginRes = await post('/api/auth/login', { username: 'admin', password: 'admin123' });
const loginBody = await loginRes.json();
const token = loginBody.token;
const setCookie = loginRes.headers.get('set-cookie') ?? '';
check('ورود موفق است', loginRes.status === 200 && Boolean(token));
check('کوکی نشست ست می‌شود', setCookie.includes('hamyar_token='));
check('کوکی HttpOnly است', /httponly/i.test(setCookie));
check('کوکی SameSite=Strict است', /samesite=strict/i.test(setCookie));
const cookieValue = /hamyar_token=([^;]+)/.exec(setCookie)?.[1] ?? '';
// درخواستِ بدونِ هیچ هدرِ احراز هویت — فقط با کوکی
const cookieMe = await fetch(`${BASE}/api/me`, { headers: { Cookie: `hamyar_token=${decodeURIComponent(cookieValue)}` } });
const cookieMeBody = await cookieMe.json().catch(() => ({}));
check('/api/me فقط با کوکی HttpOnly پاسخِ ۲۰۰ می‌دهد', cookieMe.status === 200 && cookieMeBody.user?.username === 'admin', `status=${cookieMe.status}`);
check('وضعیت 2FA در /api/me منتشر می‌شود', typeof cookieMeBody.user?.twoFactorEnabled === 'boolean', String(cookieMeBody.user?.twoFactorEnabled));
const authHeaders = { Authorization: `Bearer ${token}` };

/* ----------------------------- ورود دومرحله‌ای ----------------------------- */
console.log('\n/ ورود دومرحله‌ای (2FA)');
const setupRes = await post('/api/auth/2fa/setup', undefined, authHeaders);
const setupBody = await setupRes.json();
const secret = setupBody?.secret;
check('setup رمز پایه می‌سازد', setupRes.status === 200 && /^[A-Z2-7]{32}$/.test(secret ?? ''), secret ? `${secret.slice(0, 4)}…` : 'بدون رمز');
check('نشانی otpauth برمی‌گردد', typeof setupBody?.otpauth === 'string' && setupBody.otpauth.startsWith('otpauth://totp/'));

const wrongVerify = await post('/api/auth/2fa/verify', { code: '000000' }, authHeaders);
check('کدِ نادرست تأیید نمی‌شود', wrongVerify.status === 400);
const verifyRes = await post('/api/auth/2fa/verify', { code: totp(secret) }, authHeaders);
const verifyBody = await verifyRes.json().catch(() => ({}));
check('کدِ درست 2FA را فعال می‌کند', verifyRes.status === 200 && verifyBody?.enabled === true);

const me2fa = await fetch(`${BASE}/api/me`, { headers: authHeaders });
const me2faBody = await me2fa.json();
check('وضعیت 2FA در /api/me فعال دیده می‌شود', me2faBody.user?.twoFactorEnabled === true);

// ورودِ بدونِ کد: باید ۴۰۱ با TWO_FACTOR_REQUIRED بدهد
const noCode = await post('/api/auth/login', { username: 'admin', password: 'admin123' });
const noCodeBody = await noCode.json().catch(() => ({}));
check('ورودِ بدونِ کد رد می‌شود (TWO_FACTOR_REQUIRED)', noCode.status === 401 && noCodeBody.code === 'TWO_FACTOR_REQUIRED', noCodeBody.code ?? '');
// ورودِ با کدِ نادرست
const badCode = await post('/api/auth/login', { username: 'admin', password: 'admin123', twoFactorCode: '000000' });
const badCodeBody = await badCode.json().catch(() => ({}));
check('کدِ نادرست رد می‌شود', badCode.status === 401 && badCodeBody.code === 'TWO_FACTOR_INVALID', badCodeBody.code ?? '');
// ورودِ با کدِ درست
const withCode = await post('/api/auth/login', { username: 'admin', password: 'admin123', twoFactorCode: totp(secret) });
const withCodeBody = await withCode.json().catch(() => ({}));
check('ورودِ با کدِ درست موفق است', withCode.status === 200 && Boolean(withCodeBody.token), `status=${withCode.status}`);
check('پاسخِ ورود، وضعیت 2FA کاربر را دارد', withCodeBody.user?.twoFactorEnabled === true, String(withCodeBody.user?.twoFactorEnabled));

// خاموش‌کردن با گذرواژه‌ی نادرست و سپس درست
const wrongDisable = await post('/api/auth/2fa/disable', { password: 'wrong-password' }, authHeaders);
check('خاموش‌کردن با گذرواژه‌ی نادرست رد می‌شود', wrongDisable.status === 401);
const disableRes = await post('/api/auth/2fa/disable', { password: 'admin123' }, authHeaders);
const disableBody = await disableRes.json().catch(() => ({}));
check('خاموش‌کردن با گذرواژه‌ی درست انجام می‌شود', disableRes.status === 200 && disableBody?.enabled === false);
const relogin = await post('/api/auth/login', { username: 'admin', password: 'admin123' });
check('پس از خاموش‌کردن، ورودِ بدونِ کد دوباره کار می‌کند', relogin.status === 200);

/* ---------------------- داشبوردِ شخصی‌سازی‌شونده ---------------------- */
console.log('\n/ داشبورد مدیریتی شخصی‌سازی‌شونده');
const widgetsRes = await fetch(`${BASE}/api/dashboard/widgets`, { headers: authHeaders });
const widgetsBody = await widgetsRes.json();
const widgetIds = widgetsBody?.data?.map((widget) => widget.id) ?? [];
check('کاتالوگ شاخص‌ها منتشر می‌شود', widgetsRes.status === 200 && widgetIds.length >= 8, `${widgetIds.length} شاخص`);
const layoutDefault = await fetch(`${BASE}/api/dashboard/layout`, { headers: authHeaders });
const layoutDefaultBody = await layoutDefault.json();
check('کاربرِ تازه چیدمانِ پیش‌فرض دارد', layoutDefaultBody?.customized === false && layoutDefaultBody?.widgets === null);
const chosen = ['profit', 'cash', 'revenue'];
const putRes = await fetch(`${BASE}/api/dashboard/layout`, { method: 'PUT', headers: { ...jsonHeaders, ...authHeaders }, body: JSON.stringify({ widgets: chosen }) });
const putBody = await putRes.json();
check('ذخیره‌ی چیدمان موفق است', putRes.status === 200 && putBody?.widgets?.join(',') === 'profit,cash,revenue');
const layoutSaved = await fetch(`${BASE}/api/dashboard/layout`, { headers: authHeaders });
const layoutSavedBody = await layoutSaved.json();
check('چیدمانِ ذخیره‌شده برای همین کاربر برمی‌گردد', layoutSavedBody?.customized === true && layoutSavedBody?.widgets?.join(',') === 'profit,cash,revenue');
const badPut = await fetch(`${BASE}/api/dashboard/layout`, { method: 'PUT', headers: { ...jsonHeaders, ...authHeaders }, body: JSON.stringify({ widgets: ['not-a-widget'] }) });
check('شناسه‌ی ناشناس رد می‌شود (۴۰۰)', badPut.status === 400);
const emptyPut = await fetch(`${BASE}/api/dashboard/layout`, { method: 'PUT', headers: { ...jsonHeaders, ...authHeaders }, body: JSON.stringify({ widgets: [] }) });
check('چیدمانِ خالی رد می‌شود (۴۰۰)', emptyPut.status === 400);
const deleteRes = await fetch(`${BASE}/api/dashboard/layout`, { method: 'DELETE', headers: authHeaders });
check('بازگشت به پیش‌فرض انجام می‌شود', deleteRes.status === 200);
const layoutReset = await fetch(`${BASE}/api/dashboard/layout`, { headers: authHeaders });
const layoutResetBody = await layoutReset.json();
check('پس از بازنشانی، customized=false است', layoutResetBody?.customized === false);
const anonLayout = await fetch(`${BASE}/api/dashboard/layout`);
check('بدونِ نشست، چیدمان ۴۰۱ می‌دهد', anonLayout.status === 401);

/* ------------------------------ ارزش‌افزوده ------------------------------ */
console.log('\n/ اصلاح حساب ارزش‌افزوده در فاکتور فروش');
const stamp = Date.now();
const invoiceRes = await fetch(`${BASE}/api/sales/invoices`, {
  method: 'POST',
  headers: { ...jsonHeaders, ...authHeaders },
  body: JSON.stringify({ customerName: `مشتری ارزش افزوده ${stamp}`, discount: 0, tax: 100_000, lines: [{ itemTitle: 'کالای آزمون', quantity: 1, unitPrice: 1_000_000 }] }),
});
const invoiceBody = await invoiceRes.json().catch(() => ({}));
check('فاکتور فروش با مالیات ثبت می‌شود', invoiceRes.status === 200 || invoiceRes.status === 201, `status=${invoiceRes.status} ${invoiceBody.error ?? ''}`);
const vatRes = await fetch(`${BASE}/api/accounting/vat`, { headers: authHeaders });
const vatBody = await vatRes.json();
check('گزارش ارزش‌افزوده مالیاتِ فروش را نشان می‌دهد', Number(vatBody?.outputVat) >= 100_000, `outputVat=${vatBody?.outputVat}`);
check('قابل‌پرداختِ گزارش هم‌ارز مالیاتِ فروش است', Number(vatBody?.payableVat) >= 100_000, `payableVat=${vatBody?.payableVat}`);

console.log(failures === 0 ? '\nنتیجه: همه‌ی بررسی‌های نقشه‌ی راه موفق' : `\nنتیجه: ${failures} بررسی ناموفق`);
process.exit(failures === 0 ? 0 : 1);
