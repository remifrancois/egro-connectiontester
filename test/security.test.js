// Integration tests: start the real server on a spare port with a temporary data dir and probe it.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 3187, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-sec-'));
let child;
const req = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers: { Host: `127.0.0.1:${PORT}`, ...headers } }, (res) => {
    let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
  });
  r.on('error', reject); if (body) r.write(body); r.end();
});
const json = { 'Content-Type': 'application/json' };

test.before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await req('GET', '/'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
test.after(() => { child.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('rejects foreign Host headers (DNS rebinding)', async () => {
  assert.strictEqual((await req('GET', '/api/history', { headers: { Host: 'evil.com' } })).status, 403);
  assert.strictEqual((await req('GET', '/api/history', { headers: { Host: '127.0.0.1:9999' } })).status, 403);
});
test('rejects cross-site Origin on writes, including null', async () => {
  for (const origin of ['https://evil.com', 'null', 'http://localhost:3000']) {
    const r = await req('POST', '/api/history', { headers: { ...json, Origin: origin }, body: '{"target":"kiro.dev"}' });
    assert.strictEqual(r.status, 403, origin);
  }
});
test('rejects cross-site and same-site fetches by Sec-Fetch-Site, allows same-origin', async () => {
  for (const site of ['cross-site', 'same-site']) assert.strictEqual((await req('GET', '/api/network', { headers: { 'Sec-Fetch-Site': site } })).status, 403, site);
  assert.strictEqual((await req('GET', '/api/regions', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
});
test('serves only the static allowlist', async () => {
  for (const p of ['/server.js', '/package.json', '/data/history.json', '/public/app.js', '/../server.js', '/%2e%2e/server.js']) {
    assert.strictEqual((await req('GET', p)).status, 404, p);
  }
  assert.strictEqual((await req('GET', '/app.js')).status, 200);
});
test('sends security headers', async () => {
  const h = (await req('GET', '/')).headers;
  assert.match(h['content-security-policy'], /script-src 'self'/); assert.doesNotMatch(h['content-security-policy'], /script-src[^;]*unsafe-inline/);
  assert.strictEqual(h['x-content-type-options'], 'nosniff'); assert.strictEqual(h['x-frame-options'], 'DENY');
  assert.strictEqual(h['referrer-policy'], 'no-referrer'); assert.strictEqual(h['cache-control'], 'no-store');
});
test('index.html has no inline script', async () => {
  const html = (await req('GET', '/')).body;
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'inline <script> found');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'inline event handler found');
});
test('rejects hostile host values before they reach a command', async () => {
  for (const h of ['1.1.1.1;id', '-c1', '$(id).com', 'a.com\nid', '::1', 'a b', '-', '`id`.com', 'a.com/../x']) {
    for (const route of ['/api/ping/once', '/api/ping', '/api/https', '/api/dns']) {
      assert.strictEqual((await req('POST', `${route}?host=${encodeURIComponent(h)}`)).status, 400, route + ' ' + h);
    }
  }
});
test('rejects unknown regions and speed sizes', async () => {
  for (const r of ['__proto__', 'constructor', 'toString']) assert.strictEqual((await req('POST', `/api/region/check?region=${r}`)).status, 400, r);
  assert.strictEqual((await req('POST', '/api/speed/download?bytes=999999999999')).status, 400);
});
test('limits body size (413) and rejects invalid JSON (400)', async () => {
  const big = JSON.stringify({ target: 'kiro.dev', notes: 'a'.repeat(400000) });
  assert.strictEqual((await req('POST', '/api/history', { headers: json, body: big })).status, 413);
  assert.strictEqual((await req('POST', '/api/history', { headers: json, body: '{bad' })).status, 400);
});
test('history input is sanitised and prototype pollution has no effect', async () => {
  const body = '{"target":"kiro.dev","__proto__":{"polluted":1},"wifi":{"__proto__":{"x":1}},"connectionType":"<script>","samples":["x",5]}';
  const r = await req('POST', '/api/history', { headers: json, body });
  assert.strictEqual(r.status, 201); const e = JSON.parse(r.body);
  assert.strictEqual(e.connectionType, 'other'); assert.deepStrictEqual(e.samples, [null, 5]); assert.strictEqual(({}).polluted, undefined);
});
test('data files are owner-only', { skip: process.platform === 'win32' }, async () => {
  await req('POST', '/api/history', { headers: json, body: '{"target":"kiro.dev"}' });
  assert.strictEqual(fs.statSync(path.join(DATA, 'history.json')).mode & 0o077, 0);
  assert.strictEqual(fs.statSync(DATA).mode & 0o077, 0);
});
