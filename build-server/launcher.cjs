/**
 * Hamyar-ERP desktop launcher (v0.1)
 * Starts the bundled ERP server and opens the default browser on Windows.
 * The `dist` folder must stay next to the EXE (UI assets are served from it).
 */
const { spawn } = require('child_process');
const http = require('http');

const port = Number(process.env.PORT || 8080);
const url = `http://localhost:${port}`;

require('./server.cjs');

let tries = 0;
function ping() {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => {
    res.resume();
    if (res.statusCode && res.statusCode < 500) ready();
    else retry();
  });
  req.on('error', retry);
  req.on('timeout', () => { req.destroy(); retry(); });
}
function retry() {
  if (++tries > 240) {
    console.error('server did not become ready — please try again');
    return;
  }
  setTimeout(ping, 500);
}
function ready() {
  console.log('');
  console.log('========================================');
  console.log('  Hamyar-ERP v0.1  (AvrinSegal)');
  console.log('  ready at: ' + url);
  console.log('  close this window to stop the server');
  console.log('========================================');
  if (process.platform === 'win32') {
    try {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { /* ignore */ }
  }
}
ping();
