// Connection Tester - local web app to test the connection from this machine to Kiro / AWS / any host.
// Zero dependencies. Binds to loopback only. MIT licensed (see LICENSE).
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns');
const crypto = require('crypto');
const { execFile } = require('child_process');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const IS_MAC = process.platform === 'darwin';

// ---------------------------------------------------------------- helpers
const sendJson = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const sendFile = (res, file, type) => fs.readFile(file, (e, data) => {
  if (e) return sendJson(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
});
const run = (cmd, args, timeout = 15000) =>
  new Promise((resolve) => execFile(cmd, args, { timeout }, (e, so, se) => resolve(e && !so ? '' : (so || '') + (se || ''))));

// Hostname or IPv4 only. No leading '-' possible, so it can never be read as a ping option.
const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const validHost = (h) => typeof h === 'string' && h.length > 0 && h.length <= 253 && (net.isIPv4(h) || HOSTNAME_RE.test(h));

// ---------------------------------------------------------------- ping
const pingArgs = (count, host) => IS_MAC
  ? ['-c', String(count), '-t', '10', host]
  : ['-c', String(count), '-w', '10', host];

function icmpPing(host, count = 4) {
  return new Promise((resolve) => {
    execFile('ping', pingArgs(count, host), { timeout: 15000 }, (err, stdout, stderr) => {
      const out = (stdout || '') + (stderr || '');
      const loss = /(\d+(?:\.\d+)?)% packet loss/.exec(out);
      const rtt = /= ([\d.]+)\/([\d.]+)\/([\d.]+)/.exec(out);
      resolve({
        ok: !!rtt,
        packetLossPercent: loss ? parseFloat(loss[1]) : null,
        rttMs: rtt ? { min: +rtt[1], avg: +rtt[2], max: +rtt[3] } : null,
        raw: out.trim(),
      });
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

function pingOnce(host) {
  // Single echo. A timeout is the "ping out" signal.
  const args = IS_MAC ? ['-c', '1', '-W', '2000', host] : ['-c', '1', '-W', '2', host];
  return new Promise((resolve) => execFile('ping', args, { timeout: 5000 }, (err, stdout) => {
    const m = /time[=<]([\d.]+) ?ms/.exec(stdout || '');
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
function writeHistory(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = HISTORY_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, HISTORY_FILE);
}
function cleanEntry(b) {
  if (!b || typeof b !== 'object') return null;
  if (!validHost(b.target)) return null;
  const w = b.wifi && typeof b.wifi === 'object' ? b.wifi : {};
  return {
    id: crypto.randomUUID(),
    savedAt: new Date().toISOString(),
    startedAt: str(b.startedAt, 40),
    durationSec: num(b.durationSec),
    target: b.target,
    sent: num(b.sent), lost: num(b.lost), lossPct: num(b.lossPct),
    minMs: num(b.minMs), avgMs: num(b.avgMs), maxMs: num(b.maxMs),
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
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- server
// Browser-origin guard: blocks DNS-rebinding (Host) and cross-site POST/DELETE (Origin).
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(req.headers.host)) return sendJson(res, 403, { error: 'bad host' });
    if (req.method !== 'GET' && req.headers.origin && !ALLOWED_ORIGINS.has(req.headers.origin)) {
      return sendJson(res, 403, { error: 'bad origin' });
    }
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    // static
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return sendFile(res, path.join(__dirname, 'public', 'index.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && p === '/favicon.svg') return sendFile(res, path.join(__dirname, 'public', 'favicon.svg'), 'image/svg+xml');
    if (req.method === 'GET' && p === '/api/changelog') return sendFile(res, path.join(__dirname, 'CHANGELOG.md'), 'text/markdown; charset=utf-8');

    // ping
    if (req.method === 'POST' && (p === '/api/ping' || p === '/api/ping/once')) {
      const host = url.searchParams.get('host');
      if (!validHost(host)) return sendJson(res, 400, { error: 'invalid host (hostname or IPv4 only)' });
      if (p === '/api/ping/once') return sendJson(res, 200, await pingOnce(host));
      const [icmp, tcp] = await Promise.all([icmpPing(host), tcpCheck(host)]);
      return sendJson(res, 200, { host, time: new Date().toISOString(), icmp, tcp, reachable: icmp.ok || tcp.ok });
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
    if (p === '/api/history' && req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'invalid JSON' }); }
      const entry = cleanEntry(body);
      if (!entry) return sendJson(res, 400, { error: 'invalid entry' });
      const list = readHistory(); list.unshift(entry); writeHistory(list.slice(0, 500));
      return sendJson(res, 201, entry);
    }
    if (p.startsWith('/api/history/') && req.method === 'DELETE') {
      const id = p.slice('/api/history/'.length);
      const list = readHistory(); const next = list.filter((e) => e.id !== id);
      if (next.length === list.length) return sendJson(res, 404, { error: 'not found' });
      writeHistory(next); return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    sendJson(res, 500, { error: 'internal error' });
  }
});

server.listen(PORT, HOST, () => console.log(`Connection Tester listening on http://${HOST}:${PORT}`));
