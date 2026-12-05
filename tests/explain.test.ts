import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildExplanation, explanationText } from '../lib/explain';
import { buildFacts } from '../lib/facts';
import { forOthers } from '../lib/labels';
import { buildView } from '../lib/model';
import type { Snapshot, Trace } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
const POOL_E = 'TTW9cvje8J4LFY9mxcD3hXeJJGZdyy45zg';
const POOL_G = 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S';
const STAGING = 'TE2Vv7ZPN1Ka5jKvgLkvV3TfSKVb7dBH6P';
const COLLECTOR = 'TXKqAyMFuP7ccQpuSepNkqdApvrDdbwpg6';

function explain(from: Snapshot = snapshot, timeZone?: string) {
  const view = buildView(trace, from);
  const facts = buildFacts(trace, view);
  const sections = buildExplanation(facts, view.wallets, { timeZone });
  return { facts, sections, text: explanationText(sections, 'Explanation') };
}

test('the facts are worked out from the trace, not typed in', () => {
  const { facts } = explain();
  assert.equal(facts.stolen, '11764.45');
  assert.equal(facts.theft?.hash, 'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20');
  assert.equal(facts.theftSeconds, 15);
  assert.deepEqual(
    facts.path.map((step) => step.tag),
    ['fee-topup', 'drain', 'sweep', 'move', 'deposit'],
  );
  assert.equal(facts.pathPool?.label, 'Pool B');
  assert.deepEqual(facts.othersIntoPathPool, { collectors: 4, total: '117672.994085' });
  assert.equal(facts.pathOrders.length, 14);
  assert.equal(facts.pathOrdersTotal, '129639.59');

  assert.equal(facts.topUps.length, 19);
  assert.equal(facts.drains.length, 14);
  assert.equal(facts.drainedTotal, '31712.228666');
  assert.equal(facts.drainsAfterTopUp, 12, 'two drains on the trace have no top-up before them');
  assert.deepEqual(facts.drainSeconds, [12, 15]);
  assert.equal(facts.sweepsAfterTopUp.length, 7);
  assert.deepEqual(facts.sweepSeconds, [9, 12]);
  assert.deepEqual(
    facts.pools.map((pool) => pool.wallet.label),
    ['Pool A', 'Pool B', 'Pool C', 'Pool D', 'Pool E', 'Pool F', 'Pool H', 'Pool G'],
  );
  assert.equal(facts.sweptTotal, '588270.75759');

  assert.equal(facts.fixedFloat.wallet?.address, 'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf');
  assert.equal(facts.fixedFloat.orders.length, 29);
  assert.equal(facts.fixedFloat.total, '251121.59');
  assert.deepEqual(
    facts.fixedFloat.groups.map((group) => [group.day, group.orders.length, group.total, group.mine]),
    [
      ['2026-11-27', 11, '100001', false],
      ['2026-11-27', 4, '21481', false],
      ['2026-11-28', 14, '129639.59', true],
    ],
  );
  assert.equal(facts.usdd.conversions.length, 3);
  assert.equal(facts.usdd.total, '312615.5075');
  assert.equal(facts.holders.length, 2);
  assert.equal(facts.holdersTotal, '162068.612689');
  assert.equal(facts.uncertainTotal, '3000');
});

test('every drain that follows a top-up does so within seconds', () => {
  const { facts } = explain();
  for (const fact of facts.drains) {
    if (!fact.topUp) continue;
    assert.equal(fact.topUp.to, fact.drain.from);
    assert.ok(fact.seconds! >= 0 && fact.seconds! <= 120, `${fact.drain.id}: ${fact.seconds}`);
  }
  assert.equal(facts.drains.filter((fact) => fact.mine).length, 1);
});

test('the explanation says what happened in order, in full and in the third person', () => {
  const { sections, text } = explain();
  assert.deepEqual(
    sections.map((section) => section.id),
    ['brief', 'identifiers', 'path', 'pattern', 'destinations', 'actions', 'limits'],
  );
  assert.match(text, /On 28 Nov 2026 at 00:01:03 UTC, 11,764\.45 USDT was moved out of the reporting victim's wallet/);
  assert.match(text, /in the same minute as 4 other collector wallets/);
  assert.match(text, /between 18:25:45 and 18:38:57 UTC, 129,639\.59 USDT from that pool was sent to FixedFloat, a coin-swap service, in 14 orders/);
  assert.match(text, /It did this 15 seconds before the theft\. Between 26 Nov 2026 and 5 Dec 2026 it did the same before 11 other drains and before 7 collector wallets were emptied\./);
  assert.match(text, /2 wallets tied to the group held 162,068\.61 USDT/);
  assert.match(text, /12 of the 14 drains on this trace came 12 to 15 seconds after/);

  // What a detective has to copy is written out in full.
  for (const value of [
    'TFLpEY3KryHM5usENha5spEY2izpSqPjs2',
    'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20',
    'TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz',
    'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK',
    'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf',
    'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    'Total in 2 wallets | USDT: 162,068.612689',
  ]) {
    assert.ok(text.includes(value), value);
  }
  for (const holder of [STAGING, COLLECTOR]) {
    assert.ok(text.includes(holder), holder);
  }

  assert.doesNotMatch(text, /\b[Mm]y\b/, 'written for someone else to read');
  assert.doesNotMatch(text, /undefined|NaN|\[object/);
});

test('the local time of the theft is added only when a time zone is given', () => {
  assert.match(explain(snapshot, 'America/Chicago').text, /00:01:03 UTC \(Nov 27, 2026, 6:01:03 PM CST\)/);
  assert.doesNotMatch(explain(snapshot).text, /CST|PM/);
  assert.doesNotMatch(explain(snapshot, 'UTC').text, /\(Nov/);
  assert.doesNotMatch(explain(snapshot, 'Not/AZone').text, /\(Nov/);
});

test('a figure that could not be re-read is called out', () => {
  const stale: Snapshot = { ...snapshot, checkedAt: '2026-12-06T01:00:00Z', balances: { ...snapshot.balances, [STAGING]: { ...snapshot.balances[STAGING], asOf: '2026-12-05T20:02:00Z' } } };
  const { text } = explain(stale);
  assert.match(text, /At the last check, 6 Dec 2026, 01:00 UTC, 2 wallets/);
  assert.match(text, /1 of those figures is from an earlier check\./);
  assert.match(text, /Not read in the latest check\. Figure from 5 Dec 2026, 20:02 UTC\./);
});

test('the figures follow the latest check', () => {
  // The collector is swept, and the check has also read Pool G and found it empty.
  const emptied: Snapshot = {
    ...snapshot,
    balances: { ...snapshot.balances, [COLLECTOR]: { ...snapshot.balances[COLLECTOR], usdt: '0' }, [POOL_G]: { usdt: '0', trx: '0', source: 'account' } },
  };
  const { facts, text } = explain(emptied);
  assert.equal(facts.holders.length, 1);
  assert.equal(facts.holdersTotal, '156189.839516');
  assert.match(text, /1 wallet tied to the group held 156,189\.84 USDT/);
  assert.ok(!text.includes(`Address: ${COLLECTOR} | USDT:`), 'an emptied wallet leaves the freeze list');
  assert.ok(text.includes(`Pool: Pool G | Address: ${POOL_G} | First filled (UTC): 4 Dec 2026, 16:24:15 | USDT swept in: 8,166.09 | USDT held now: 0.00 |`), 'a pool the check read shows what it read');
  assert.ok(text.includes('Pool: Pool A | Address: TLk6hTg4Nh3Rp4i4kskkwLXsxdRS5tdaCC | First filled (UTC): 26 Nov 2026, 16:48:57 | USDT swept in: 267,573.05 | USDT held now: Emptied |'));
});

test('movements nobody has reviewed are mentioned but not counted', () => {
  const found: Snapshot = {
    ...snapshot,
    discovered: [{ id: 'f'.repeat(64), hash: 'f'.repeat(64), time: '2026-12-05T02:10:14Z', from: POOL_G, to: POOL_E, amount: '100', token: 'USDT', tag: 'drain', discovered: true }],
  };
  const { facts, text } = explain(found);
  assert.equal(facts.drains.length, 14);
  assert.equal(facts.discovered.length, 1);
  assert.match(text, /found 1 movement that is not in the saved trace yet/);
});

test('text written by the owner is turned into the third person', () => {
  assert.equal(forOthers('My wallet'), "Reporting victim's wallet");
  assert.equal(forOthers('Collector (my funds)'), "Collector (reporting victim's funds)");
  assert.equal(forOthers('Received my 11,764.45 USDT.'), "Received the reporting victim's 11,764.45 USDT.");
  assert.equal(forOthers('Filled 28 Nov. My funds passed through it.'), "Filled 28 Nov. The reporting victim's funds passed through it.");
  assert.equal(forOthers('Emptied by Myles in army time.'), 'Emptied by Myles in army time.', 'only the whole word');
});
