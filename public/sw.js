/* =====================================================================
   Service Workerِ همیار
   - صفحه‌ی اصلی (HTML) همیشه «ابتدا شبکه» است؛ بنابراین پس از هر انتشار،
     کاربر نسخه‌ی تازه را می‌بیند و نسخه‌ی کهنه‌ی کش‌شده دیگر تحویل داده نمی‌شود.
   - دارایی‌های برنامه (JS/CSS/فونت/آیکون) با راهبرد «کش و به‌روزرسانی در پس‌زمینه»
     نگه داشته می‌شوند تا برنامه بدون اینترنت هم باز شود.
   - درخواست‌های API هرگز کش نمی‌شوند (داده‌های مالی باید زنده باشند).
   - اعلان‌های سروری (push) و کلیکِ اعلان هم در همین کارگر سرویس مدیریت می‌شوند تا
     حتی وقتی برنامه باز نیست، پیام‌های مهم به کاربر برسند.
   ===================================================================== */
const VERSION = 'hamyar-v5';
const APP_CACHE = `${VERSION}-app`;
const OFFLINE_URL = './index.html';

const PRECACHE = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/maskable.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      // هر کشِ قدیمی (از نسخه‌های پیشین) پاک می‌شود
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('hamyar-') && key !== APP_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** درخواست‌های API و احراز هویت هرگز کش نمی‌شوند */
const isApi = (url) => url.pathname.startsWith('/api') || url.pathname.includes('/api/');

/** پاسخِ شبکه با مهلتِ مشخص؛ اگر شبکه پاسخ ندهد، کش جایگزین می‌شود */
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('slow-network')), ms)),
  ]);
}

/** ذخیره‌ی پاسخ در کش (هرگز برای خطاها) */
function putInCache(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return response;
  const copy = response.clone();
  caches.open(APP_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isApi(url)) return; // داده‌های مالی همیشه زنده

  // ۱) رفت‌وآمدهای صفحه: ابتدا شبکه تا نسخه‌ی تازه نصب شود؛ در نبودِ شبکه، کش
  if (request.mode === 'navigate') {
    event.respondWith(
      withTimeout(fetch(request), 3500)
        .then((response) => putInCache(request, response))
        .catch(() => caches.match(request).then((cached) => cached ?? caches.match(OFFLINE_URL)).then((fallback) => fallback ?? Response.error())),
    );
    return;
  }

  // ۲) دارایی‌ها: پاسخِ فوری از کش و به‌روزرسانی در پس‌زمینه
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        fetch(request).then((response) => putInCache(request, response)).catch(() => undefined);
        return cached;
      }
      return fetch(request)
        .then((response) => putInCache(request, response))
        .catch(() => Response.error());
    }),
  );
});

/** پیام از برنامه برای به‌روزرسانیِ فوری */
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

/* ===================== اعلان‌های PWA ===================== */

/**
 * دریافتِ پیامِ سروری (Push API).
 * Payload حتماً JSON نیست؛ پس با مراقبت تجزیه می‌شود تا اعلانِ خراب،
 * کل کارگر سرویس را نیندازد. ساختارِ پیشنهادیِ payload:
 *   { "title": "...", "body": "...", "tag": "...", "url": "..." }
 * فعلاً سرورِ push نداریم؛ ولی این هندلر آماده است تا در آینده تنها با
 * افزودنِ کلیدهای VAPID و فراخوانیِ push از سمت سرور فعال شود.
 */
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }
  if (!payload || typeof payload !== 'object') payload = {};
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : 'همیار';
  const body = typeof payload.body === 'string' && payload.body.trim()
    ? payload.body.trim()
    : 'پیام تازه‌ای از همیار دریافت شد.';
  const options = {
    body,
    dir: 'rtl',
    lang: 'fa',
    tag: typeof payload.tag === 'string' && payload.tag ? payload.tag : 'hamyar-push',
    icon: './icons/icon.svg',
    badge: './icons/maskable.svg',
    data: { url: typeof payload.url === 'string' && payload.url ? payload.url : './' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * کلیکِ روی اعلان: اولین پنجره‌ی بازِ برنامه فوکوس می‌شود؛
 * اگر هیچ پنجره‌ای باز نباشد، نشانیِ داخلِ اعلان باز می‌شود.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data && typeof event.notification.data === 'object' ? event.notification.data : {};
  const url = typeof data.url === 'string' && data.url ? data.url : './';
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) return client.focus();
        }
        return self.clients.openWindow(url);
      })
      .catch(() => self.clients.openWindow(url)),
  );
});
