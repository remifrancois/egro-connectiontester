// Small statistics helpers shared by the browser app and the server (UMD, no dependencies).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Stats = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const nums = (a) => a.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const sorted = (a) => nums(a).sort((x, y) => x - y);

  function median(a) {
    const s = sorted(a); if (!s.length) return null;
    const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  // Linear-interpolated percentile, p in [0, 100].
  function percentile(a, p) {
    const s = sorted(a); if (!s.length) return null;
    if (s.length === 1) return s[0];
    const pos = (Math.min(100, Math.max(0, p)) / 100) * (s.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  // Mean absolute difference between consecutive replies (RFC 3550 style, without smoothing).
  function jitter(a) {
    const v = nums(a); if (v.length < 2) return null;
    let sum = 0; for (let i = 1; i < v.length; i++) sum += Math.abs(v[i] - v[i - 1]);
    return sum / (v.length - 1);
  }
  function summary(a) {
    const v = nums(a); if (!v.length) return { n: 0, min: null, max: null, avg: null, median: null, p95: null, p99: null, jitter: null };
    const avg = v.reduce((x, y) => x + y, 0) / v.length;
    return { n: v.length, min: Math.min(...v), max: Math.max(...v), avg, median: median(v), p95: percentile(v, 95), p99: percentile(v, 99), jitter: jitter(v) };
  }
  // Rolling median over the last k points (null entries are timeouts and are skipped). null when the window has no reply.
  function rollingMedian(pts, k) {
    return pts.map((_, i) => median(pts.slice(Math.max(0, i - k + 1), i + 1)));
  }
  return { median, percentile, jitter, summary, rollingMedian };
}));
