// Connection Tester - local web app to test the connection from this machine to Kiro / AWS / any host.
// Zero dependencies. Binds to loopback only. MIT licensed (see LICENSE).
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const https = require('https');
const dns = require('dns');
const crypto = require('crypto');
const { execFile } = require('child_process');
const Stats = require('./public/stats.js');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------- helpers
// Defence in depth for the local UI: no inline script, no framing, no third-party connections, no referrer leaks.
const SEC_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin',
};
const sendJson = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(JSON.stringify(body));
};
const sendFile = (res, file, type) => fs.readFile(file, (e, data) => {
  if (e) return sendJson(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(data);
});
const run = (cmd, args, timeout = 15000) =>
  new Promise((resolve) => execFile(cmd, args, { timeout }, (e, so, se) => resolve(e && !so ? '' : (so || '') + (se || ''))));

// Hostname or IPv4 only. No leading '-' possible, so it can never be read as a ping option.
const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const validHost = (h) => typeof h === 'string' && h.length > 0 && h.length <= 253 && (net.isIPv4(h) || HOSTNAME_RE.test(h));

// ---------------------------------------------------------------- ping
const pingArgs = (count, host) => IS_WIN
  ? ['-n', String(count), '-w', '2000', host]
  : IS_MAC ? ['-c', String(count), '-t', '10', host]
  : ['-c', String(count), '-w', '10', host];

// Parses ping output from macOS / Linux ("min/avg/max = a/b/c", "x% packet loss") and Windows ("Average = 13ms", "(0% loss)").
function parsePingOutput(out) {
  const loss = /(\d+(?:\.\d+)?)% (?:packet )?loss/.exec(out);
  const rtt = /= ([\d.]+)\/([\d.]+)\/([\d.]+)/.exec(out);
  const win = /Minimum = (\d+)ms, Maximum = (\d+)ms, Average = (\d+)ms/.exec(out);
  const rttMs = rtt ? { min: +rtt[1], avg: +rtt[2], max: +rtt[3] } : win ? { min: +win[1], avg: +win[3], max: +win[2] } : null;
  return { ok: !!rttMs, packetLossPercent: loss ? parseFloat(loss[1]) : null, rttMs };
}

function icmpPing(host, count = 4) {
  return new Promise((resolve) => {
    execFile('ping', pingArgs(count, host), { timeout: 15000 }, (err, stdout, stderr) => {
      const out = (stdout || '') + (stderr || '');
      resolve({ ...parsePingOutput(out), raw: out.trim() });
    });
  });
}

// ICMP is often filtered (e.g. AWS endpoints), so also measure a TCP connect to 443.
function tcpCheck(host, port = 443, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const sock = net.connect({ host, port, timeout: timeoutMs });
    const done = (ok, error) => {
      sock.destroy();
      resolve({ ok, port, ms: ok ? Number(process.hrtime.bigint() - start) / 1e6 : null, error });
    };
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false, 'timeout'));
    sock.once('error', (e) => done(false, e.code || e.message));
  });
}

// HTTPS probe: DNS, TCP connect, TLS handshake and time to first byte of a HEAD request. Any HTTP status counts as reachable.
function httpsProbe(host, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const ms = () => Number(process.hrtime.bigint() - t0) / 1e6;
    const r = { host, ok: false };
    let tDns = null, tTcp = null, tTls = null, finished = false;
    const finish = (extra) => { if (finished) return; finished = true; Object.assign(r, extra); req.destroy(); resolve(r); };
    const req = https.request({ host, port: 443, method: 'HEAD', path: '/', agent: false, timeout: timeoutMs,
      headers: { 'User-Agent': 'connection-tester', Accept: '*/*', Connection: 'close' } }, (res) => {
      const ttfb = ms();
      const dnsMs = tDns ?? 0, tcpMs = tTcp != null ? tTcp - dnsMs : null, tlsMs = tTls != null && tTcp != null ? tTls - tTcp : null;
      finish({ ok: true, status: res.statusCode, dnsMs, tcpMs, tlsMs, serverMs: tTls != null ? ttfb - tTls : null, ttfbMs: ttfb, tls: r.tls || null });
    });
    req.on('socket', (s) => {
      s.once('lookup', () => { tDns = ms(); });
      s.once('connect', () => { tTcp = ms(); });
      s.once('secureConnect', () => { tTls = ms(); try { r.tls = s.getProtocol(); } catch { /* ignore */ } });
    });
    req.on('timeout', () => finish({ error: 'timeout' }));
    req.on('error', (e) => finish({ error: e.code || e.message }));
    req.end();
  });
}

// DNS resolution time against the configured resolver (resolve4 queries the resolver, not the OS cache).
async function dnsTest(host, n = 3) {
  if (net.isIPv4(host)) return { host, ok: false, error: 'IP address: no DNS lookup needed' };
  const samples = [];
  for (let i = 0; i < n; i++) {
    const s = process.hrtime.bigint();
    try { await dns.promises.resolve4(host); samples.push(Number(process.hrtime.bigint() - s) / 1e6); }
    catch (e) { return { host, ok: false, error: e.code || e.message }; }
  }
  return { host, ok: true, avgMs: samples.reduce((a, b) => a + b, 0) / n, minMs: Math.min(...samples), samples, resolver: dns.getServers()[0] || null };
}

function pingOnce(host) {
  // Single echo. A timeout is the "ping out" signal.
  const args = IS_WIN ? ['-n', '1', '-w', '2000', host] : IS_MAC ? ['-c', '1', '-W', '2000', host] : ['-c', '1', '-W', '2', host];
  return new Promise((resolve) => execFile('ping', args, { timeout: 5000 }, (err, stdout) => {
    const m = /time[=<]([\d.]+) ?ms/.exec(stdout || '');  // also matches Windows "time=12ms" / "time<1ms"
    resolve({ host, time: new Date().toISOString(), ok: !!m, ms: m ? parseFloat(m[1]) : null });
  }));
}

// ---------------------------------------------------------------- AWS regions
const REGIONS = {
  'us-east-1': 'N. Virginia', 'us-east-2': 'Ohio', 'us-west-1': 'N. California', 'us-west-2': 'Oregon',
  'ca-central-1': 'Canada Central', 'ca-west-1': 'Calgary', 'mx-central-1': 'Mexico', 'sa-east-1': 'São Paulo',
  'eu-central-1': 'Frankfurt', 'eu-central-2': 'Zurich', 'eu-west-1': 'Ireland', 'eu-west-2': 'London',
  'eu-west-3': 'Paris', 'eu-north-1': 'Stockholm', 'eu-south-1': 'Milan', 'eu-south-2': 'Spain',
  'ap-east-1': 'Hong Kong', 'ap-south-1': 'Mumbai', 'ap-south-2': 'Hyderabad', 'ap-southeast-1': 'Singapore',
  'ap-southeast-2': 'Sydney', 'ap-southeast-3': 'Jakarta', 'ap-southeast-4': 'Melbourne', 'ap-southeast-5': 'Malaysia',
  'ap-northeast-1': 'Tokyo', 'ap-northeast-2': 'Seoul', 'ap-northeast-3': 'Osaka',
  'af-south-1': 'Cape Town', 'me-south-1': 'Bahrain', 'me-central-1': 'UAE', 'il-central-1': 'Tel Aviv',
};

async function regionCheck(region) {
  const host = `ec2.${region}.amazonaws.com`;
  let addr;
  try { addr = (await dns.promises.lookup(host, { family: 4 })).address; }
  catch { return { region, host, ok: false, error: 'DNS (region may be opt-in/disabled)' }; }
  const samples = [];
  let lastErr;
  for (let i = 0; i < 3; i++) {
    const r = await tcpCheck(addr);
    if (r.ok) samples.push(r.ms); else lastErr = r.error;
  }
  if (!samples.length) return { region, host, ok: false, error: lastErr || 'unreachable' };
  samples.sort((a, b) => a - b);
  return { region, host, ok: true, minMs: samples[0], medMs: samples[Math.floor(samples.length / 2)], samples: samples.length };
}

// ---------------------------------------------------------------- speed test
// Measured against Cloudflare's public speed endpoint. Sizes come from an allowlist.
const SPEED_BASE = 'https://speed.cloudflare.com';
const SIZES = new Set([100000, 1000000, 5000000, 10000000, 25000000]);

async function downloadTest(bytes) {
  const start = process.hrtime.bigint();
  const r = await fetch(`${SPEED_BASE}/__down?bytes=${bytes}`, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`remote status ${r.status}`);
  let got = 0;
  for await (const chunk of r.body) got += chunk.length;
  const sec = Number(process.hrtime.bigint() - start) / 1e9;
  return { bytes: got, seconds: sec, mbps: (got * 8) / sec / 1e6 };
}
async function uploadTest(bytes) {
  const body = Buffer.alloc(bytes, 97);
  const start = process.hrtime.bigint();
  const r = await fetch(`${SPEED_BASE}/__up`, {
    method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(30000),
  });
  await r.arrayBuffer();
  if (!r.ok) throw new Error(`remote status ${r.status}`);
  const sec = Number(process.hrtime.bigint() - start) / 1e9;
  return { bytes, seconds: sec, mbps: (bytes * 8) / sec / 1e6 };
}
async function latencyTest(n = 5) {
  const samples = [];
  for (let i = 0; i < n; i++) {
    const s = process.hrtime.bigint();
    const r = await fetch(`${SPEED_BASE}/__down?bytes=0`, { signal: AbortSignal.timeout(10000) });
    await r.arrayBuffer();
    samples.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  const avg = samples.reduce((a, b) => a + b, 0) / n;
  const jitter = samples.slice(1).reduce((a, v, i) => a + Math.abs(v - samples[i]), 0) / (n - 1);
  return { avgMs: avg, minMs: Math.min(...samples), jitterMs: jitter };
}

// ---------------------------------------------------------------- local network details (macOS)
let netCache = { at: 0, value: null };
async function networkInfo() {
  if (Date.now() - netCache.at < 30000 && netCache.value) return netCache.value;
  const info = { supported: IS_MAC, interface: null, port: null, ip: null, gateway: null, suggestedType: null, wifi: null };
  if (!IS_MAC) { info.note = 'Network details are only collected on macOS.'; return info; }

  const route = await run('route', ['-n', 'get', 'default'], 5000);
  info.interface = (/interface:\s*(\S+)/.exec(route) || [])[1] || null;
  info.gateway = (/gateway:\s*(\S+)/.exec(route) || [])[1] || null;
  if (!info.interface) { info.note = 'No default route: not connected.'; return info; }

  const ports = await run('networksetup', ['-listallhardwareports'], 5000);
  for (const block of ports.split(/\n\s*\n/)) {
    const p = /Hardware Port:\s*(.+)/.exec(block), d = /Device:\s*(\S+)/.exec(block);
    if (p && d && d[1] === info.interface) info.port = p[1].trim();
  }
  info.ip = (await run('ipconfig', ['getifaddr', info.interface], 3000)).trim() || null;

  const port = (info.port || '').toLowerCase();
  info.suggestedType = /wi-?fi|airport/.test(port) ? 'wifi'
    : /iphone|ipad|android|cellular|modem|rndis/.test(port) ? 'mobile'
    : /ethernet|lan|thunderbolt/.test(port) ? 'wired' : 'other';

  if (info.suggestedType === 'wifi') {
    const out = await run('system_profiler', ['SPAirPortDataType', '-json'], 25000);
    try {
      const ifs = JSON.parse(out).SPAirPortDataType[0].spairport_airport_interfaces || [];
      const cur = (ifs.find((i) => i._name === info.interface) || {}).spairport_current_network_information;
      if (cur) {
        const name = cur._name && cur._name !== '<redacted>' ? cur._name : null;
        const [signal, noise] = (cur.spairport_signal_noise || '').split('/').map((s) => s.trim());
        info.wifi = {
          ssid: name, ssidRedacted: !name,
          channel: cur.spairport_network_channel || null,
          phyMode: cur.spairport_network_phymode || null,
          security: (cur.spairport_security_mode || '').replace('spairport_security_mode_', '') || null,
          signal: signal || null, noise: noise || null,
          txRateMbps: cur.spairport_network_rate ?? null,
          country: cur.spairport_network_country_code || null,
        };
      }
    } catch { /* leave wifi null */ }
  }
  netCache = { at: Date.now(), value: info };
  return info;
}

// ---------------------------------------------------------------- history (local JSON file)
const TYPES = ['mobile', 'shared', 'wifi', 'wired', 'other'];
const PLACES = ['office', 'home', 'outside', 'free-hotspot', 'hotel', 'train', 'airplane', 'other'];
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? v : null);

function readHistory() {
  try { return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch { return []; }
}
// Data files can hold IP addresses, Wi-Fi names and notes: owner-only permissions (dir 700, files 600).
function writeJsonPrivate(file, list) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DATA_DIR, 0o700); } catch { /* not supported on this platform */ }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function writeHistory(list) { writeJsonPrivate(HISTORY_FILE, list); }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanSamples = (v) => (Array.isArray(v) ? v.slice(-3600).map((x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null)) : []);
// keepMeta: used by import, keeps a valid id and savedAt from the file.
function cleanEntry(b, keepMeta = false) {
  if (!b || typeof b !== 'object') return null;
  if (!validHost(b.target)) return null;
  const w = b.wifi && typeof b.wifi === 'object' ? b.wifi : {};
  const savedOk = keepMeta && typeof b.savedAt === 'string' && !Number.isNaN(Date.parse(b.savedAt));
  const samples = cleanSamples(b.samples);
  const st = Stats.summary(samples);
  return {
    id: keepMeta && typeof b.id === 'string' && UUID_RE.test(b.id) ? b.id : crypto.randomUUID(),
    savedAt: savedOk ? new Date(b.savedAt).toISOString() : new Date().toISOString(),
    startedAt: str(b.startedAt, 40),
    durationSec: num(b.durationSec),
    target: b.target,
    sent: num(b.sent), lost: num(b.lost), lossPct: num(b.lossPct),
    minMs: num(b.minMs), avgMs: num(b.avgMs), maxMs: num(b.maxMs),
    medianMs: num(b.medianMs) ?? num(st.median), p95Ms: num(b.p95Ms) ?? num(st.p95), p99Ms: num(b.p99Ms) ?? num(st.p99), jitterMs: num(b.jitterMs) ?? num(st.jitter),
    intervalSec: num(b.intervalSec), samples,
    kind: b.kind === 'speed' ? 'speed' : 'ping',
    downloadMbps: num(b.downloadMbps), uploadMbps: num(b.uploadMbps), latencyMs: num(b.latencyMs), dnsMs: num(b.dnsMs),
    connectionType: TYPES.includes(b.connectionType) ? b.connectionType : 'other',
    location: PLACES.includes(b.location) ? b.location : 'other',
    notes: str(b.notes, 2000),
    network: {
      interface: str(b.network && b.network.interface, 40), port: str(b.network && b.network.port, 80),
      ip: str(b.network && b.network.ip, 64), gateway: str(b.network && b.network.gateway, 64),
    },
    wifi: {
      ssid: str(w.ssid, 64), channel: str(w.channel, 64), phyMode: str(w.phyMode, 40), security: str(w.security, 40),
      signal: str(w.signal, 20), noise: str(w.noise, 20), txRateMbps: num(w.txRateMbps),
    },
  };
}

function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    let over = false;
    req.on('data', (c) => { if (over) return; size += c.length; if (size > limit) { over = true; chunks.length = 0; const e = new Error('too large'); e.status = 413; reject(e); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- server
// Browser-origin guard: blocks DNS-rebinding (Host) and cross-site POST/DELETE (Origin).
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

// Static files are an exact allowlist: no path from the request is ever joined to the filesystem.
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/stats.js': ['stats.js', 'text/javascript; charset=utf-8'], '/share.js': ['share.js', 'text/javascript; charset=utf-8'],
  '/mode.js': ['mode.js', 'text/javascript; charset=utf-8'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

// Cap on concurrent API work (each ping / probe / speed request can spawn a process or a socket).
const MAX_INFLIGHT = 64; let inflight = 0;

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) {
    if (inflight >= MAX_INFLIGHT) return sendJson(res, 429, { error: 'too many requests in progress' });
    inflight++; let freed = false; const free = () => { if (!freed) { freed = true; inflight--; } };
    res.on('close', free); res.on('finish', free);
  }
  try {
    if (!ALLOWED_HOSTS.has(req.headers.host)) return sendJson(res, 403, { error: 'bad host' });
    // Browsers label every request. A page on another site must never drive this local app, even for GETs whose answer it cannot read.
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return sendJson(res, 403, { error: 'cross-site request blocked' });
    if (req.method !== 'GET' && req.headers.origin && !ALLOWED_ORIGINS.has(req.headers.origin)) {
      return sendJson(res, 403, { error: 'bad origin' });
    }
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    // static
    if (req.method === 'GET' && Object.hasOwn(STATIC, p)) return sendFile(res, path.join(__dirname, 'public', STATIC[p][0]), STATIC[p][1]);
    if (req.method === 'GET' && p === '/api/changelog') return sendFile(res, path.join(__dirname, 'CHANGELOG.md'), 'text/markdown; charset=utf-8');

    // ping
    if (req.method === 'POST' && (p === '/api/ping' || p === '/api/ping/once')) {
      const host = url.searchParams.get('host');
      if (!validHost(host)) return sendJson(res, 400, { error: 'invalid host (hostname or IPv4 only)' });
      if (p === '/api/ping/once') return sendJson(res, 200, await pingOnce(host));
      const [icmp, tcp] = await Promise.all([icmpPing(host), tcpCheck(host)]);
      return sendJson(res, 200, { host, time: new Date().toISOString(), icmp, tcp, reachable: icmp.ok || tcp.ok });
    }

    // HTTPS probe and DNS timing
    if (req.method === 'POST' && (p === '/api/https' || p === '/api/dns')) {
      const host = url.searchParams.get('host');
      if (!validHost(host)) return sendJson(res, 400, { error: 'invalid host (hostname or IPv4 only)' });
      return sendJson(res, 200, p === '/api/https' ? await httpsProbe(host) : await dnsTest(host));
    }

    // regions
    if (req.method === 'GET' && p === '/api/regions') return sendJson(res, 200, REGIONS);
    if (req.method === 'POST' && p === '/api/region/check') {
      const region = url.searchParams.get('region');
      if (!Object.hasOwn(REGIONS, region)) return sendJson(res, 400, { error: 'unknown region' });
      return sendJson(res, 200, await regionCheck(region));
    }

    // speed
    if (req.method === 'POST' && p.startsWith('/api/speed/')) {
      const kind = p.slice('/api/speed/'.length);
      try {
        if (kind === 'latency') return sendJson(res, 200, await latencyTest());
        const bytes = parseInt(url.searchParams.get('bytes'), 10);
        if (!SIZES.has(bytes)) return sendJson(res, 400, { error: 'invalid size' });
        if (kind === 'download') return sendJson(res, 200, await downloadTest(bytes));
        if (kind === 'upload') return sendJson(res, 200, await uploadTest(bytes));
        return sendJson(res, 404, { error: 'not found' });
      } catch (e) { return sendJson(res, 502, { error: `speed test failed: ${e.message}` }); }
    }

    // network details
    if (req.method === 'GET' && p === '/api/network') return sendJson(res, 200, await networkInfo());

    // history
    if (p === '/api/history' && req.method === 'GET') return sendJson(res, 200, readHistory());
    if (p === '/api/history/import' && req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req, 8e6)); } catch (e) { if (e.status === 413) throw e; return sendJson(res, 400, { error: 'invalid JSON' }); }
      if (!Array.isArray(body)) return sendJson(res, 400, { error: 'expected a JSON array of sessions' });
      const list = readHistory(), have = new Set(list.map((e) => e.id));
      let added = 0, skipped = 0;
      for (const raw of body.slice(0, 500)) {
        const e = cleanEntry(raw, true);
        if (!e || have.has(e.id)) { skipped++; continue; }
        have.add(e.id); list.push(e); added++;
      }
      list.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
      writeHistory(list.slice(0, 500));
      return sendJson(res, 200, { added, skipped });
    }
    if (p === '/api/history' && req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req, 300000)); } catch (e) { if (e.status === 413) throw e; return sendJson(res, 400, { error: 'invalid JSON' }); }
      const entry = cleanEntry(body);
      if (!entry) return sendJson(res, 400, { error: 'invalid entry' });
      const list = readHistory(); list.unshift(entry); writeHistory(list.slice(0, 500));
      return sendJson(res, 201, entry);
    }
    if (p.startsWith('/api/history/') && req.method === 'PATCH') {
      const id = p.slice('/api/history/'.length);
      let body; try { body = JSON.parse(await readBody(req)); } catch (e) { if (e.status === 413) throw e; return sendJson(res, 400, { error: 'invalid JSON' }); }
      if (!body || typeof body !== 'object') return sendJson(res, 400, { error: 'invalid body' });
      const list = readHistory(), e = list.find((x) => x.id === id);
      if (!e) return sendJson(res, 404, { error: 'not found' });
      if (TYPES.includes(body.connectionType)) e.connectionType = body.connectionType;
      if (PLACES.includes(body.location)) e.location = body.location;
      if (typeof body.notes === 'string') e.notes = str(body.notes, 2000);
      if (typeof body.ssid === 'string') e.wifi = { ...(e.wifi || {}), ssid: str(body.ssid, 64) };
      writeHistory(list); return sendJson(res, 200, e);
    }
    if (p.startsWith('/api/history/') && req.method === 'DELETE') {
      const id = p.slice('/api/history/'.length);
      const list = readHistory(); const next = list.filter((e) => e.id !== id);
      if (next.length === list.length) return sendJson(res, 404, { error: 'not found' });
      writeHistory(next); return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    if (e && e.status === 413) return sendJson(res, 413, { error: 'request body too large' });
    sendJson(res, 500, { error: 'internal error' });
  }
});

server.headersTimeout = 10000; server.requestTimeout = 30000;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
if (require.main === module) {
  if (!LOOPBACK.has(HOST)) console.warn(`WARNING: HOST=${HOST} is not loopback. The app has no login. Only do this inside a container whose port is published on 127.0.0.1.`);
  server.listen(PORT, HOST, () => console.log(`Connection Tester listening on http://${HOST}:${PORT}`));
}
module.exports = { validHost, cleanEntry, parsePingOutput, server };
