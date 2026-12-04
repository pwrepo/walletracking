import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, formatTime, fromRaw, sumAmounts, toRaw } from '../lib/format';

test('amounts convert to and from the smallest unit without rounding', () => {
  assert.equal(toRaw('77342.943912'), 77342943912n);
  assert.equal(toRaw('0.6'), 600000n);
  assert.equal(toRaw('3000'), 3000000000n);
  assert.equal(fromRaw(8166093550n), '8166.09355');
  assert.equal(fromRaw(600000n), '0.6');
  assert.equal(fromRaw(0n), '0');
  assert.equal(fromRaw(-1500000n), '-1.5');
  assert.throws(() => toRaw('1.2345678'));
  assert.throws(() => toRaw('1e6'));
});

test('sums stay exact where floats would drift', () => {
  assert.equal(sumAmounts(['77342.943912', '62025.023614', '29764.473', '1685.631855', '8166.09355']), '178984.165931');
  assert.equal(sumAmounts(['0.1', '0.2']), '0.3');
  assert.equal(sumAmounts([]), '0');
});

test('formats amounts with separators and rounds half up', () => {
  assert.equal(formatAmount('178984.165931'), '178,984.17');
  assert.equal(formatAmount('178984.165931', 'full'), '178,984.165931');
  assert.equal(formatAmount('3000'), '3,000.00');
  assert.equal(formatAmount('999.995'), '1,000.00');
  assert.equal(formatAmount('0.6', 'full'), '0.6');
  assert.equal(formatAmount('1234567', 0), '1,234,567');
});

test('formats times in UTC', () => {
  assert.equal(formatTime('2026-12-04T16:24:15Z'), '4 Dec 2026, 16:24:15 UTC');
  assert.equal(formatTime('2026-11-28T00:01:03Z', false), '28 Nov 2026, 00:01 UTC');
});
