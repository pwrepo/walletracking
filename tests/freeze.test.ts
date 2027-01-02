import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { freezeListText } from '../lib/freeze';
import { buildView } from '../lib/model';
import type { Snapshot, Trace } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
/** The largest holder in the saved check. */
const HOLDER = 'TGCeTKFwaJrqFiwMtwxULvUzSoop4uzRiP';
const FROZEN = 'TMdrWmSDXFuVujjHMHGXiYsJizVU5a77aN';

test('the freeze list as text names every holder, the total, and last what Tether has already frozen', () => {
  const view = buildView(trace, snapshot);
  const lines = freezeListText(view).split('\n');
  assert.equal(lines[0], 'USDT (TRC-20) in wallets run by the group. Checked 1 Jan 2027, 21:51 UTC.');
  // One line for each of the seven holders, largest first.
  assert.equal(lines[1], `${HOLDER} - 15,105.172417 USDT (Consolidation wallet 4)`);
  assert.deepEqual(lines.slice(1, 8).map((line) => line.split(' - ')[0]), view.holders.filter((wallet) => !wallet.uncertain).map((wallet) => wallet.address));
  assert.equal(lines[8], 'Total: 37,402.624726 USDT in 7 wallets.');
  // The frozen wallet comes after the total, with the date of the freeze and of the takeover.
  assert.deepEqual(lines.slice(9), [
    '',
    'Already frozen by Tether, and in no total above: the USDT contract reports this address as blacklisted.',
    `${FROZEN} - 72,932.798734 USDT when read on 2 Jan 2027, 01:38 UTC (Taken-over wallet, frozen by Tether; blacklisted 20 Nov 2025, 19:28 UTC; keys replaced 19 Dec 2026, 12:12 UTC)`,
  ]);
  // A wallet whose owner is uncertain is not named.
  for (const wallet of view.holders.filter((item) => item.uncertain)) assert.ok(!lines.some((line) => line.includes(wallet.address!)), wallet.address);
  assert.equal(view.holders.filter((item) => item.uncertain).length, 3);
});

test('without a frozen wallet the text ends with the total, and a figure that was not re-read says so', () => {
  const plain: Trace = { ...trace, wallets: trace.wallets.map((wallet) => ({ ...wallet, frozen: undefined })) };
  const stale: Snapshot = { ...snapshot, checkedAt: '2027-01-02T01:00:00Z', balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], asOf: '2027-01-01T21:51:56Z' } } };
  const lines = freezeListText(buildView(plain, stale)).split('\n');
  assert.equal(lines.length, 9);
  assert.equal(lines[0], 'USDT (TRC-20) in wallets run by the group. Checked 2 Jan 2027, 01:00 UTC.');
  assert.equal(lines[1], `${HOLDER} - 15,105.172417 USDT (Consolidation wallet 4; figure from 1 Jan 2027, 21:51 UTC, not re-read)`);
  assert.equal(lines[8], 'Total: 37,402.624726 USDT in 7 wallets.');

  // Nothing held and nothing frozen: the heading and a total of nothing.
  const empty: Snapshot = { ...snapshot, balances: Object.fromEntries(Object.entries(snapshot.balances).map(([id, balance]) => [id, { ...balance, usdt: '0' }])) };
  assert.deepEqual(freezeListText(buildView(plain, empty)).split('\n'), ['USDT (TRC-20) in wallets run by the group. Checked 1 Jan 2027, 21:51 UTC.', 'Total: 0 USDT in 0 wallets.']);
});
