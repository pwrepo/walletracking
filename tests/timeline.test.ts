import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AXIS_HEIGHT, clusterMarks, fitScale, layoutTimeline, timeDomain, toneOf } from '../lib/timeline';
import type { Trace, Transfer } from '../lib/types';

const DAY = 86_400_000;
const trace = JSON.parse(readFileSync(new URL('../data/trace.json', import.meta.url), 'utf8')) as Trace;
const shown = trace.transfers.filter((transfer) => transfer.show !== 'graph');
const make = (id: string, time: string, extra: Partial<Transfer> = {}): Transfer => ({ id, time, from: 'a', to: 'b', amount: '100', token: 'USDT', tag: 'move', ...extra });

test('time runs left to right on one linear scale', () => {
  const layout = layoutTimeline(shown, { pxPerDay: 140 });
  assert.equal(new Date(layout.start).toISOString(), '2026-11-26T00:00:00.000Z');
  assert.equal(new Date(layout.end).toISOString(), '2027-01-02T00:00:00.000Z');
  assert.equal(layout.width, 37 * 140);
  for (const mark of layout.marks) {
    const expected = ((Date.parse(mark.transfer.time) - layout.start) / DAY) * 140;
    assert.ok(Math.abs(mark.x - expected) < 1e-9, mark.transfer.id);
    assert.ok(mark.x >= 0 && mark.x <= layout.width);
  }
  assert.equal(layout.marks.length, shown.length);
});

test('zooming stretches positions in proportion and adds hour ticks', () => {
  const overview = layoutTimeline(shown, { pxPerDay: 140 });
  const close = layoutTimeline(shown, { pxPerDay: 1120 });
  const at = new Map(overview.marks.map((mark) => [mark.transfer.id, mark.x]));
  for (const mark of close.marks) assert.ok(Math.abs(mark.x - at.get(mark.transfer.id)! * 8) < 1e-6);
  assert.deepEqual(overview.ticks.filter((tick) => !tick.day), []);
  assert.deepEqual(
    overview.ticks.map((tick) => tick.label),
    ['26 Nov', '27 Nov', '28 Nov', '29 Nov', '30 Nov', '1 Dec', '2 Dec', '3 Dec', '4 Dec', '5 Dec', '6 Dec', '7 Dec', '8 Dec', '9 Dec', '10 Dec', '11 Dec', '12 Dec', '13 Dec', '14 Dec', '15 Dec', '16 Dec', '17 Dec', '18 Dec', '19 Dec', '20 Dec', '21 Dec', '22 Dec', '23 Dec', '24 Dec', '25 Dec', '26 Dec', '27 Dec', '28 Dec', '29 Dec', '30 Dec', '31 Dec', '1 Jan', '2 Jan'],
  );
  assert.deepEqual(layoutTimeline(shown, { pxPerDay: 560 }).ticks.slice(0, 5).map((tick) => tick.label), ['26 Nov', '06:00', '12:00', '18:00', '27 Nov']);
  // Zoomed far in, a day is wider than the screen, so every hour label says which day it is.
  assert.deepEqual(close.ticks.slice(0, 4).map((tick) => tick.label), ['26 Nov', '26 Nov 03:00', '26 Nov 06:00', '26 Nov 09:00']);
});

test('no two dots in a row overlap, at any zoom', () => {
  for (const pxPerDay of [140, 560, 4480]) {
    const layout = layoutTimeline(shown, { pxPerDay });
    for (const row of layout.rows) {
      const marks = layout.marks.filter((mark) => mark.row === row.id);
      for (let i = 0; i < marks.length; i += 1) {
        for (let j = i + 1; j < marks.length; j += 1) {
          const distance = Math.hypot(marks[i].x - marks[j].x, marks[i].y - marks[j].y);
          assert.ok(distance >= marks[i].r + marks[j].r + 2 - 1e-9, `${row.id} at ${pxPerDay}px per day`);
        }
      }
    }
  }
});

test('every dot sits inside its own row, and rows stack without gaps', () => {
  const layout = layoutTimeline(shown, { pxPerDay: 140 });
  let top = AXIS_HEIGHT;
  for (const row of layout.rows) {
    assert.equal(row.top, top);
    top += row.height;
    for (const mark of layout.marks.filter((item) => item.row === row.id)) {
      assert.ok(mark.y - mark.r >= row.top && mark.y + mark.r <= row.top + row.height, `${row.id} ${mark.transfer.id}`);
    }
  }
  assert.equal(layout.height, top);
  assert.deepEqual(
    layout.rows.map((row) => [row.id, row.count]),
    [
      ['topups', 52],
      ['drains', 46],
      ['sweeps', 68],
      ['moves', 344],
      ['fixedfloat', 29],
      ['usdd', 10],
    ],
  );
});

test('each movement goes to one row and gets the right tone and size', () => {
  const layout = layoutTimeline(
    [
      make('fee', '2026-12-01T00:00:00Z', { tag: 'fee-topup', token: 'TRX', amount: '0.6' }),
      make('mine', '2026-12-01T01:00:00Z', { tag: 'drain', path: 'mine', amount: '10000' }),
      make('usdd', '2026-12-01T02:00:00Z', { token: 'USDD', amount: '40000' }),
      make('convert', '2026-12-01T03:00:00Z', { tag: 'convert', amount: '40000' }),
      make('small', '2026-12-01T04:00:00Z', { amount: '1' }),
    ],
    { pxPerDay: 240 },
  );
  const mark = (id: string) => layout.marks.find((item) => item.transfer.id === id)!;
  assert.deepEqual(['fee', 'mine', 'usdd', 'convert', 'small'].map((id) => [mark(id).row, mark(id).tone]), [
    ['topups', 'trx'],
    ['drains', 'mine'],
    ['usdd', 'usdd'],
    ['usdd', 'usdd'],
    ['moves', 'usdt'],
  ]);
  assert.equal(mark('fee').r, 4, 'TRX is another unit, so it is not sized by amount');
  assert.equal(mark('usdd').r, 8, 'the largest amount gets the largest dot');
  assert.equal(mark('mine').r, 6, 'area, not radius, follows the amount');
  assert.ok(mark('small').r >= 4 && mark('small').r < 4.1);
  assert.equal(toneOf(make('x', '2026-12-01T00:00:00Z', { path: 'mine', token: 'TRX' })), 'trx');
});

test('the axis reaches the latest check and survives odd input', () => {
  const one = [make('a', '2026-12-04T16:24:15Z')];
  assert.equal(new Date(layoutTimeline(one, { pxPerDay: 100, until: '2026-12-06T08:00:00Z' }).end).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(layoutTimeline(one, { pxPerDay: 100 }).width, 100);
  const empty = layoutTimeline([], { pxPerDay: 100 });
  assert.deepEqual([empty.marks.length, empty.rows.length, empty.width], [0, 0, 0]);
  const midnight = layoutTimeline([make('m', '2026-12-05T00:00:00Z')], { pxPerDay: 100 });
  assert.equal(midnight.width, 100, 'a movement exactly at midnight still gets a day of axis');
  assert.equal(layoutTimeline([make('bad', 'not a date'), ...one], { pxPerDay: 100 }).marks.length, 1);
});

test('bursts are grouped for labelling', () => {
  const layout = layoutTimeline(shown, { pxPerDay: 140 });
  const orders = clusterMarks(layout.marks.filter((mark) => mark.row === 'fixedfloat'));
  assert.deepEqual(orders.map((cluster) => cluster.length), [11, 4, 14]);
  const sweeps = clusterMarks(layout.marks.filter((mark) => mark.row === 'sweeps'));
  assert.equal(sweeps.length, 29, 'one burst for each time a pool was filled');
});

test('the whole trace fits the width it is given', () => {
  // 37 days now. A day is never drawn narrower than 64 pixels, so the width asked for has to allow that.
  const scale = fitScale(shown, 2960, '2027-01-01T21:59:00Z');
  assert.equal(scale, 80);
  assert.equal(layoutTimeline(shown, { pxPerDay: scale, until: '2027-01-01T21:59:00Z' }).width, 2960);
  assert.deepEqual(timeDomain(shown, '2027-01-01T21:59:00Z'), { start: Date.parse('2026-11-26T00:00:00Z'), end: Date.parse('2027-01-02T00:00:00Z') });
  // A long trace on a narrow screen scrolls instead of squeezing days to nothing.
  assert.equal(fitScale(shown, 300), 64);
  assert.equal(fitScale([], 1000), 64);
  assert.equal(timeDomain([]), null);
});
