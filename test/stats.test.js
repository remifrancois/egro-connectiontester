const test = require('node:test');
const assert = require('node:assert');
const Stats = require('../public/stats.js');

test('median handles odd, even, nulls and empty', () => {
  assert.strictEqual(Stats.median([3, 1, 2]), 2);
  assert.strictEqual(Stats.median([4, 1, 3, 2]), 2.5);
  assert.strictEqual(Stats.median([5, null, 1]), 3);
  assert.strictEqual(Stats.median([]), null);
});
test('percentile interpolates', () => {
  const a = Array.from({ length: 101 }, (_, i) => i);
  assert.strictEqual(Stats.percentile(a, 95), 95);
  assert.strictEqual(Stats.percentile([10, 20], 50), 15);
  assert.strictEqual(Stats.percentile([7], 99), 7);
  assert.strictEqual(Stats.percentile([], 50), null);
});
test('jitter is the mean absolute successive difference', () => {
  assert.strictEqual(Stats.jitter([10, 20, 10, 20]), 10);
  assert.strictEqual(Stats.jitter([10]), null);
});
test('summary', () => {
  const s = Stats.summary([10, 20, 30, null]);
  assert.strictEqual(s.n, 3); assert.strictEqual(s.min, 10); assert.strictEqual(s.max, 30);
  assert.strictEqual(s.avg, 20); assert.strictEqual(s.median, 20);
  assert.strictEqual(Stats.summary([]).n, 0);
});
test('rollingMedian skips timeouts', () => {
  assert.deepStrictEqual(Stats.rollingMedian([10, null, 30], 3), [10, 10, 20]);
  assert.deepStrictEqual(Stats.rollingMedian([null], 3), [null]);
});
