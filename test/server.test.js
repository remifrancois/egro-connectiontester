const test = require('node:test');
const assert = require('node:assert');
const { validHost, cleanEntry, parsePingOutput } = require('../server.js');

test('validHost accepts hostnames and IPv4 only', () => {
  for (const h of ['kiro.dev', 'api.anthropic.com', '1.1.1.1', 'localhost']) assert.ok(validHost(h), h);
  for (const h of ['', '-c', '-f.example.com', 'a b', 'a;b', 'http://x.com', 'x.com/path', '::1', null, 'a'.repeat(300)]) assert.ok(!validHost(h), String(h));
});
test('parsePingOutput: macOS / Linux', () => {
  const r = parsePingOutput('4 packets transmitted, 4 received, 0.0% packet loss\nround-trip min/avg/max/stddev = 10.1/12.2/15.3/1.0 ms');
  assert.deepStrictEqual(r.rttMs, { min: 10.1, avg: 12.2, max: 15.3 }); assert.strictEqual(r.packetLossPercent, 0); assert.ok(r.ok);
});
test('parsePingOutput: Windows', () => {
  const r = parsePingOutput('Packets: Sent = 4, Received = 4, Lost = 0 (0% loss),\n    Minimum = 11ms, Maximum = 15ms, Average = 13ms');
  assert.deepStrictEqual(r.rttMs, { min: 11, avg: 13, max: 15 }); assert.strictEqual(r.packetLossPercent, 0);
});
test('parsePingOutput: no reply', () => {
  const r = parsePingOutput('100.0% packet loss'); assert.ok(!r.ok); assert.strictEqual(r.packetLossPercent, 100);
});
test('cleanEntry rejects bad hosts and sanitises samples', () => {
  assert.strictEqual(cleanEntry({ target: '-x' }), null);
  const e = cleanEntry({ target: 'kiro.dev', samples: [10.123, null, 'x', 30], connectionType: 'bogus', location: 'home' });
  assert.deepStrictEqual(e.samples, [10.1, null, null, 30]); assert.strictEqual(e.connectionType, 'other');
  assert.strictEqual(e.medianMs, 20.05);
});
test('cleanEntry keeps id and date only on import', () => {
  const id = '123e4567-e89b-42d3-a456-426614174000', b = { target: 'kiro.dev', id, savedAt: '2026-01-02T03:04:05Z' };
  assert.strictEqual(cleanEntry(b).id === id, false);
  const k = cleanEntry(b, true); assert.strictEqual(k.id, id); assert.strictEqual(k.savedAt, '2026-01-02T03:04:05.000Z');
});
test('cleanEntry keeps speed test fields and kind', () => {
  const s = cleanEntry({ target: 'speed.cloudflare.com', kind: 'speed', downloadMbps: 100, uploadMbps: 'x', latencyMs: 12, dnsMs: 5 });
  assert.strictEqual(s.kind, 'speed'); assert.strictEqual(s.downloadMbps, 100); assert.strictEqual(s.uploadMbps, null); assert.strictEqual(s.latencyMs, 12);
  assert.strictEqual(cleanEntry({ target: 'kiro.dev', kind: 'bogus' }).kind, 'ping');
});
