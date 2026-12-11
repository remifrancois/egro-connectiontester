'use strict';
const VERSION = '2.1.0';
const REPO_URL = 'https://github.com/remifrancois/egro-connectiontester';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const setVal = (id, v, unit) => { $(id).innerHTML = unit ? `${v}<span class="unit"> ${unit}</span>` : v; };
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'request failed');
  return d;
};
const band = (ms) => ms < 100 ? 'g' : ms <= 250 ? 'o' : 'r';
const pill = (ms) => `<span class="pill ${band(ms)}">${Math.round(ms)} ms</span>`;
const pill1 = (ms) => `<span class="pill ${band(ms)}">${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms</span>`;
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const fmt = (v, d = 0) => v == null ? '–' : v.toFixed(d);
// Closes a dialog when the click lands on the backdrop (outside the dialog box), not on its padding.
const closeOnBackdrop = (dlg) => dlg.addEventListener('click', (e) => {
  const r = dlg.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
});

$('ver').textContent = VERSION;
$('repo').innerHTML = REPO_URL ? `<a href="${esc(REPO_URL)}" target="_blank" rel="noopener noreferrer">GitHub</a>` : '';

/* ---------- state ---------- */
const MAX_KEEP = 3600;    // samples kept in memory per series (1 hour at 1 ping per second)
const MAX_VALS = 20000;   // reply values kept for percentiles
const MAX_LOG = 300;      // rolling log backlog
const mon = { running:false, timer:null, seq:0, sent:0, lost:0, sum:0, min:Infinity, max:0, vals:[], points:[], times:[],
              consecLost:0, outageStart:null, alerted:false, host:'', startedAt:null, net:null, extras:{} };
let logLines = [];
const pingPts = [];

/* ---------- chart ---------- */
const PALETTE = ['#22d3ee', '#f472b6', '#a3e635', '#fb923c', '#a78bfa', '#facc15'];
const CH = { L: 42, R: 8, T: 8, B: 8 };
// o: { series:[{label, pts, times?}], windowN, trend, K }. One series = latency-banded dots. Several = one colour per series.
function drawChart(c, o) {
  if (!c.offsetParent) return;
  c._opts = o;
  const { L, R, T, B } = CH, dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight, N = Math.max(2, o.windowN);
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const series = o.series.map((s) => ({ ...s, pts: s.pts.slice(-N), times: (s.times || []).slice(-N) }));
  const multi = series.length > 1, maxLen = Math.max(0, ...series.map((s) => s.pts.length));
  const top = Math.max(300, ...series.flatMap((s) => s.pts.filter((v) => v !== null))) * 1.05;
  const y = (v) => T + (H - T - B) * (1 - Math.min(v, top) / top);
  const x = (i) => L + (W - L - R) * (i / (N - 1));
  for (const [a, b, col] of [[0, 100, '--g'], [100, 250, '--o'], [250, top, '--r']]) { ctx.globalAlpha = .09; ctx.fillStyle = css(col); ctx.fillRect(L, y(b), W - L - R, y(a) - y(b)); }
  ctx.globalAlpha = 1; ctx.font = '11px sans-serif'; ctx.fillStyle = css('--muted'); ctx.strokeStyle = css('--line'); ctx.lineWidth = 1;
  for (const g of [0, 100, 250, Math.round(top)]) { ctx.beginPath(); ctx.moveTo(L, y(g)); ctx.lineTo(W - R, y(g)); ctx.stroke(); ctx.fillText(g + '', 4, y(g) + (g === 0 ? -2 : 4)); }
  if (!maxLen) return;

  series.forEach((s, k) => {
    const col = multi ? PALETTE[k % PALETTE.length] : css('--accent2');
    ctx.strokeStyle = col; ctx.lineWidth = multi ? 1.6 : 2; ctx.beginPath(); let pen = false;
    s.pts.forEach((v, i) => { if (v === null) { pen = false; return; } pen ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v)); pen = true; });
    ctx.stroke();
    if (o.trend) {
      ctx.strokeStyle = multi ? col : css('--med'); ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]); ctx.beginPath(); pen = false;
      Stats.rollingMedian(s.pts, o.K || 15).forEach((m, i) => { if (m === null) { pen = false; return; } pen ? ctx.lineTo(x(i), y(m)) : ctx.moveTo(x(i), y(m)); pen = true; });
      ctx.stroke(); ctx.setLineDash([]);
    }
    s.pts.forEach((v, i) => {
      if (v === null) {
        ctx.fillStyle = multi ? col : css('--r'); ctx.globalAlpha = multi ? .9 : .55;
        multi ? ctx.fillRect(x(i) - 1.5, T + k * 7, 3, 6) : ctx.fillRect(x(i) - 2, T, 4, H - T - B);
        ctx.globalAlpha = 1; return;
      }
      if (multi && s.pts.length > 120) return;
      ctx.fillStyle = multi ? col : css('--' + band(v)); ctx.beginPath(); ctx.arc(x(i), y(v), s.pts.length > 120 ? 1.6 : 3, 0, 7); ctx.fill();
    });
  });

  const h = c._hover;
  if (h != null && h < maxLen) {
    ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x(h), T); ctx.lineTo(x(h), H - B); ctx.stroke();
    const t0 = series.find((s) => s.times[h])?.times[h];
    const lines = [t0 ? new Date(t0).toLocaleTimeString() : 'sample #' + (h + 1)];
    series.forEach((s) => { const v = s.pts[h]; lines.push((multi ? s.label + ': ' : '') + (h >= s.pts.length ? '–' : v === null ? 'timeout' : v.toFixed(1) + ' ms')); });
    ctx.font = '12px sans-serif';
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 14, bh = lines.length * 16 + 8;
    let bx = x(h) + 10; if (bx + w > W - R) bx = x(h) - 10 - w;
    ctx.globalAlpha = .95; ctx.fillStyle = css('--bg2'); ctx.strokeStyle = css('--line'); ctx.fillRect(bx, T + 4, w, bh); ctx.strokeRect(bx, T + 4, w, bh);
    ctx.globalAlpha = 1; ctx.fillStyle = css('--text'); lines.forEach((l, i) => ctx.fillText(l, bx + 7, T + 4 + 16 * (i + 1)));
    series.forEach((s, k) => { const v = s.pts[h]; if (v == null) return; ctx.fillStyle = multi ? PALETTE[k % PALETTE.length] : css('--text'); ctx.beginPath(); ctx.arc(x(h), y(v), 4, 0, 7); ctx.fill(); });
  }
}
function attachHover(c) {
  c.addEventListener('mousemove', (e) => {
    const o = c._opts; if (!o) return;
    const r = c.getBoundingClientRect(), N = Math.max(2, o.windowN), f = (e.clientX - r.left - CH.L) / (r.width - CH.L - CH.R);
    const i = Math.round(f * (N - 1)), len = Math.max(0, ...o.series.map((s) => Math.min(s.pts.length, N)));
    c._hover = f < 0 || f > 1.02 || i >= len ? null : Math.max(0, i); drawChart(c, o);
  });
  c.addEventListener('mouseleave', () => { c._hover = null; if (c._opts) drawChart(c, c._opts); });
}
['chart', 'pingChart', 'hCmp'].forEach((id) => { $(id).classList.add('hov'); attachHover($(id)); });

const monSeries = () => [{ label: mon.host || currentHost(), pts: mon.points, times: mon.times },
  ...Object.entries(mon.extras).map(([h, e]) => ({ label: h, pts: e.pts, times: e.times }))];
function chartSummary() {
  const win = +$('cWin').value, pts = mon.points.slice(-win), v = pts.filter((q) => q !== null), lost = pts.length - v.length;
  const s = Stats.summary(v);
  const txt = !pts.length ? 'No data yet.'
    : `Last ${pts.length} samples for ${mon.host}: ${v.length ? `median ${fmt(s.median)} ms, P95 ${fmt(s.p95)} ms, max ${fmt(s.max)} ms` : 'no reply'}, ${lost} timeout${lost === 1 ? '' : 's'}.` +
      (pts[pts.length - 1] === null ? ' Latest: timeout.' : ` Latest: ${fmt(pts[pts.length - 1], 1)} ms.`);
  $('chartSum').textContent = txt; $('chart').setAttribute('aria-label', 'Live latency chart. ' + txt);
}
function redraw() {
  const win = +$('cWin').value, K = +$('cK').value, trend = $('medTrend').checked;
  drawChart($('chart'), { series: monSeries(), windowN: win, trend, K });
  drawChart($('pingChart'), { series: [{ label: 'ping', pts: pingPts }], windowN: 60 });
  const extras = Object.keys(mon.extras);
  $('chartLegend').hidden = !extras.length;
  $('chartLegend').innerHTML = extras.length ? monSeries().map((s, k) => `<span><i class="sw" style="background:${PALETTE[k % PALETTE.length]}"></i>${esc(s.label)}</span>`).join('') : '';
  if ($('monitor').classList.contains('active')) chartSummary();
  if ($('history').classList.contains('active')) drawCompare();
}
$('cWin').value = lsGet('cWin', '300'); $('cK').value = lsGet('cK', '15');
$('medTrend').checked = lsGet('medTrend', '') === '1';
$('cWin').onchange = () => { lsSet('cWin', $('cWin').value); redraw(); };
$('cK').onchange = () => { lsSet('cK', $('cK').value); redraw(); };
$('medTrend').onchange = () => { lsSet('medTrend', $('medTrend').checked ? '1' : ''); redraw(); };

/* ---------- theme ---------- */
function applyTheme(t) { document.documentElement.dataset.theme = t; $('theme').textContent = t === 'dark' ? '☾' : '☀'; lsSet('theme', t); redraw(); }
$('theme').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
addEventListener('resize', redraw);

/* ---------- mode: Simple / Enhanced ---------- */
const SIMPLE_ROUTES = ['ping', 'features', 'changelog'];
const ALL_ROUTES = ['ping', 'monitor', 'regions', 'speed', 'history', 'features', 'changelog'];
const mode = () => document.documentElement.dataset.mode === 'simple' ? 'simple' : 'enhanced';
function setMode(m) {
  document.documentElement.dataset.mode = m; lsSet('mode', m);
  $('modeSimple').setAttribute('aria-pressed', String(m === 'simple')); $('modeEnh').setAttribute('aria-pressed', String(m === 'enhanced'));
  if (m === 'simple' && mon.running) stopMon('Stopped (switched to Simple mode)', true);
  route();
}
$('modeSimple').onclick = () => setMode('simple');
$('modeEnh').onclick = () => setMode('enhanced');

/* ---------- navigation ---------- */
function route() {
  const allowed = mode() === 'simple' ? SIMPLE_ROUTES : ALL_ROUTES;
  const r = location.hash.replace('#/', ''); const cur = allowed.includes(r) ? r : 'ping';
  if (r !== cur && ALL_ROUTES.includes(r)) history.replaceState(null, '', '#/ping');
  ALL_ROUTES.forEach((x) => $(x).classList.toggle('active', x === cur));
  document.querySelectorAll('nav a').forEach((a) => a.dataset.route === cur ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (cur === 'history') loadHistory(); if (cur === 'changelog') loadChangelog(); if (cur === 'speed') loadSpeedHist();
  if (cur === 'regions') drawRegions();
  redraw();
}
addEventListener('hashchange', route);

/* ---------- endpoint selector ---------- */
const PRESETS = {
  Kiro: ['kiro.dev', 'q.us-east-1.amazonaws.com'],
  AWS: ['aws.amazon.com', 'ec2.us-east-1.amazonaws.com', 'ec2.eu-west-1.amazonaws.com', 'ec2.eu-west-3.amazonaws.com', 'ec2.eu-central-1.amazonaws.com'],
  OpenAI: ['api.openai.com', 'openai.com'],
  Anthropic: ['api.anthropic.com', 'anthropic.com'],
  Cloudflare: ['1.1.1.1', 'cloudflare.com'],
  Google: ['8.8.8.8', 'google.com', 'dns.google'],
  Custom: [],
};
$('prov').innerHTML = Object.keys(PRESETS).map((p) => `<option>${p}</option>`).join('');
$('prov').value = PRESETS[lsGet('prov', 'Kiro')] ? lsGet('prov', 'Kiro') : 'Kiro';
$('custom').value = lsGet('custom', '');
function fillHosts() {
  const p = $('prov').value, custom = p === 'Custom';
  $('hostSel').hidden = custom; $('custom').hidden = !custom;
  $('hostSel').innerHTML = PRESETS[p].map((h) => `<option>${h}</option>`).join('');
  const saved = lsGet('host', ''); if (PRESETS[p].includes(saved)) $('hostSel').value = saved;
  showEp();
}
const currentHost = () => $('prov').value === 'Custom' ? $('custom').value.trim() : $('hostSel').value;
const showEp = () => { $('epNow').textContent = '→ ' + (currentHost() || '(enter a host)'); };
$('prov').onchange = () => { lsSet('prov', $('prov').value); fillHosts(); };
$('hostSel').onchange = () => { lsSet('host', $('hostSel').value); showEp(); };
$('custom').oninput = () => { lsSet('custom', $('custom').value); showEp(); };
const lockEp = (b) => ['prov', 'hostSel', 'custom'].forEach((i) => { $(i).disabled = b; });
fillHosts();

/* ---------- ping ---------- */
const pingState = (cls, text) => { $('pingStatus').className = 'status ' + cls; $('pingText').textContent = text; };
$('pingGo').onclick = async () => {
  const host = currentHost(); $('pingGo').disabled = true; pingState('', 'Pinging ' + host + '…');
  try {
    const d = await api('POST', '/api/ping?host=' + encodeURIComponent(host));
    setVal('icmpAvg', d.icmp.ok ? pill(d.icmp.rttMs.avg) : '–');
    setVal('icmpLoss', d.icmp.packetLossPercent ?? '–', '%');
    setVal('tcpMs', d.tcp.ok ? pill(d.tcp.ms) : `<span class="fail">${esc(d.tcp.error)}</span>`);
    $('raw').hidden = false; $('raw').textContent = d.icmp.raw;
    pingPts.push(d.icmp.ok ? d.icmp.rttMs.avg : d.tcp.ok ? d.tcp.ms : null); if (pingPts.length > 60) pingPts.shift(); redraw();
    pingState(d.reachable ? 'ok' : 'bad', `${d.reachable ? 'Reachable' : 'Unreachable'}: ${d.host}`);
  } catch (e) { pingState('bad', 'Error: ' + e.message); }
  finally { $('pingGo').disabled = false; }
};

/* HTTPS check (enhanced) */
$('httpsGo').onclick = async () => {
  const host = currentHost(); $('httpsGo').disabled = true; $('httpsBox').hidden = false;
  const tb = $('httpsTable').tBodies[0]; tb.innerHTML = '<tr><td class="muted">Checking ' + esc(host) + '…</td></tr>';
  try {
    const d = await api('POST', '/api/https?host=' + encodeURIComponent(host));
    if (!d.ok) { tb.innerHTML = `<tr><td class="fail">HTTPS failed: ${esc(d.error || 'unknown error')}</td></tr>`; return; }
    const row = (k, v) => `<tr><td>${k}</td><td>${v == null ? '–' : pill1(v)}</td></tr>`;
    tb.innerHTML = row('DNS lookup', d.dnsMs) + row('TCP connect', d.tcpMs) + row(`TLS handshake ${d.tls ? '(' + esc(d.tls) + ')' : ''}`, d.tlsMs) +
      row('Server wait', d.serverMs) + row('<strong>Time to first byte</strong>', d.ttfbMs) + `<tr><td>HTTP status</td><td class="mono">${esc(d.status)}</td></tr>`;
  } catch (e) { tb.innerHTML = `<tr><td class="fail">Error: ${esc(e.message)}</td></tr>`; }
  finally { $('httpsGo').disabled = false; }
};

/* ---------- monitor (ping -t) ---------- */
const COMPARE = { Kiro: 'kiro.dev', Anthropic: 'api.anthropic.com', OpenAI: 'api.openai.com', Cloudflare: '1.1.1.1', Google: '8.8.8.8', 'AWS us-east-1': 'ec2.us-east-1.amazonaws.com' };
let cmpSaved = []; try { cmpSaved = JSON.parse(lsGet('cmp', '[]')); } catch { cmpSaved = []; }
$('cmpBox').insertAdjacentHTML('beforeend', Object.entries(COMPARE).map(([n, h]) =>
  `<label><input type="checkbox" data-h="${esc(h)}" ${cmpSaved.includes(h) ? 'checked' : ''}> ${esc(n)}</label>`).join(''));
$('cmpBox').onchange = () => lsSet('cmp', JSON.stringify([...$('cmpBox').querySelectorAll('input:checked')].map((i) => i.dataset.h)));
const lockCmp = (b) => $('cmpBox').querySelectorAll('input').forEach((i) => { i.disabled = b; });

function monStats() {
  const ok = mon.sent - mon.lost, s = Stats.summary(mon.vals);
  setVal('sSent', mon.sent); setVal('sLost', mon.lost);
  setVal('sLoss', mon.sent ? (mon.lost / mon.sent * 100).toFixed(1) : 0, '%');
  setVal('sMin', ok ? pill(mon.min) : '–'); setVal('sAvg', ok ? pill(mon.sum / ok) : '–'); setVal('sMax', ok ? pill(mon.max) : '–');
  setVal('sMed', ok ? pill(s.median) : '–'); setVal('sP95', ok ? pill(s.p95) : '–'); setVal('sP99', ok ? pill(s.p99) : '–');
  setVal('sJit', ok > 1 ? fmt(s.jitter, 1) : '–', ok > 1 ? 'ms' : '');
  const ex = Object.entries(mon.extras); $('cmpWrap').hidden = !ex.length;
  if (ex.length) {
    const row = (h, e) => { const st = Stats.summary(e.vals), last = e.pts[e.pts.length - 1];
      return `<tr><td class="mono">${esc(h)}</td><td>${e.sent}</td><td>${e.sent ? (e.lost / e.sent * 100).toFixed(1) : 0} %</td><td>${st.n ? pill(st.median) : '–'}</td><td>${st.n ? pill(st.p95) : '–'}</td><td>${last == null ? (e.pts.length ? '<span class="fail">timeout</span>' : '–') : pill(last)}</td></tr>`; };
    $('cmpTable').tBodies[0].innerHTML = row(mon.host, mon) + ex.map(([h, e]) => row(h, e)).join('');
  }
}
function logLine(html) {
  logLines.push(html); if (logLines.length > MAX_LOG) logLines.shift();
  const el = $('mLog'); el.innerHTML = logLines.join('\n'); el.scrollTop = el.scrollHeight;
}
const setMon = (cls, text) => { $('mStatus').className = 'status ' + cls; $('mText').textContent = text; };
$('mLogOn').checked = lsGet('logOn', '1') === '1'; $('mLog').hidden = !$('mLogOn').checked;
$('mLogOn').onchange = () => { $('mLog').hidden = !$('mLogOn').checked; lsSet('logOn', $('mLogOn').checked ? '1' : '0'); };
$('mT').onchange = () => { $('mN').disabled = $('mT').checked; };

/* outage alerts */
let audio = null;
function beep(freq, ms) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = freq; g.gain.value = .08;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + ms / 1000);
  } catch { /* audio not available */ }
}
function notify(title, body) {
  if ($('mAlertOn').checked) { try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body }); } catch { /* ignore */ } }
}
$('mAlertOn').checked = lsGet('alertOn', '') === '1';
$('mAlertOn').onchange = () => {
  lsSet('alertOn', $('mAlertOn').checked ? '1' : '');
  if ($('mAlertOn').checked) { beep(660, 120); if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }
};

const trim = (a, n) => { while (a.length > n) a.shift(); };
async function tick() {
  if (!mon.running) return;
  const t0 = Date.now(), hosts = [mon.host, ...Object.keys(mon.extras)];
  const res = await Promise.all(hosts.map((h) => api('POST', '/api/ping/once?host=' + encodeURIComponent(h)).catch(() => ({ ok: false, host: h, time: new Date().toISOString() }))));
  if (!mon.running) return;
  const d = res[0], stamp = new Date(d.time).toLocaleTimeString(); mon.sent++; mon.seq++;
  if (d.ok) {
    if (mon.consecLost > 0) {
      logLine(`<span class="t">[${stamp}] connection restored after ${mon.consecLost} timeout(s), ~${Math.round((Date.now() - mon.outageStart) / 1000)}s</span>`);
      $('mAlert').className = 'alert';
      if (mon.alerted) { mon.alerted = false; if ($('mAlertOn').checked) beep(880, 200); notify('Connection restored', mon.host); }
    }
    mon.consecLost = 0; mon.outageStart = null;
    mon.sum += d.ms; mon.min = Math.min(mon.min, d.ms); mon.max = Math.max(mon.max, d.ms); mon.points.push(d.ms); mon.vals.push(d.ms);
    logLine(`[${stamp}] reply from ${esc(d.host)}: seq=${mon.seq} time=${d.ms} ms`);
    setMon('ok', `Connected, ${d.ms} ms (${band(d.ms) === 'g' ? 'good' : band(d.ms) === 'o' ? 'fair' : 'poor'})`);
    document.title = 'Connection Tester';
  } else {
    mon.lost++; mon.consecLost++; if (!mon.outageStart) mon.outageStart = Date.now(); mon.points.push(null);
    logLine(`<span class="t">[${stamp}] PING OUT: request timed out (seq=${mon.seq})</span>`);
    setMon('bad', `Ping out: ${mon.consecLost} consecutive timeout(s)`);
    $('mAlert').textContent = `Connection lost: ${mon.consecLost} consecutive timeout(s) since ${new Date(mon.outageStart).toLocaleTimeString()}`;
    $('mAlert').className = 'alert on'; document.title = '⚠ PING OUT, Connection Tester';
    if (mon.consecLost === 2 && !mon.alerted) { mon.alerted = true; if ($('mAlertOn').checked) beep(440, 450); notify('Connection lost', `${mon.host}: 2 consecutive timeouts`); }
  }
  mon.times.push(Date.now());
  Object.keys(mon.extras).forEach((h, i) => {
    const e = mon.extras[h], r = res[i + 1]; e.sent++;
    if (r.ok) { e.pts.push(r.ms); e.vals.push(r.ms); } else { e.lost++; e.pts.push(null); }
    e.times.push(Date.now()); trim(e.pts, MAX_KEEP); trim(e.times, MAX_KEEP); trim(e.vals, MAX_VALS);
  });
  trim(mon.points, MAX_KEEP); trim(mon.times, MAX_KEEP); trim(mon.vals, MAX_VALS);
  monStats(); redraw();
  if (!$('mT').checked && mon.sent >= (+$('mN').value || 1)) { stopMon('Completed'); return; }
  mon.timer = setTimeout(tick, Math.max(0, Math.max(1, +$('mInt').value || 1) * 1000 - (Date.now() - t0)));
}
function resetMon() {
  Object.assign(mon, { seq:0, sent:0, lost:0, sum:0, min:Infinity, max:0, vals:[], points:[], times:[], consecLost:0, outageStart:null, alerted:false });
  Object.values(mon.extras).forEach((e) => Object.assign(e, { pts:[], times:[], vals:[], sent:0, lost:0 }));
  logLines = []; $('mLog').textContent = 'Press Start.'; $('mAlert').className = 'alert'; $('saveBox').close();
  document.title = 'Connection Tester'; monStats(); redraw();
}
function stopMon(label, silent) {
  mon.running = false; clearTimeout(mon.timer);
  const ok = mon.sent - mon.lost;
  if (mon.sent) logLine(`\nPing statistics for ${esc(mon.host)}:\n    Packets: Sent = ${mon.sent}, Received = ${ok}, Lost = ${mon.lost} (${(mon.lost / mon.sent * 100).toFixed(0)}% loss)` +
    (ok ? `\n    Round trip: Minimum = ${mon.min.toFixed(1)}ms, Maximum = ${mon.max.toFixed(1)}ms, Average = ${(mon.sum / ok).toFixed(1)}ms` : ''));
  $('mGo').textContent = 'Start'; $('mGo').classList.remove('stop');
  $('mT').disabled = false; $('mN').disabled = $('mT').checked; lockEp(false); lockCmp(false);
  $('live').classList.remove('on'); setMon('', label);
  if (mon.sent && !silent) openSave();
}
$('mGo').onclick = () => {
  if (mon.running) return stopMon('Stopped');
  const host = currentHost(); if (!host) { setMon('bad', 'Enter a host first'); return; }
  if (mon.sent) resetMon();
  mon.extras = {};
  $('cmpBox').querySelectorAll('input:checked').forEach((i) => { if (i.dataset.h !== host && Object.keys(mon.extras).length < 5) mon.extras[i.dataset.h] = { pts:[], times:[], vals:[], sent:0, lost:0 }; });
  mon.host = host; mon.startedAt = new Date().toISOString(); mon.running = true; mon.net = null;
  $('mGo').textContent = 'Stop'; $('mGo').classList.add('stop'); $('mT').disabled = true; $('mN').disabled = true; lockEp(true); lockCmp(true);
  $('live').classList.add('on'); setMon('', 'Starting…'); $('saveBox').close();
  detectNet(); tick();
};
$('mClear').onclick = () => { const h = mon.host, s = mon.startedAt; resetMon(); if (mon.running) { mon.host = h; mon.startedAt = s; } };

/* ---------- save to history ---------- */
async function detectNet() {
  $('netInfo').textContent = 'Detecting network details…';
  try { mon.net = await api('GET', '/api/network'); fillNet(); }
  catch (e) { $('netInfo').textContent = 'Network details unavailable: ' + e.message; }
}
function fillNet() {
  const n = mon.net; if (!n) return;
  if (n.suggestedType) $('fType').value = n.suggestedType;
  const w = n.wifi;
  if (w && w.ssid && !$('fSsid').value) $('fSsid').value = w.ssid;
  const parts = [];
  if (n.port) parts.push(`${n.port} (${n.interface})`); if (n.ip) parts.push('IP ' + n.ip); if (n.gateway) parts.push('gateway ' + n.gateway);
  if (w) { if (w.channel) parts.push('channel ' + w.channel); if (w.phyMode) parts.push(w.phyMode); if (w.signal) parts.push('signal ' + w.signal);
           if (w.txRateMbps != null) parts.push(w.txRateMbps + ' Mbps link'); if (w.security) parts.push('security ' + w.security); }
  $('netInfo').textContent = 'Network details: ' + (parts.join(' · ') || n.note || 'none detected');
}
// The same pop-up saves a monitor session (kind 'ping') or a finished speed test (kind 'speed').
let saveCtx = { kind: 'ping' };
function openSave(kind = 'ping', summary = '', data = null) {
  saveCtx = { kind, data };
  $('saveSummary').textContent = summary || (kind === 'ping' && mon.sent ? `Monitor session: ${mon.host}, ${mon.sent} sent, ${mon.lost} timeout(s).` : '');
  if (!$('saveBox').open) $('saveBox').showModal(); $('fMsg').textContent = ''; fillNet(); if (!mon.net) detectNet();
}
$('fDetect').onclick = () => { mon.net = null; detectNet(); };
$('fDiscard').onclick = () => { $('saveBox').close(); };
closeOnBackdrop($('saveBox'));
$('saveForm').onsubmit = async (ev) => {
  ev.preventDefault(); const ok = mon.sent - mon.lost, n = mon.net || {}, w = n.wifi || {}, st = Stats.summary(mon.vals);
  const common = {
    connectionType: $('fType').value, location: $('fPlace').value, notes: $('fNotes').value,
    network: { interface: n.interface, port: n.port, ip: n.ip, gateway: n.gateway },
    wifi: { ssid: $('fSsid').value.trim(), channel: w.channel, phyMode: w.phyMode, security: w.security, signal: w.signal, noise: w.noise, txRateMbps: w.txRateMbps },
  };
  try {
    if (saveCtx.kind === 'speed') {
      const d = saveCtx.data;
      await api('POST', '/api/history', { ...common, kind: 'speed', target: 'speed.cloudflare.com', startedAt: d.startedAt,
        durationSec: Math.round((Date.now() - new Date(d.startedAt)) / 1000), downloadMbps: d.downloadMbps, uploadMbps: d.uploadMbps,
        latencyMs: d.latencyMs, jitterMs: d.jitterMs, dnsMs: d.dnsMs });
      $('fMsg').textContent = 'Saved to History.'; $('fNotes').value = ''; setTimeout(() => { $('saveBox').close(); }, 1200);
      if ($('speed').classList.contains('active')) loadSpeedHist();
      return;
    }
    await api('POST', '/api/history', {
      kind: 'ping', target: mon.host, startedAt: mon.startedAt, durationSec: Math.round((Date.now() - new Date(mon.startedAt)) / 1000),
      sent: mon.sent, lost: mon.lost, lossPct: mon.sent ? +(mon.lost / mon.sent * 100).toFixed(1) : 0,
      minMs: ok ? +mon.min.toFixed(1) : null, avgMs: ok ? +(mon.sum / ok).toFixed(1) : null, maxMs: ok ? +mon.max.toFixed(1) : null,
      medianMs: st.median, p95Ms: st.p95, p99Ms: st.p99, jitterMs: st.jitter, intervalSec: Math.max(1, +$('mInt').value || 1), samples: mon.points,
      ...common,
    });
    $('fMsg').textContent = 'Saved to History.'; $('fNotes').value = ''; setTimeout(() => { $('saveBox').close(); }, 1200);
  } catch (e) { $('fMsg').textContent = 'Could not save: ' + e.message; }
};

/* ---------- history ---------- */
let histCache = []; const cmpSel = new Set();
const LABEL = { wifi:'Wi-Fi', wired:'Wired', mobile:'Mobile', shared:'Shared', other:'Other', office:'Office', home:'Home', outside:'Outside',
                'free-hotspot':'Free hotspot', hotel:'Hotel', train:'Train', airplane:'Airplane' };
const lab = (k) => LABEL[k] || k;
const repMs = (e) => e.kind === 'speed' ? null : (e.medianMs ?? e.avgMs);
const isSpeed = (e) => e.kind === 'speed';
const kindBadge = (e) => isSpeed(e) ? '<span class="badge speed">Speed test</span>' : '<span class="badge ping">Ping</span>';
function histFiltered() {
  const q = $('hQ').value.trim().toLowerCase(), t = $('hType').value, p = $('hPlace').value, k = $('hKind').value;
  return histCache.filter((e) => (!k || (isSpeed(e) ? 'speed' : 'ping') === k) && (!t || e.connectionType === t) && (!p || e.location === p) &&
    (!q || [isSpeed(e) ? 'speed test' : 'ping', e.target, e.notes, e.wifi && e.wifi.ssid, lab(e.connectionType), lab(e.location), e.network && e.network.ip].join(' ').toLowerCase().includes(q)));
}
function aggBars(el, key) {
  const g = {}; for (const e of histCache.filter((x) => !isSpeed(x))) { const v = repMs(e); if (v != null) (g[e[key]] = g[e[key]] || []).push(v); }
  const rows = Object.entries(g).map(([k, a]) => [k, a.reduce((x, y) => x + y, 0) / a.length, a.length]).sort((a, b) => a[1] - b[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  el.innerHTML = rows.map(([k, v, n]) => `<div class="brow"><span class="lbl">${esc(lab(k))} (${n})</span><div class="t"><div class="${band(v)}" style="width:${Math.max(2, v / max * 100)}%"></div></div><span class="v">${pill(v)}</span></div>`).join('') || '<span class="muted">No data.</span>';
}
function drawCompare() {
  const sel = histCache.filter((e) => cmpSel.has(e.id) && !isSpeed(e)).slice(0, 4), withS = sel.filter((e) => e.samples && e.samples.length);
  $('hCmpLegend').innerHTML = sel.map((e, k) => `<span><i class="sw" style="background:${PALETTE[k]}"></i>${esc(new Date(e.savedAt).toLocaleDateString() + ' ' + lab(e.location) + '/' + lab(e.connectionType))}${e.samples && e.samples.length ? '' : ' (no samples)'}</span>`).join('') || '<span class="muted">Nothing selected.</span>';
  drawChart($('hCmp'), { series: withS.map((e) => ({ label: new Date(e.savedAt).toLocaleDateString() + ' ' + lab(e.location), pts: e.samples })), windowN: Math.max(2, ...withS.map((e) => e.samples.length)) });
}
async function loadHistory() {
  try { histCache = await api('GET', '/api/history'); } catch (e) { $('hList').textContent = 'Error: ' + e.message; return; }
  renderHistory();
}
function renderHistory() {
  const list = histFiltered();
  $('hCount').textContent = list.length === histCache.length ? histCache.length + ' session(s)' : `${list.length} of ${histCache.length} session(s)`;
  $('hList').innerHTML = histCache.length ? (list.length ? '' : '<p class="muted">No session matches the filters.</p>') : '<p class="muted">No saved sessions yet. Run the monitor or a speed test, then save it.</p>';
  for (const e of list) {
    const d = document.createElement('details'); d.className = 'h'; d.dataset.id = e.id;
    const w = e.wifi || {}, n = e.network || {}, hasS = e.samples && e.samples.length;
    const sp = isSpeed(e), when = `<strong>${esc(new Date(e.savedAt).toLocaleString())}</strong>`;
    const chips = `<span class="chip">${esc(lab(e.connectionType))}</span><span class="chip">${esc(lab(e.location))}</span>`;
    const summary = sp
      ? `<summary>${kindBadge(e)}${when}${chips}<span class="pill g">↓ ${fmt(e.downloadMbps, 1)} Mbps</span><span class="pill g">↑ ${fmt(e.uploadMbps, 1)} Mbps</span></summary>`
      : `<summary>${kindBadge(e)}${when}<span class="mono">${esc(e.target)}</span>${chips}${repMs(e) != null ? pill(repMs(e)) : '<span class="pill r">no reply</span>'}<span class="muted">${e.lossPct ?? 0}% loss</span></summary>`;
    const rows = sp
      ? `<dt>Test</dt><dd>${e.durationSec ?? '–'} s against ${esc(e.target)}</dd>
      <dt>Download / Upload</dt><dd>${fmt(e.downloadMbps, 1)} / ${fmt(e.uploadMbps, 1)} Mbps</dd>
      <dt>Latency / Jitter</dt><dd>${fmt(e.latencyMs)} ms / ${fmt(e.jitterMs, 1)} ms</dd>
      <dt>DNS lookup</dt><dd>${fmt(e.dnsMs, 1)} ms</dd>`
      : `<dt>Duration</dt><dd>${e.durationSec ?? '–'} s, ${e.sent ?? 0} sent, ${e.lost ?? 0} timeouts</dd>
      <dt>Min / Avg / Max</dt><dd>${e.minMs ?? '–'} / ${e.avgMs ?? '–'} / ${e.maxMs ?? '–'} ms</dd>
      <dt>Median / P95 / P99</dt><dd>${fmt(e.medianMs, 1)} / ${fmt(e.p95Ms, 1)} / ${fmt(e.p99Ms, 1)} ms${e.jitterMs != null ? ` · jitter ${e.jitterMs.toFixed(1)} ms` : ''}</dd>`;
    const chart = sp ? '' : hasS ? `<canvas class="sess hov" data-sid="${esc(e.id)}" aria-label="Latency of this session over time" role="img"></canvas>` : '<p class="hint">No samples were stored for this older session.</p>';
    const cmp = sp ? '' : `<label><input type="checkbox" data-cmp="${esc(e.id)}" ${cmpSel.has(e.id) ? 'checked' : ''} ${hasS ? '' : 'disabled'}> Compare</label>`;
    d.innerHTML = `${summary}<dl>${rows}
      <dt>Interface</dt><dd>${esc([n.port, n.interface, n.ip, n.gateway && 'gw ' + n.gateway].filter(Boolean).join(' · ') || '–')}</dd>
      ${w.ssid || w.channel ? `<dt>Wi-Fi</dt><dd>${esc([w.ssid, w.channel, w.phyMode, w.signal && 'signal ' + w.signal, w.txRateMbps != null && w.txRateMbps + ' Mbps', w.security].filter(Boolean).join(' · '))}</dd>` : ''}
      <dt>Notes</dt><dd>${esc(e.notes) || '–'}</dd></dl>${chart}
      <div class="row">${cmp}<button class="btn ghost sm" data-edit="${esc(e.id)}">Edit</button><button class="btn ghost sm" data-del="${esc(e.id)}">Delete</button></div>`;
    $('hList').appendChild(d);
  }
  const max = Math.max(1, ...histCache.map((e) => repMs(e) || 0));
  $('hBars').innerHTML = list.filter((e) => !isSpeed(e)).slice(0, 30).map((e) => `<div class="brow"><span class="lbl" title="${esc(e.target)}">${esc(lab(e.location) + ' · ' + lab(e.connectionType))}</span>
    <div class="t"><div class="${repMs(e) != null ? band(repMs(e)) : 'r'}" style="width:${repMs(e) != null ? Math.max(2, repMs(e) / max * 100) : 100}%"></div></div>
    <span class="v">${repMs(e) != null ? pill(repMs(e)) : '–'}</span></div>`).join('') || '<span class="muted">No data.</span>';
  aggBars($('hByType'), 'connectionType'); aggBars($('hByPlace'), 'location'); drawCompare();
}
const sessChart = (cv) => { const e = histCache.find((x) => x.id === cv.dataset.sid); if (!e) return;
  if (!cv._wired) { attachHover(cv); cv._wired = true; }
  drawChart(cv, { series: [{ label: 'ms', pts: e.samples, times: [] }], windowN: Math.max(2, e.samples.length), trend: true, K: +$('cK').value }); };
$('hList').addEventListener('toggle', (ev) => { if (ev.target.open) { const cv = ev.target.querySelector('canvas.sess'); if (cv) sessChart(cv); } }, true);
['hQ', 'hKind', 'hType', 'hPlace'].forEach((i) => { $(i).oninput = renderHistory; });

let editId = null;
$('hList').onclick = async (ev) => {
  const t = ev.target, ds = t.dataset || {};
  if (ds.cmp) { t.checked ? (cmpSel.size >= 4 ? (t.checked = false, $('hMsg').textContent = 'Up to 4 sessions can be compared.') : cmpSel.add(ds.cmp)) : cmpSel.delete(ds.cmp); drawCompare(); return; }
  if (ds.edit) {
    const e = histCache.find((x) => x.id === ds.edit); if (!e) return; editId = e.id;
    $('eType').value = e.connectionType; $('ePlace').value = e.location; $('eSsid').value = (e.wifi && e.wifi.ssid) || ''; $('eNotes').value = e.notes || ''; $('eMsg').textContent = '';
    $('editBox').showModal(); return;
  }
  if (ds.del && confirm('Delete this session from history?')) {
    try { cmpSel.delete(ds.del); await api('DELETE', '/api/history/' + encodeURIComponent(ds.del)); loadHistory(); } catch (e) { alert('Could not delete: ' + e.message); }
  }
};
closeOnBackdrop($('editBox')); $('eCancel').onclick = () => $('editBox').close();
$('editForm').onsubmit = async (ev) => {
  ev.preventDefault();
  try {
    await api('PATCH', '/api/history/' + encodeURIComponent(editId), { connectionType: $('eType').value, location: $('ePlace').value, ssid: $('eSsid').value.trim(), notes: $('eNotes').value });
    $('editBox').close(); loadHistory();
  } catch (e) { $('eMsg').textContent = 'Could not save: ' + e.message; }
};
const download = (name, type, text) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
};
$('hExport').onclick = () => download('connection-tester-history.json', 'application/json', JSON.stringify(histCache, null, 2));
// CSV cells starting with = + - @ are prefixed with ' so spreadsheets never run them as formulas.
const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
$('hCsv').onclick = () => {
  const cols = ['kind', 'savedAt', 'target', 'durationSec', 'sent', 'lost', 'lossPct', 'minMs', 'medianMs', 'avgMs', 'p95Ms', 'p99Ms', 'maxMs', 'jitterMs', 'downloadMbps', 'uploadMbps', 'latencyMs', 'dnsMs', 'connectionType', 'location', 'ssid', 'ip', 'notes'];
  const rows = histFiltered().map((e) => cols.map((c) => csvCell(c === 'kind' ? (e.kind || 'ping') : c === 'ssid' ? e.wifi && e.wifi.ssid : c === 'ip' ? e.network && e.network.ip : e[c])).join(','));
  download('connection-tester-history.csv', 'text/csv', [cols.join(','), ...rows].join('\n'));
};
$('hImport').onclick = () => $('hFile').click();
$('hFile').onchange = async () => {
  const f = $('hFile').files[0]; $('hFile').value = ''; if (!f) return;
  try {
    const r = await api('POST', '/api/history/import', JSON.parse(await f.text()));
    $('hMsg').textContent = `Imported ${r.added}, skipped ${r.skipped}.`; loadHistory();
  } catch (e) { $('hMsg').textContent = 'Import failed: ' + e.message; }
};

/* ---------- regions ---------- */
let REG = {}; fetch('/api/regions').then((r) => r.json()).then((r) => { REG = r; });
let regRes = {};
const groupOf = (c) => c.startsWith('eu-') ? 'eu' : c.startsWith('us-') ? 'us' : c.startsWith('ap-') ? 'ap' : 'other';
const regList = (g) => Object.keys(REG).filter((c) => g === 'all' || groupOf(c) === g);
function drawRegions(done, total) {
  const g = $('rGroup').value, shown = Object.values(regRes).filter((r) => regList(g).includes(r.region));
  const byName = $('rSort').value === 'name';
  const results = shown.slice().sort(byName ? (a, b) => a.region.localeCompare(b.region) : (a, b) => (a.ok ? a.minMs : 1e9) - (b.ok ? b.minMs : 1e9));
  const ok = shown.filter((r) => r.ok), best = ok.slice().sort((a, b) => a.minMs - b.minMs)[0], max = Math.max(1, ...ok.map((r) => r.minMs));
  const star = (r) => best && r.region === best.region ? '<span class="best" title="Closest region">★ </span>' : '';
  $('rTable').tBodies[0].innerHTML = results.map((r) => r.ok
    ? `<tr><td class="mono">${star(r)}${r.region}</td><td>${esc(REG[r.region])}</td><td>${pill(r.minMs)}</td></tr>`
    : `<tr><td class="mono">${r.region}</td><td>${esc(REG[r.region])}</td><td class="fail">unreachable (${esc(r.error)})</td></tr>`).join('');
  $('rBars').innerHTML = results.map((r) => `<div class="brow"><span class="lbl">${star(r)}${r.region} · ${esc(REG[r.region])}</span>
    <div class="t"><div class="${r.ok ? band(r.minMs) : 'r'}" style="width:${r.ok ? Math.max(2, r.minMs / max * 100) : 100}%"></div></div>
    <span class="v">${r.ok ? pill(r.minMs) : '<span class="fail">n/a</span>'}</span></div>`).join('');
  $('rBest').textContent = best ? `${best.region} · ${Math.round(best.minMs)} ms` : '–';
  setVal('rCount', shown.length); setVal('rFail', shown.length - ok.length);
  $('rRetry').disabled = !!$('rGo').disabled || shown.length === ok.length;
  if (total) { $('rBar').style.width = (done / total * 100) + '%'; $('rPhase').textContent = done === total ? 'Done' : `Testing… ${done}/${total}`; }
}
async function runRegions(list) {
  if (!list.length) return;
  $('rGo').disabled = true; $('rRetry').disabled = true; $('rGroup').disabled = true;
  let done = 0, next = 0;
  const worker = async () => { while (next < list.length) { const c = list[next++];
    try { regRes[c] = await api('POST', '/api/region/check?region=' + c); } catch (e) { regRes[c] = { region: c, ok: false, error: e.message }; }
    done++; drawRegions(done, list.length); } };
  drawRegions(0, list.length); await Promise.all([worker(), worker(), worker(), worker()]);
  $('rGo').disabled = false; $('rGroup').disabled = false; drawRegions();
}
$('rGo').onclick = () => { const g = $('rGroup').value; regList(g).forEach((c) => { delete regRes[c]; }); runRegions(regList(g)); };
$('rRetry').onclick = () => runRegions(regList($('rGroup').value).filter((c) => regRes[c] && !regRes[c].ok));
$('rGroup').onchange = () => drawRegions(); $('rSort').onchange = () => drawRegions();

/* ---------- speed ---------- */
const DL_SIZES = [1e6, 5e6, 10e6, 25e6], UL_SIZES = [1e6, 5e6, 10e6];
async function loadSpeedHist() {
  try {
    const l = (await api('GET', '/api/history')).filter(isSpeed);
    $('sTable').tBodies[0].innerHTML = l.slice(0, 15).map((e) => `<tr><td>${esc(new Date(e.savedAt).toLocaleString())}</td><td>${fmt(e.downloadMbps, 1)}</td><td>${fmt(e.uploadMbps, 1)}</td><td>${fmt(e.latencyMs)}</td><td>${fmt(e.jitterMs, 1)}</td><td>${fmt(e.dnsMs, 1)}</td><td>${esc(lab(e.connectionType) + ' · ' + lab(e.location))}</td></tr>`).join('')
      || '<tr><td colspan="7" class="muted">No saved speed tests yet.</td></tr>';
  } catch (e) { $('sTable').tBodies[0].innerHTML = `<tr><td colspan="7" class="fail">${esc(e.message)}</td></tr>`; }
}
$('speedGo').onclick = async () => {
  $('speedGo').disabled = true; ['dl', 'ul'].forEach((i) => setVal(i, '–', 'Mbps')); ['lat', 'jit', 'dnsv'].forEach((i) => setVal(i, '–', 'ms'));
  const rows = []; const total = 2 + DL_SIZES.length + UL_SIZES.length; let step = 0;
  const tickS = (m) => { $('phase').textContent = m; $('bar').style.width = (step / total * 100) + '%'; };
  const drawRows = () => { const max = Math.max(1, ...rows.map((r) => r.mbps));
    $('speedBars').innerHTML = rows.map((r) => `<div class="brow"><span class="lbl">${r.label}</span><div class="t"><div class="n" style="width:${Math.max(2, r.mbps / max * 100)}%"></div></div><span class="v">${r.mbps.toFixed(1)} Mbps</span></div>`).join(''); };
  const out = { startedAt: new Date().toISOString() };
  try {
    tickS('Measuring DNS lookup…'); const dn = await api('POST', '/api/dns?host=speed.cloudflare.com'); step++;
    if (dn.ok) { out.dnsMs = dn.avgMs; setVal('dnsv', dn.avgMs.toFixed(1), 'ms'); } else setVal('dnsv', 'n/a');
    tickS('Measuring latency…'); const l = await api('POST', '/api/speed/latency'); step++;
    out.latencyMs = l.avgMs; out.jitterMs = l.jitterMs; setVal('lat', l.avgMs.toFixed(0), 'ms'); setVal('jit', l.jitterMs.toFixed(1), 'ms');
    let best = 0;
    for (const s of DL_SIZES) { tickS(`Download ${s / 1e6} MB…`); const d = await api('POST', '/api/speed/download?bytes=' + s); step++;
      best = Math.max(best, d.mbps); out.downloadMbps = best; setVal('dl', best.toFixed(1), 'Mbps'); rows.push({ label: `↓ ${s / 1e6} MB`, mbps: d.mbps }); drawRows();
      if (d.seconds > 8) { step += DL_SIZES.length - DL_SIZES.indexOf(s) - 1; break; } }
    best = 0;
    for (const s of UL_SIZES) { tickS(`Upload ${s / 1e6} MB…`); const u = await api('POST', '/api/speed/upload?bytes=' + s); step++;
      best = Math.max(best, u.mbps); out.uploadMbps = best; setVal('ul', best.toFixed(1), 'Mbps'); rows.push({ label: `↑ ${s / 1e6} MB`, mbps: u.mbps }); drawRows();
      if (u.seconds > 8) break; }
    step = total; tickS('Done');
    if (out.downloadMbps != null && out.uploadMbps != null) {
      mon.net = null;
      openSave('speed', `Speed test: ↓ ${out.downloadMbps.toFixed(1)} Mbps · ↑ ${out.uploadMbps.toFixed(1)} Mbps · latency ${fmt(out.latencyMs)} ms${out.dnsMs != null ? ' · DNS ' + out.dnsMs.toFixed(1) + ' ms' : ''}.`, out);
    }
  } catch (e) { $('phase').textContent = 'Error: ' + e.message; }
  finally { $('speedGo').disabled = false; }
};

/* ---------- changelog (rendered from CHANGELOG.md, text only) ---------- */
let clLoaded = false;
async function loadChangelog() {
  if (clLoaded) return;
  try {
    const md = await (await fetch('/api/changelog')).text(); let html = '', inList = false;
    for (const line of md.split('\n')) {
      const li = /^\s*[-*]\s+(.*)/.exec(line); if (!li && inList) { html += '</ul>'; inList = false; }
      if (/^# /.test(line)) continue;
      else if (/^## /.test(line)) html += `<h2>${esc(line.slice(3))}</h2>`;
      else if (/^### /.test(line)) html += `<h3>${esc(line.slice(4))}</h3>`;
      else if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${esc(li[1])}</li>`; }
      else if (line.trim()) html += `<p class="muted">${esc(line)}</p>`;
    }
    $('clBody').innerHTML = html + (inList ? '</ul>' : ''); clLoaded = true;
  } catch { $('clBody').textContent = 'Could not load the changelog.'; }
}

/* ---------- welcome ---------- */
const openWelcome = () => { if (!$('welcome').open) $('welcome').showModal(); };
$('help').onclick = openWelcome;
$('wClose').onclick = () => { if ($('wHide').checked) lsSet('welcomed', '2'); $('welcome').close(); };
closeOnBackdrop($('welcome'));
if (lsGet('welcomed', '0') !== '2') openWelcome();

applyTheme(lsGet('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
setMode(lsGet('mode', 'enhanced') === 'simple' ? 'simple' : 'enhanced');
monStats();
