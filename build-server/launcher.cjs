/**
 * Hamyar-ERP desktop launcher (v1.1)
 * Starts the bundled ERP server and opens the default browser on Windows.
 * The `dist` folder must stay next to the EXE (UI assets are served from it).
 *
 * نکته‌ی مهم: پورتِ سرور و پورتِ چکِ لانچر باید همیشه یکی باشند.
 * ترتیبِ تعیینِ پورت: متغیرِ محیطی PORT ← فایلِ .env کنارِ برنامه ← پیش‌فرضِ 8080.
 * سپس همان مقدار به سرورِ باندل‌شده هم داده می‌شود تا هرگز ناهماهنگ نشوند.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

/** خواندنِ فایلِ .env کنارِ برنامه (اگر موجود باشد) — کلیدهای تکراری را بازنویسی نمی‌کنیم */
function loadDotEnv() {
  try {
    const file = path.join(process.cwd(), '.env');
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      if (process.env[key] === undefined && value !== '') process.env[key] = value;
    }
  } catch (error) { /* اگر .env ناخوانا بود، با پیش‌فرض‌ها ادامه می‌دهیم */ }
}

loadDotEnv();

const port = Number(process.env.PORT || 8080);
// سرورِ باندل‌شده هم همین پورت را ببیند — منبعِ واحدِ حقیقت
process.env.PORT = String(port);

// 127.0.0.1 به‌جای localhost: در بعضی سیستم‌ها «localhost» به IPv6 حل می‌شود
const url = `http://127.0.0.1:${port}`;

let opened = false;
let bannerShown = false;
let giveUpShown = false;
let tries = 0;
const MAX_TRIES = 360; // ۳۶۰ × ۵۰۰میلی‌ثانیه = ۳ دقیقه بودجه‌ی آماده‌شدن

/** پینگِ /api/health — فقط پاسخِ 200 با بدنه‌ی ok:true یعنی «همیارِ ما» آماده است */
function ping(timeoutMs, callback) {
  let settled = false;
  const done = (value) => { if (!settled) { settled = true; callback(value); } };
  const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; if (body.length > 4096) req.destroy(); });
    res.on('end', () => done(res.statusCode === 200 && body.includes('"ok":true')));
  });
  req.on('error', () => done(false));
  req.on('timeout', () => { req.destroy(); done(false); });
}

function openBrowser() {
  if (opened) return;
  opened = true;
  if (process.platform === 'win32') {
    try {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } catch (error) { /* اگر مرورگر باز نشد، کاربر آدرس را دستی باز می‌کند */ }
  }
}

function showBanner() {
  if (bannerShown) return;
  bannerShown = true;
  console.log('');
  console.log('========================================');
  console.log('  Hamyar-ERP v1.1.0  (Hamyar / AvrinSegal)');
  console.log('  ready at: ' + url);
  console.log('  close this window to stop the server');
  console.log('  برای توقفِ برنامه، همین پنجره را ببندید.');
  console.log('========================================');
}

function ready() {
  showBanner();
  openBrowser();
}

function giveUp() {
  if (giveUpShown) return;
  giveUpShown = true;
  console.error('');
  console.error('========================================');
  console.error('  سرور پس از ۳ دقیقه آماده نشد (server did not become ready).');
  console.error('  مرورگر به‌هرحال باز می‌شود؛ اگر صفحه نیامد، این آدرس را دستی باز کنید:');
  console.error('    ' + url);
  console.error('  اگر باز هم کار نکرد: این پنجره را ببندید، چند لحظه صبر کنید و دوباره اجرا کنید.');
  console.error('  If it still fails, close this window and run the app again.');
  console.error('========================================');
  openBrowser();
}

function poll() {
  ping(1500, (healthy) => {
    if (healthy) return ready();
    if (++tries > MAX_TRIES) {
      giveUp();
      setTimeout(poll, 2000); // ادامه‌ی تلاش در پس‌زمینه تا وقتی پنجره باز است
      return;
    }
    setTimeout(poll, 500);
  });
}

/** اگر نمونه‌ی دیگری از همین برنامه روی این پورت در حال اجراست، سرورِ دوم را بالا نمی‌آوریم */
ping(2000, (alreadyRunning) => {
  if (alreadyRunning) {
    showBanner();
    console.log('  همیار هم‌اکنون در حالِ اجراست؛ مرورگر باز می‌شود. (already running)');
    openBrowser();
    setTimeout(() => process.exit(0), 1000);
    return;
  }
  try {
    require('./server.cjs');
  } catch (error) {
    console.error('اجرای سرور ممکن نشد:', (error && error.message) || error);
    process.exit(1);
  }
  poll();
});
