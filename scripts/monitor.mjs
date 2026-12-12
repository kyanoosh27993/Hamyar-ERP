#!/usr/bin/env node
/**
 * مانیتورینگِ ساده بر پایه‌ی /api/health.
 * هر INTERVAL_MS میلی‌ثانیه سلامتِ سرویس را می‌پرسد و نتیجه را گزارش می‌کند.
 *
 * استفاده:
 *   node scripts/monitor.mjs                 # پایشِ پیوسته (هر ۶۰ ثانیه)
 *   HEALTH_URL=http://localhost:8080/api/health node scripts/monitor.mjs
 *   node scripts/monitor.mjs --once          # فقط یک بررسی (مناسب cron / Task Scheduler)
 *   INTERVAL_MS=30000 node scripts/monitor.mjs
 *
 * کدِ خروج:
 *   0 = سرویس سالم          1 = سرویس پاسخ نمی‌دهد یا فیلدهای حیاتی ناقص‌اند
 * مناسب برای زمان‌بندی ویندوز (Task Scheduler) و cron لینوکس؛ در حالت پیوسته
 * خطِ آخرِ لاگِ هر بررسی، وضعیت و uptime است.
 */
const url = process.env.HEALTH_URL ?? 'http://localhost:8080/api/health';
const intervalMs = Number(process.env.INTERVAL_MS ?? 60_000);
const once = process.argv.includes('--once');
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 10_000);
/** چند خطای پیاپی قبل از اعلامِ قطعی (در حالت پیوسته فقط برای لاگ) */
const failureThreshold = Number(process.env.FAILURE_THRESHOLD ?? 3);

let consecutiveFailures = 0;

function report(ok, detail) {
  const stamp = new Date().toLocaleString('fa-IR');
  const line = `${stamp} ${ok ? '✓ سالم' : '✗ قطع'} ${detail}`;
  if (ok) console.log(line);
  else console.error(line);
  return ok;
}

async function checkHealth() {
  const startedAt = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const result = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    const elapsed = Date.now() - startedAt;
    if (!result.ok) {
      consecutiveFailures += 1;
      return report(false, `HTTP ${result.status} (${elapsed}ms) تلاشِ ${consecutiveFailures}/${failureThreshold}`);
    }
    const body = await result.json().catch(() => ({}));
    if (body.ok !== true) {
      consecutiveFailures += 1;
      return report(false, `پاسخِ نامعتبر: ok=${body.ok} تلاشِ ${consecutiveFailures}/${failureThreshold}`);
    }
    consecutiveFailures = 0;
    return report(true, `uptime=${body.uptimeSeconds ?? '?'}s نسخه=${body.version ?? '?'} حافظه=${body.memoryMb ?? '?'}MB دیتابیس=${body.database ? 'متصل' : 'فایل'} (${elapsed}ms)`);
  } catch (error) {
    consecutiveFailures += 1;
    return report(false, `${error.message} تلاشِ ${consecutiveFailures}/${failureThreshold}`);
  }
}

if (once) {
  const ok = await checkHealth();
  process.exit(ok ? 0 : 1);
}

console.log(`پایشِ سلامت آغاز شد: ${url} — هر ${Math.round(intervalMs / 1000)} ثانیه (توقف: Ctrl+C)`);
for (;;) {
  await checkHealth();
  if (consecutiveFailures >= failureThreshold) {
    console.error(`! ${failureThreshold} بررسیِ پیاپی ناموفق بود؛ سرویس به‌احتمالِ زیاد خاموش است. اپراتور را خبر کنید.`);
  }
  await new Promise((done) => setTimeout(done, intervalMs));
}
