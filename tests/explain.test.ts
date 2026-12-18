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
const POOL_O = 'TJeaQ9XHGFspY1ECBJJBaBuqmkTaon64td';
const POOL_S = 'TZ9j7Dw9eMYY6pVp4vYvnKKtHxTQoT3x26';
/** Pool T, filled on 17 Dec: the larger of the two wallets of the group that hold USDT in the saved check. */
const HOLDER = 'TGdZQ6bauddxy48JxAj7xZFaUphLtGQ65y';
/** The first consolidation wallet, which Pool Q paid on 15 Dec: the other one. */
const CONSOLIDATION = 'TT5F33doVgeRge9jTW2ryPsQ2Rknz87SPS';
const BRIDGE = 'TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt';
const HUB = 'TMXawuHt4RoYUQ9pynNsyzqpTxxxLKZHsY';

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

  assert.equal(facts.topUps.length, 44);
  assert.equal(facts.drains.length, 31);
  assert.equal(facts.drainedTotal, '277122.685085');
  assert.equal(facts.drainsAfterTopUp, 27, 'four drains on the trace have no top-up before them');
  assert.deepEqual(facts.drainSeconds, [12, 24]);
  assert.equal(facts.sweepsAfterTopUp.length, 15);
  assert.deepEqual(facts.sweepSeconds, [9, 12]);
  assert.deepEqual(
    facts.pools.map((pool) => pool.wallet.label),
    ['Pool A', 'Pool B', 'Pool C', 'Pool D', 'Pool E', 'Pool F', 'Pool H', 'Pool G', 'Pool I', 'Pool J', 'Pool K', 'Pool L', 'Pool M', 'Pool N', 'Pool O', 'Pool P', 'Pool Q', 'Pool R', 'Pool S', 'Pool T'],
  );
  assert.equal(facts.sweptTotal, '1024927.242596');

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
  assert.equal(facts.usdd.conversions.length, 4);
  assert.equal(facts.usdd.total, '369181.7219');
  assert.equal(facts.holders.length, 2);
  assert.equal(facts.holdersTotal, '32517.880949');
  assert.equal(facts.uncertainTotal, '124193.038658');
});

test('what the group paid into other busy wallets is added up for each wallet', () => {
  const { facts } = explain();
  // One line per wallet, largest first. A payment through a one-time address counts at the wallet it was forwarded to.
  assert.deepEqual(
    facts.services.map((item) => [item.wallet.label, item.wallet.id, item.total, item.payments, item.first.slice(0, 10), item.last.slice(0, 10)]),
    [
      ['USDT0 bridge', BRIDGE, '1568647.049986', 22, '2026-12-01', '2026-12-16'],
      ['Deposit hub', HUB, '1168933.83', 409, '2026-12-02', '2026-12-16'],
      ['5 other deposit wallets', 'group:other-hubs', '57000', 19, '2026-12-12', '2026-12-14'],
      ['Service wallet', 'TMbowXH7W52B8TEUfMXUWLaQ3hnETc33SG', '50000', 1, '2026-12-09', '2026-12-09'],
      ['Service wallet', 'TRcBoCL37xLU4FzzwwpwAdx2TcTmvXUEiZ', '11298.13', 1, '2026-12-10', '2026-12-10'],
      ['Service wallet', 'TThyNZLMPw2LfWy8JQrJQzeHh2NHWs92xo', '10032', 1, '2026-12-04', '2026-12-04'],
      ['Service wallet', 'TBP2rNp6aZXJ7RUMqh21FpZGWXvyYUEfDL', '3200', 5, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TAZBrY1cTpi9BsXRfQYj8E1mkdq9Vs4GTu', '1413.51889', 1, '2026-12-13', '2026-12-13'],
      ['Service wallet', 'TKtJgLEmAkqZ2Tuj3eBnqJKkeCHbghAx62', '500', 1, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TGGXTFirxu5s4yCh5dD5Z9DK7aH243eAY7', '200', 1, '2026-12-13', '2026-12-13'],
    ],
  );
  // FixedFloat has its own part. A payment from a wallet the trace does not tie to the group is not the group's:
  // what the two recipients whose owner is uncertain paid on to busy wallets is left out.
  assert.ok(facts.services.every((item) => item.wallet.id !== facts.fixedFloat.wallet?.id && !item.wallet.label.startsWith('FixedFloat')));
  const intoBridge = trace.transfers.filter((transfer) => transfer.to === BRIDGE);
  assert.equal(intoBridge.length, 22, 'every payment into the bridge on the trace came from a wallet tied to the group');
  assert.ok(facts.services.every((item) => !['TLNiKJQxVKZ8A7Lfn4cXVn9NbLpWfrtXXC', 'TCoLx5c36wxxx3xy13CdiU5BC6hQx67kAE', 'TTCdJVhrHUQb2oL8VhvWhfRssSSHsd1zUD'].includes(item.wallet.id)));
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
  assert.match(text, /It did this 15 seconds before the theft\. Between 26 Nov 2026 and 17 Dec 2026 it did the same before 26 other drains and before 15 collector wallets were emptied\./);
  assert.match(text, /2 wallets tied to the group held 32,517\.88 USDT/);
  assert.match(text, /27 of the 31 drains on this trace came 12 to 24 seconds after/);
  assert.match(text, /20 pools have been used so far, and 1,024,927\.24 USDT was swept into them\./);

  // What a detective has to copy is written out in full.
  for (const value of [
    'TFLpEY3KryHM5usENha5spEY2izpSqPjs2',
    'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20',
    'TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz',
    'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK',
    'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf',
    'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    'Total in 2 wallets | USDT: 32,517.880949',
    `- Wallet: Pool T | Address: ${HOLDER} | USDT: 28,008.288944 | Why it is tied to the group:`,
    `- Wallet: Consolidation wallet | Address: ${CONSOLIDATION} | USDT: 4,509.592005 | Why it is tied to the group:`,
    'Left out of that total: TAEdQ9UvzUs9ximLTGQ6szHQhakGSbZsNR holds 72,699.941 USDT.',
    'TVmXdBPqUn6xNKxdjkbJjJV9Js68ZQc1x5 holds 20,370.15 USDT.',
    'TEixWXn4VQkHjjU9rrZLvSj594PAqZUi2w holds 14,352.45 USDT.',
    'TQyeYUrSh62kWfTyiYTNeM3h1oEfuzMwN4 holds 11,871.207658 USDT.',
    'TXY34okj1wMbtFKAhrW6YwxZzBfPAavt5h holds 3,000 USDT.',
    'TKodFM52omn8daLcqjebhWsfMg6g69uy7j holds 1,899.29 USDT.',
    `- Wallet: Deposit hub | Address: ${HUB} | USDT paid in: 1,168,933.83 | Payments: 409 | When: 2 Dec 2026 to 16 Dec 2026 | What is known:`,
  ]) {
    assert.ok(text.includes(value), value);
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
  const stale: Snapshot = { ...snapshot, checkedAt: '2026-12-18T01:00:00Z', balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], asOf: '2026-12-17T19:59:56Z' } } };
  const { text } = explain(stale);
  assert.match(text, /At the last check, 18 Dec 2026, 01:00 UTC, 2 wallets tied to the group held 32,517\.88 USDT/);
  assert.match(text, /1 of those figures is from an earlier check\./);
  assert.match(text, /Not read in the latest check\. Figure from 17 Dec 2026, 19:59 UTC\./);
});

test('the figures follow the latest check', () => {
  // A check that reads Pool S while it still holds what was swept into it.
  const before: Snapshot = {
    ...snapshot,
    balances: { ...snapshot.balances, [POOL_S]: { usdt: '237224.924399', trx: '0', source: 'account' } },
  };
  const earlier = explain(before);
  assert.equal(earlier.facts.holders.length, 3);
  assert.equal(earlier.facts.holdersTotal, '269742.805348');
  assert.match(earlier.text, /3 wallets tied to the group held 269,742\.81 USDT/);
  assert.ok(earlier.text.includes(`- Wallet: Pool S | Address: ${POOL_S} | USDT: 237,224.924399 | Why it is tied to the group:`), 'on the freeze list while it holds USDT');
  assert.ok(earlier.text.includes(`Pool: Pool S | Address: ${POOL_S} | First filled (UTC): 16 Dec 2026, 16:09:45 | USDT swept in: 237,224.92 | USDT held now: 237,224.92 |`));

  // The saved check: Pool S is not read, and it was empty when the trace was last followed. Pool T is read, and holds what it took in.
  const { facts, text } = explain();
  assert.equal(facts.holders.length, 2);
  assert.ok(!text.includes(`Address: ${POOL_S} | USDT:`), 'an emptied wallet is not on the freeze list');
  assert.ok(text.includes(`Pool: Pool S | Address: ${POOL_S} | First filled (UTC): 16 Dec 2026, 16:09:45 | USDT swept in: 237,224.92 | USDT held now: Emptied |`));
  assert.ok(text.includes(`Pool: Pool T | Address: ${HOLDER} | First filled (UTC): 17 Dec 2026, 16:10:39 | USDT swept in: 28,008.29 | USDT held now: 28,008.29 |`));
  assert.ok(text.includes(`Pool: Pool O | Address: ${POOL_O} | First filled (UTC): 12 Dec 2026, 16:17:00 | USDT swept in: 2,722.49 | USDT held now: Emptied |`));
  assert.ok(text.includes('Pool: Pool A | Address: TLk6hTg4Nh3Rp4i4kskkwLXsxdRS5tdaCC | First filled (UTC): 26 Nov 2026, 16:48:57 | USDT swept in: 267,573.05 | USDT held now: Emptied |'));

  // Everything has moved on, and the check has also read Pool G and found it empty.
  const emptied: Snapshot = {
    ...snapshot,
    balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], usdt: '0' }, [CONSOLIDATION]: { ...snapshot.balances[CONSOLIDATION], usdt: '0' }, [POOL_G]: { usdt: '0', trx: '0', source: 'account' } },
  };
  const later = explain(emptied);
  assert.deepEqual([later.facts.holders.length, later.facts.holdersTotal], [0, '0']);
  assert.ok(!later.text.includes(`Address: ${HOLDER} | USDT:`), 'an emptied wallet leaves the freeze list');
  assert.ok(later.text.includes(`Pool: Pool G | Address: ${POOL_G} | First filled (UTC): 4 Dec 2026, 16:24:15 | USDT swept in: 8,166.09 | USDT held now: 0.00 |`), 'a pool the check read shows what it read');
});

test('movements nobody has reviewed are mentioned but not counted', () => {
  const found: Snapshot = {
    ...snapshot,
    discovered: [{ id: 'f'.repeat(64), hash: 'f'.repeat(64), time: '2026-12-05T02:10:14Z', from: POOL_G, to: POOL_E, amount: '100', token: 'USDT', tag: 'drain', discovered: true }],
  };
  const { facts, text } = explain(found);
  assert.equal(facts.drains.length, 31);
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
