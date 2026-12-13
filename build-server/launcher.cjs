/**
 * Hamyar-ERP desktop launcher (v0.0.1)
 * Starts the bundled ERP server and opens the default browser on Windows.
 * The `dist` folder must stay next to the EXE (UI assets are served from it).
 *
 * طراحیِ جدید (v1.2) — نتیجه‌ی رفعِ باگِ «server did not become ready»:
 *  ۱) منبعِ واحدِ حقیقت برای پورت: متغیرِ محیطی PORT ← فایلِ .env کنارِ exe ← پیش‌فرضِ 8080؛
 *     همان مقدار با process.env.PORT به سرورِ باندل‌شده هم داده می‌شود تا هرگز ناهماهنگ نشوند.
 *  ۲) کنسول فقط متنِ انگلیسی/ASCII چاپ می‌کند تا در CMD هیچ‌وقت به‌هم نریزد؛
 *     همه‌ی توضیح‌های فارسی در فایلِ logs/launcher-debug.log (UTF-8) نوشته می‌شوند.
 *  ۳) هر قدم در فایلِ لاگ ثبت می‌شود تا اگر exe درست اجرا نشد، دقیقاً معلوم باشد مشکل از کجاست.
 *  ۴) اگر پورت توسط برنامه‌ی دیگری اشغال باشد، سرور را بالا نمی‌آوریم و پیامِ دقیق می‌دهیم.
 *  ۵) اگر تشخیصِ آماده‌شدن در بودجه‌ی زمانی موفق نشد، به‌هرحال مرورگر باز می‌شود (fallback)
 *     و در پس‌زمینه همچنان تلاش می‌کنیم؛ به‌محضِ آماده‌شدن، بنر و مرورگر نشان داده می‌شوند.
 *  ۶) حالتِ «--diagnose»: گزارشِ کاملِ محیط، فایل‌ها، پورت و سلامتِ سرور در
 *     logs/diagnose-report.txt می‌نویسد (ابزارِ دیباگ برای پشتیبانیِ آینده).
 */
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const LAUNCHER_VERSION = '1.3.0';

/* ------------------------------------------------------------------ */
/* پوشه‌ی برنامه: در بسته‌ی pkg، کنارِ خودِ exe؛ در حالتِ node، مسیرِ جاری */
/* ------------------------------------------------------------------ */
const appDir = process.pkg ? path.dirname(process.execPath) : process.cwd();
try { process.chdir(appDir); } catch (error) { /* cwd همان می‌ماند */ }

/* ------------------------------------------------------------------ */
/* لاگِ دیباگ: logs/launcher-debug.log — همیشه به انتهای فایل اضافه می‌شود */
/* ------------------------------------------------------------------ */
let logStream = null;
let logFilePath = '(log disabled)';
try {
  const logsDir = path.join(appDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  logFilePath = path.join(logsDir, 'launcher-debug.log');
  logStream = fs.createWriteStream(logFilePath, { flags: 'a' });
  logStream.on('error', () => { logStream = null; });
} catch (error) { /* اگر ساختِ پوشه‌ی لاگ ممکن نشد، برنامه با کنسول ادامه می‌دهد */ }

/** نوشتنِ سطرِ زمان‌دار فقط در فایلِ لاگ (می‌تواند فارسی باشد؛ فایل UTF-8 است) */
function dbg(line) {
  const stamp = new Date().toISOString();
  if (logStream) logStream.write(`[${stamp}] ${line}\n`);
}

/** پیامِ کاربر در کنسول — فقط ASCII تا در CMD با هر فونتی درست دیده شود؛ همین متن در لاگ هم می‌رود */
function out(line) {
  console.log(line);
  dbg(line);
}

/** پیامِ خطا در کنسول (stderr) + لاگ */
function errOut(line) {
  console.error(line);
  dbg('[stderr] ' + line);
}

/** آغازِ نشستِ جدید در لاگ */
dbg('');
dbg(`=== Hamyar-ERP launcher v${LAUNCHER_VERSION} start — pid=${process.pid} ===`);
dbg(`platform=${process.platform} node=${process.version} appDir=${appDir}`);
dbg(`argv=${JSON.stringify(process.argv)}`);
dbg(`logFile=${logFilePath}`);

/* ------------------------------------------------------------------------- */
/* نسخه‌ی برنامه — منبعِ واحدِ حقیقت: فایلِ VERSION کنارِ exe که اسکریپتِ ساخت  */
/* از package.json می‌نویسد؛ در حالتِ اجرا با node از LAUNCHER_VERSION استفاده */
/* می‌شود تا نسخه‌ی لانچر و بسته هرگز ناهماهنگ نشوند (قانونِ یکپارچگیِ نسخه).   */
/* ------------------------------------------------------------------------- */
const APP_VERSION = (() => {
  try {
    const raw = fs.readFileSync(path.join(appDir, 'VERSION'), 'utf8').trim();
    if (/^\d+\.\d+\.\d+$/.test(raw)) { dbg(`APP_VERSION=${raw} (source: VERSION file)`); return raw; }
    dbg(`VERSION file content invalid (${JSON.stringify(raw)}) — falling back to ${LAUNCHER_VERSION}`);
  } catch (error) { dbg(`APP_VERSION=${LAUNCHER_VERSION} (source: launcher default — VERSION file not present in node mode)`); }
  return LAUNCHER_VERSION;
})();

/* همه‌ی خروجیِ stdout/stderr (از جمله لاگ‌های خودِ سرور) به فایل هم می‌رود */
(function teeOutputs() {
  try {
    const origOut = process.stdout.write.bind(process.stdout);
    process.stdout.write = function (chunk, ...rest) {
      if (logStream) logStream.write(typeof chunk === 'string' ? chunk : String(chunk));
      return origOut(chunk, ...rest);
    };
    const origErr = process.stderr.write.bind(process.stderr);
    process.stderr.write = function (chunk, ...rest) {
      if (logStream) logStream.write(typeof chunk === 'string' ? chunk : String(chunk));
      return origErr(chunk, ...rest);
    };
    dbg('stdout/stderr tee to log file: OK');
  } catch (error) {
    dbg('tee setup failed: ' + ((error && error.message) || error));
  }
})();

/* ------------------------------------------------------------------ */
/* خواندنِ فایلِ .env کنارِ برنامه (اگر موجود باشد)                    */
/* ------------------------------------------------------------------ */
let portFromDotenv = false;
function loadDotEnv() {
  const file = path.join(appDir, '.env');
  let loaded = 0;
  try {
    if (!fs.existsSync(file)) { dbg('.env not found next to exe — defaults will be used'); return loaded; }
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1];
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      if (key === 'PORT' && process.env.PORT === undefined && value !== '') portFromDotenv = true;
      if (process.env[key] === undefined && value !== '') { process.env[key] = value; loaded++; }
    }
    dbg(`.env loaded from ${file} — ${loaded} new variable(s)`);
  } catch (error) {
    dbg('.env read failed: ' + ((error && error.message) || error));
  }
  return loaded;
}

const dotenvCount = loadDotEnv();

/* ------------------------------------------------------------------ */
/* تعیینِ پورت — منبعِ واحدِ حقیقت                                     */
/* ------------------------------------------------------------------ */
let portSource = 'default (8080)';
if (process.env.PORT !== undefined && String(process.env.PORT).trim() !== '') {
  portSource = portFromDotenv ? '.env file/PORT' : 'environment variable/PORT';
}
const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  dbg('PORT value invalid: ' + String(process.env.PORT) + ' — falling back to 8080');
  portSource = 'invalid PORT in env -> 8080';
}
const safePort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 8080;
process.env.PORT = String(safePort); // سرورِ باندل‌شده هم دقیقاً همین پورت را می‌بیند
dbg(`PORT resolved to ${safePort} (source: ${portSource}; dotenv vars=${dotenvCount})`);

// 127.0.0.1 به‌جای localhost: در بعضی سیستم‌ها «localhost» به IPv6 حل می‌شود و چک خراب می‌شود
const url = `http://127.0.0.1:${safePort}`;
const localhostUrl = `http://localhost:${safePort}`;

/* ------------------------------------------------------------------ */
/* ابزارهایِ بررسی                                                      */
/* ------------------------------------------------------------------ */
/** اتصالِ خامِ TCP — تشخیصِ «کسی روی این پورت هست یا نه» بدونِ توجه به HTTP */
function tcpProbe(timeoutMs, callback) {
  let settled = false;
  const done = (value, info) => { if (!settled) { settled = true; try { socket.destroy(); } catch (e) {} callback(value, info); } };
  const socket = net.connect({ host: '127.0.0.1', port: safePort });
  socket.setTimeout(timeoutMs);
  socket.on('connect', () => done(true, 'connected'));
  socket.on('timeout', () => done(false, 'timeout'));
  socket.on('error', (error) => done(false, (error && error.code) || (error && error.message) || 'error'));
}

/** پینگِ /api/health — 200 + بدنه‌ی JSON با ok:true یعنی برنامه آماده است */
function healthCheck(timeoutMs, callback) {
  let settled = false;
  const done = (value, info) => { if (!settled) { settled = true; try { req.destroy(); } catch (e) {} callback(value, info); } };
  const req = http.get({ host: '127.0.0.1', port: safePort, path: '/api/health', timeout: timeoutMs }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; if (body.length > 65536) req.destroy(); });
    res.on('end', () => {
      let okBody = false;
      try { const parsed = JSON.parse(body); okBody = parsed && parsed.ok === true; }
      catch (e) { okBody = body.includes('"ok":true'); }
      done(res.statusCode === 200 && okBody, { status: res.statusCode, preview: body.slice(0, 200) });
    });
    res.on('error', (error) => done(false, { error: (error && error.message) || 'response error' }));
  });
  req.on('error', (error) => done(false, { error: (error && error.code) || (error && error.message) || 'request error' }));
  req.on('timeout', () => done(false, { error: 'timeout' }));
}

/* ------------------------------------------------------------------ */
/* باز کردنِ مرورگر                                                     */
/* ------------------------------------------------------------------ */
let opened = false;
function openBrowser() {
  if (opened) return;
  opened = true;
  dbg(`openBrowser() requested for ${url}`);
  if (process.platform === 'win32') {
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
      child.on('error', (error) => dbg('browser spawn error: ' + ((error && error.message) || error)));
      child.unref();
      dbg('browser open command issued (cmd.exe /c start)');
    } catch (error) {
      dbg('browser open failed: ' + ((error && error.message) || error));
      errOut('  Could not auto-open the browser. Please open this address manually:');
      errOut('    ' + localhostUrl);
    }
  } else {
    dbg('non-Windows platform: browser auto-open skipped (test environment)');
  }
}

/* ------------------------------------------------------------------ */
/* بنرِ آماده‌شدن                                                       */
/* ------------------------------------------------------------------ */
let bannerShown = false;
function showBanner() {
  if (bannerShown) return;
  bannerShown = true;
  dbg('READY — health check passed; showing banner');
  out('');
  out('========================================');
  out('  Hamyar-ERP v' + APP_VERSION + '  (Hamyar / AvrinSegal)');
  out('  READY at: ' + localhostUrl);
  out('  (if the browser did not open, copy this address into your browser)');
  out('  close this window to stop the server');
  out('  debug log: logs\\launcher-debug.log');
  out('========================================');
}

function ready() {
  showBanner();
  openBrowser();
}

/* ------------------------------------------------------------------ */
/* پیامِ نهایی وقتی تشخیصِ آماده‌شدن در بودجه‌ی زمانی موفق نشد            */
/* ------------------------------------------------------------------ */
let giveUpShown = false;
function giveUp() {
  if (giveUpShown) return;
  giveUpShown = true;
  const lastReason = (lastFailure && lastFailure.info && lastFailure.info.error) ? String(lastFailure.info.error) : (lastFailure ? `status=${lastFailure.info && lastFailure.info.status}` : 'no response');
  dbg(`giveUp() after ${READY_BUDGET_TRIES} failed health checks; lastFailure=${JSON.stringify(lastFailure || {})}`);
  dbg('فارسی: سرور در بودجه‌ی زمانیِ آماده‌شدن پاسخ سلامت نداد؛ مرورگر به‌هرحال باز می‌شود و تلاش در پس‌زمینه ادامه دارد.');
  errOut('');
  errOut('========================================');
  errOut('  The server did not respond as ready within the time budget.');
  errOut('  last check result: ' + lastReason);
  errOut('  The browser is opened anyway; if the page does not load, wait a');
  errOut('  few seconds and refresh. The app address is:');
  errOut('    ' + localhostUrl);
  errOut('  Full Persian details: logs\\launcher-debug.log');
  errOut('  If it still fails, run "DIAGNOSE.bat" next to the exe to create');
  errOut('  a diagnostic report (logs\\diagnose-report.txt).');
  errOut('========================================');
  openBrowser();
}

/* ------------------------------------------------------------------ */
/* حلقه‌ی بررسیِ آماده‌شدن                                              */
/* ------------------------------------------------------------------ */
const HEALTH_TIMEOUT_MS = 1500;
const POLL_INTERVAL_MS = 500;
const READY_BUDGET_TRIES = 240; // 240 × ~500ms ≈ ۲ دقیقه بودجه‌ی آماده‌شدن
let tries = 0;
let lastFailure = null;

function poll() {
  healthCheck(HEALTH_TIMEOUT_MS, (healthy, info) => {
    if (healthy) { ready(); return; }
    tries++;
    lastFailure = { tries, info: info || {} };
    if (tries % 20 === 0) dbg(`health check still failing (try ${tries}): ${JSON.stringify(info || {})}`);
    if (tries > READY_BUDGET_TRIES) { giveUp(); setTimeout(poll, 2000); return; } // در پس‌زمینه ادامه می‌دهیم
    setTimeout(poll, POLL_INTERVAL_MS);
  });
}

/* ------------------------------------------------------------------ */
/* توقفِ امن: در ویندوز پنجره بسته نشود تا کاربر پیام را بخواند          */
/* ------------------------------------------------------------------ */
function pauseAndExit(exitCode, reasonEn) {
  errOut(reasonEn || '  Press Enter to close this window...');
  dbg(`pauseAndExit(${exitCode})`);
  if (process.platform === 'win32' && process.env.HAMYAR_NO_PAUSE !== '1') {
    try {
      process.stdin.setEncoding('utf8');
      process.stdin.once('data', () => process.exit(exitCode));
      process.stdin.resume();
      return;
    } catch (error) { /* fallthrough */ }
  }
  setTimeout(() => process.exit(exitCode), 300);
}

/* ------------------------------------------------------------------ */
/* خطاهایِ مرگبار — تا کاربر پیام را ببیند و لاگ کامل بماند             */
/* ------------------------------------------------------------------ */
process.on('uncaughtException', (error) => {
  dbg('uncaughtException: ' + ((error && error.stack) || String(error)));
  errOut('');
  errOut('  FATAL ERROR — the application stopped unexpectedly.');
  errOut('  Technical details were written to logs\\launcher-debug.log');
  pauseAndExit(1, '  Press Enter to close this window...');
});
process.on('unhandledRejection', (reason) => {
  dbg('unhandledRejection: ' + ((reason && (reason.stack || reason.message)) || String(reason)));
});

/* ------------------------------------------------------------------ */
/* حالتِ تشخیص: HamyarERP.exe --diagnose                                */
/* ------------------------------------------------------------------ */
function runDiagnose() {
  dbg('--- diagnose mode requested ---');
  const reportPath = path.join(appDir, 'logs', 'diagnose-report.txt');
  const lines = [];
  const fa = (s) => lines.push(s);
  const en = (s) => lines.push(s);
  const section = (title) => { lines.push(''); lines.push('====== ' + title + ' ======'); };

  en('Hamyar-ERP diagnostic report');
  en('generated: ' + new Date().toISOString());
  en('launcher version: ' + LAUNCHER_VERSION + ' | app version: ' + APP_VERSION + ' | node: ' + process.version + ' | platform: ' + process.platform);
  en('exe path: ' + process.execPath);
  en('app dir: ' + appDir);
  dbg(`diagnose: exePath=${process.execPath} appDir=${appDir}`);

  section('FILES');
  const distIndex = path.join(appDir, 'dist', 'index.html');
  const distOk = fs.existsSync(distIndex);
  en('dist/index.html : ' + (distOk ? 'FOUND' : 'MISSING  <-- UI assets are not next to the exe!'));
  fa('فارسی: dist/index.html ' + (distOk ? 'پیدا شد.' : 'پیدا نشد — پوشه‌ی dist باید کنارِ HamyarERP.exe باشد.'));
  const envFile = path.join(appDir, '.env');
  const envExists = fs.existsSync(envFile);
  en('.env file      : ' + (envExists ? 'FOUND' : 'not found (defaults are used — this is OK)'));
  if (envExists) {
    try {
      const envText = fs.readFileSync(envFile, 'utf8');
      const m = envText.match(/^\s*PORT\s*=\s*(\d+)/m);
      en('.env PORT      : ' + (m ? m[1] : '(not set inside .env)'));
    } catch (e) { en('.env read error: ' + ((e && e.message) || e)); }
  }
  const dataDir = path.join(appDir, '.data');
  en('.data dir      : ' + (fs.existsSync(dataDir) ? 'FOUND' : 'not found (created on first run)'));
  const serverSnap = path.join(appDir, 'server.cjs');
  en('server.cjs next to exe (external mode): ' + (fs.existsSync(serverSnap) ? 'FOUND' : 'not found (bundled inside exe — this is OK)'));

  section('PORT');
  en(`resolved port: ${safePort} (source: ${portSource})`);
  const tcpResult = { done: false };
  tcpProbe(1500, (open, info) => {
    tcpResult.done = true; tcpResult.open = open; tcpResult.info = info;
    en('TCP probe      : ' + (open ? `SOMETHING IS LISTENING on port ${safePort} (${info})` : `nothing listening (${info})`));
    fa('فارسی: پورتِ ' + safePort + ' ' + (open ? 'اشغال است (برنامه‌ای در حالِ گوش‌دادن است).' : 'خالی است.'));
    healthCheck(1500, (healthy, hInfo) => {
      tcpResult.health = healthy; tcpResult.hInfo = hInfo;
      en('health check   : ' + (healthy ? 'OK — /api/health returned ok:true' : `FAILED (${JSON.stringify(hInfo || {})})`));
      fa('فارسی: پاسخِ سلامتِ سرور ' + (healthy ? 'درست بود.' : 'ناموفق بود؛ جزئیات در همین گزارش آمده است.'));
      section('HOW TO READ THIS REPORT');
      fa('فارسی: اگر TCP اشغال بود ولی سلامت ناموفق بود، یعنی برنامه‌ی دیگری روی این پورت است؛ در .env مقدار PORT را عوض کنید.');
      fa('فارسی: اگر TCP خالی بود، یعنی سرور اجرا نشده است؛ لاگِ کامل در logs/launcher-debug.log است.');
      fa('فارسی: اگر dist/index.html پیدا نشد، پوشه‌ی dist کنارِ exe نیست.');
      fa('این گزارش را برای پشتیبانی ارسال کنید: ' + reportPath);
      fs.writeFileSync(reportPath, lines.join('\r\n') + '\r\n', 'utf8');
      out('');
      out('  Diagnostic report written to: logs\\diagnose-report.txt');
      out('  TCP: ' + (tcpResult.open ? 'port ' + safePort + ' in use' : 'port ' + safePort + ' free') +
          ' | Health: ' + (tcpResult.health ? 'OK' : 'FAILED'));
      dbg('diagnose report written to ' + reportPath);
      pauseAndExit(0, '  Press Enter to close this window...');
    });
  });
}

/* ------------------------------------------------------------------ */
/* نقطه‌ی شروع                                                          */
/* ------------------------------------------------------------------ */
if (process.argv.includes('--diagnose')) { runDiagnose(); return; }

/* چکِ پیش‌ازراه‌اندازی: فایل‌هایِ لازم کنارِ exe موجودند؟ */
const distIndex = path.join(appDir, 'dist', 'index.html');
if (!fs.existsSync(distIndex)) {
  dbg('PRE-START CHECK FAILED: dist/index.html not found at ' + distIndex);
  errOut('');
  errOut('  FATAL: the "dist" folder was not found next to HamyarERP.exe.');
  errOut('  The UI files are served from "dist" — keep the dist folder next to the exe.');
  errOut('  app dir was: ' + appDir);
  pauseAndExit(1, '  Press Enter to close this window...');
  return;
}
dbg('pre-start check: dist/index.html found');

/* اگر نمونه‌ی دیگری از همین برنامه روی این پورت در حالِ اجراست، سرورِ دوم را بالا نمی‌آوریم */
tcpProbe(2000, (portBusy) => {
  if (portBusy) {
    dbg('TCP probe before start: port ' + safePort + ' is busy — checking whether it is Hamyar itself');
    healthCheck(2000, (isHamyar, info) => {
      if (isHamyar) {
        dbg('port busy with a healthy Hamyar instance -> reuse it (no second server)');
        showBanner();
        out('  Hamyar-ERP is already running; opening the browser. (already running)');
        openBrowser();
        setTimeout(() => process.exit(0), 1000);
        return;
      }
      const ownerHint = (info && info.preview) ? String(info.preview).slice(0, 120) : '(unknown service)';
      dbg('port busy with a DIFFERENT service -> refusing to start; hint=' + ownerHint);
      errOut('');
      errOut('  FATAL: port ' + safePort + ' is used by another program.');
      errOut('  Hamyar needs that port. To fix: create/edit the ".env" file next to');
      errOut('  HamyarERP.exe and set a different port, for example:  PORT=8081');
      errOut('  Then run HamyarERP.exe again.');
      errOut('  (details in logs\\launcher-debug.log)');
      pauseAndExit(1, '  Press Enter to close this window...');
    });
    return;
  }
  dbg('TCP probe: port ' + safePort + ' is free — starting bundled server');

  /* راه‌اندازیِ سرورِ باندل‌شده */
  try {
    require('./server.cjs');
    dbg('require("./server.cjs") returned without throwing');
  } catch (error) {
    dbg('SERVER START FAILED: ' + ((error && error.stack) || String(error)));
    errOut('');
    errOut('  FATAL: the bundled server could not start.');
    errOut('  Technical details (full stack) were written to logs\\launcher-debug.log');
    pauseAndExit(1, '  Press Enter to close this window...');
    return;
  }

  /* در ویندوز کدِ صفحه را UTF-8 می‌کنیم تا اگر فونتِ کنسول پشتیبانی کرد، نویسه‌ها درست دیده شوند */
  if (process.platform === 'win32') {
    try { execSync('chcp 65001', { stdio: 'ignore' }); dbg('chcp 65001: OK'); }
    catch (error) { dbg('chcp 65001 failed: ' + ((error && error.message) || error)); }
  }

  out('');
  out('  Starting Hamyar-ERP ...  (address: ' + localhostUrl + ')');
  out('  waiting for the server to become ready — see logs\\launcher-debug.log for details');
  poll();
});
