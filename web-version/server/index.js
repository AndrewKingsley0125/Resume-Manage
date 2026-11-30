// Resume Manager — web version. Serves the app's pages and answers the calls that the Electron
// main process answered, over HTTP.
//
//   PORT          web port (default 17380)
//   HOST          address to listen on (default 127.0.0.1, this computer only)
//   DATA_DIR      where profiles, resumes and settings are kept (default web-version/data)
//   APP_PASSWORD  sign-in password; required when HOST is not this computer only
//   ALLOWED_HOSTS extra host names the app may be reached by, comma separated
//   COOKIE_SECURE set to 1 when served over HTTPS
//   CHROME_PATH   Chrome/Edge used to render PDFs (found automatically otherwise)
//   RM_SECRET     key for encrypting sensitive fields (a key file in DATA_DIR otherwise)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createCipher } = require('./cipher');
const { createHandlers } = require('./handlers');
const { closePdf } = require('./pdf');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 17380;
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PASSWORD = process.env.APP_PASSWORD || '';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const VERSION = require('../package.json').version;
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

if (!LOOPBACK.has(HOST) && !PASSWORD) {
  console.error(`Refusing to listen on ${HOST} without APP_PASSWORD: anyone who can reach it would see your profiles.`);
  process.exit(1);
}

// ---------- Static files ----------
const STATIC = [
  {prefix: '/shared/', dir: path.join(ROOT, 'src', 'shared')},
  {prefix: '/', dir: path.join(ROOT, 'src', 'renderer')},
];
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json'};
function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/favicon.ico') return sendFile(res, path.join(ROOT, 'src', 'icon.png'));
  for (const {prefix, dir} of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    const file = path.join(dir, decodeURIComponent(pathname.slice(prefix.length)));
    if (!file.startsWith(dir + path.sep)) break;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file);
  }
  res.writeHead(404, {'Content-Type': 'text/plain'});res.end('Not found');
}
function sendFile(res, file) {
  res.writeHead(200, {'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache'});
  fs.createReadStream(file).pipe(res);
}

// ---------- Sign-in (only with APP_PASSWORD) ----------
const sessions = new Map(); // token -> expires
const SESSION_MS = 30 * 24 * 3600 * 1000;
const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
function signedIn(req) {
  if (!PASSWORD) return true;
  const token = cookies(req).rm_session;
  const expires = token && sessions.get(token);
  return !!expires && expires > Date.now();
}
const attempts = new Map();
function loginPage(res, message = '') {
  res.writeHead(message ? 401 : 200, {'Content-Type': 'text/html; charset=utf-8'});
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Resume Manager — Sign in</title>
<style>body{font-family:system-ui,sans-serif;background:#0f1115;color:#e7e9ee;display:grid;place-items:center;min-height:100vh;margin:0}
form{background:#171a21;padding:28px;border-radius:12px;width:300px;box-shadow:0 10px 30px rgba(0,0,0,.4)}h1{font-size:18px;margin:0 0 16px}
input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #2b303b;background:#0f1115;color:inherit;margin-bottom:12px}
button{width:100%;padding:10px;border:0;border-radius:8px;background:#4a5cff;color:#fff;font-weight:600;cursor:pointer}p{color:#ff7b7b;font-size:13px;margin:0 0 10px}</style></head>
<body><form method="post" action="/login"><h1>Resume Manager</h1>${message ? `<p>${message}</p>` : ''}<input type="password" name="password" placeholder="Password" autofocus required><button>Sign in</button></form></body></html>`);
}
async function handleLogin(req, res) {
  const ip = req.socket.remoteAddress || '';
  const recent = (attempts.get(ip) || []).filter(t => Date.now() - t < 15 * 60 * 1000);
  if (recent.length >= 10) return loginPage(res, 'Too many attempts. Try again later.');
  const body = new URLSearchParams((await readBody(req, 10000)).toString('utf8'));
  const given = Buffer.from(String(body.get('password') || ''));
  const expected = Buffer.from(PASSWORD);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    attempts.set(ip, [...recent, Date.now()]);
    return loginPage(res, 'Wrong password.');
  }
  attempts.delete(ip);
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, Date.now() + SESSION_MS);
  res.writeHead(303, {Location: '/', 'Set-Cookie': `rm_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${COOKIE_SECURE ? '; Secure' : ''}`});
  res.end();
}

// ---------- Requests ----------
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {reject(Object.assign(new Error('Request too large.'), {status: 413}));req.destroy();return;}
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
// Buffers (PDFs read or rendered) travel as base64; web-api.js turns them back into bytes.
function encode(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return {__b64: Buffer.from(value).toString('base64')};
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object' && value.constructor === Object) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = encode(v);
    return out;
  }
  return value;
}
const sendJson = (res, status, value) => {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value === undefined ? null : value));
};

const allowedHosts = new Set([...LOOPBACK, ...String(process.env.ALLOWED_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)]);
if (!LOOPBACK.has(HOST) && HOST !== '0.0.0.0' && HOST !== '::') allowedHosts.add(HOST.toLowerCase());
function hostAllowed(req) {
  // Stops DNS rebinding: a page on another site cannot reach this server under its own name.
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return allowedHosts.has(host) || (!LOOPBACK.has(HOST) && !process.env.ALLOWED_HOSTS);
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();} catch (_) {return false;}
}
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// ---------- Server-sent events ----------
const streams = new Set();
function broadcast(type, data) {
  const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const s of streams) s.res.write(line);
}

const app = createHandlers({dataDir: DATA_DIR, cipher: createCipher(DATA_DIR), version: VERSION, broadcast});
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

const server = http.createServer(async (req, res) => {
  try {
    if (!hostAllowed(req)) {res.writeHead(421);res.end('Unknown host');return;}
    const url = new URL(req.url, 'http://local');
    const {pathname} = url;
    if (pathname === '/login') {
      if (req.method === 'POST') return await handleLogin(req, res);
      return loginPage(res);
    }
    if (!signedIn(req)) {
      if (pathname.startsWith('/api/')) return sendJson(res, 401, {error: 'Signed out. Reload the page to sign in.'});
      res.writeHead(303, {Location: '/login'});res.end();return;
    }
    if (pathname === '/logout') {
      sessions.delete(cookies(req).rm_session);
      res.writeHead(303, {Location: '/login', 'Set-Cookie': 'rm_session=; Path=/; Max-Age=0'});res.end();return;
    }
    if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

    // Downloads are opened by a plain link, so they carry a one-off token instead of the header.
    if (pathname.startsWith('/api/download/') && req.method === 'GET') {
      const item = app.takeDownload(pathname.slice('/api/download/'.length));
      if (!item) {res.writeHead(404);res.end('This download has expired.');return;}
      res.writeHead(200, {'Content-Type': item.type || 'application/octet-stream', 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${item.name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(item.name)}`});
      res.end(item.data);return;
    }
    if (pathname === '/api/events' && req.method === 'GET') {
      const clientId = url.searchParams.get('client') || '';
      if (!CLIENT_ID.test(clientId)) {res.writeHead(400);res.end();return;}
      let area = null;
      try {area = JSON.parse(url.searchParams.get('area') || 'null');} catch (_) { /* none */ }
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive'});
      res.write('retry: 3000\n\n');
      const entry = {res, clientId};
      streams.add(entry);
      app.clientConnected(clientId, area && typeof area === 'object' ? area : null);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => {clearInterval(ping);streams.delete(entry);app.clientDisconnected(clientId);});
      return;
    }

    // Every other call comes from web-api.js with its tab id in a header, which a page on another
    // site cannot send here without the browser asking first (and that request is never allowed).
    const clientId = String(req.headers['x-rm-client'] || '');
    if (req.method !== 'POST' || !CLIENT_ID.test(clientId) || !sameOrigin(req)) return sendJson(res, 403, {error: 'Forbidden'});
    const ctx = {clientId, isLocal: isLocal(req)};

    if (pathname === '/api/upload') {
      const body = await readBody(req, 300 * 1024 * 1024);
      return sendJson(res, 200, {ok: true, path: app.saveUpload(url.searchParams.get('name'), body)});
    }
    if (pathname.startsWith('/api/rpc/')) {
      const channel = decodeURIComponent(pathname.slice('/api/rpc/'.length));
      const fn = app.handlers[channel];
      if (!fn) return sendJson(res, 404, {error: `Unknown call: ${channel}`});
      const body = await readBody(req, 100 * 1024 * 1024);
      const {args = []} = body.length ? JSON.parse(body.toString('utf8')) : {};
      try {
        return sendJson(res, 200, encode(await fn(ctx, ...(Array.isArray(args) ? args : []))));
      } catch (err) {
        return sendJson(res, 500, {error: err && err.message ? err.message : String(err)});
      }
    }
    sendJson(res, 404, {error: 'Not found'});
  } catch (err) {
    if (!res.headersSent) sendJson(res, err.status || 500, {error: err.message || String(err)});
    else res.end();
  }
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('Stopping…');
  const force = setTimeout(() => process.exit(0), 8000);
  for (const s of streams) s.res.end();
  await app.stop();
  await closePdf();
  server.close();
  clearTimeout(force);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

app.start().then(() => {
  server.listen(PORT, HOST, () => {
    const shown = LOOPBACK.has(HOST) || HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`Resume Manager (web) ${VERSION} running at http://${shown}:${PORT}`);
    console.log(`Data folder: ${DATA_DIR}`);
    if (!PASSWORD) console.log('No APP_PASSWORD set: only this computer can open it.');
  });
}).catch(err => {console.error('Failed to start:', err);process.exit(1);});
