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
/** Consolidation wallet 4, filled on 21 Dec: the largest of the seven wallets of the group that hold USDT in the saved check. */
const HOLDER = 'TGCeTKFwaJrqFiwMtwxULvUzSoop4uzRiP';
/** Pool AB, filled on 1 Jan: the second largest. */
const POOL_AB = 'TKmyHFYBRRkx8MZYgZgjvaNRp3YPHNmDF5';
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

  assert.equal(facts.topUps.length, 52);
  assert.equal(facts.drains.length, 46);
  assert.equal(facts.drainedTotal, '1397488.32666');
  assert.equal(facts.drainsAfterTopUp, 28, 'eighteen drains on the trace have no top-up before them: since 18 Dec most are wallets whose keys were taken over');
  assert.deepEqual(facts.drainSeconds, [12, 24]);
  assert.equal(facts.sweepsAfterTopUp.length, 20);
  assert.deepEqual(facts.sweepSeconds, [9, 12]);
  assert.deepEqual(
    facts.pools.map((pool) => pool.wallet.label),
    ['Pool A', 'Pool B', 'Pool C', 'Pool D', 'Pool E', 'Pool F', 'Pool H', 'Pool G', 'Pool I', 'Pool J', 'Pool K', 'Pool L', 'Pool M', 'Pool N', 'Pool O', 'Pool P', 'Pool Q', 'Pool R', 'Pool S', 'Pool T', 'Pool U', 'Pool V', 'Pool W', 'Pool X', 'Pool Y', 'Pool Z', 'Pool AA', 'Pool AB'],
  );
  assert.equal(facts.sweptTotal, '1077761.159707');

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
  assert.equal(facts.holders.length, 7);
  assert.equal(facts.holdersTotal, '37402.624726');
  assert.equal(facts.uncertainTotal, '11553.669192');
});

test('what the group paid into other busy wallets is added up for each wallet', () => {
  const { facts } = explain();
  // One line per wallet, largest first. A payment through a one-time address counts at the wallet it was forwarded to.
  assert.deepEqual(
    facts.services.map((item) => [item.wallet.label, item.wallet.id, item.total, item.payments, item.first.slice(0, 10), item.last.slice(0, 10)]),
    [
      ['USDT0 bridge', BRIDGE, '2200628.472174', 31, '2026-12-01', '2026-12-25'],
      ['Deposit hub', HUB, '1749026.3', 851, '2026-12-02', '2026-12-31'],
      ['Deposit address at a service', 'TKWKP9ePuNGMjyBPfn4DsvG5CusMD1vLsh', '436708.833553', 3, '2026-12-19', '2026-12-22'],
      ['5 other deposit wallets', 'group:other-hubs', '57000', 19, '2026-12-12', '2026-12-14'],
      ['Service wallet', 'TMbowXH7W52B8TEUfMXUWLaQ3hnETc33SG', '50000', 1, '2026-12-09', '2026-12-09'],
      ['Service wallet', 'TKWqpzNucNNBMpfaE47F8CLhA8vzfNndH4', '19323.707811', 2, '2026-12-25', '2026-12-25'],
      ['Service wallet', 'TRcBoCL37xLU4FzzwwpwAdx2TcTmvXUEiZ', '11298.13', 1, '2026-12-10', '2026-12-10'],
      ['Service wallet', 'TThyNZLMPw2LfWy8JQrJQzeHh2NHWs92xo', '10032', 1, '2026-12-04', '2026-12-04'],
      ['3 other addresses', 'group:other-piece-destinations', '5700', 5, '2026-12-22', '2026-12-31'],
      ['Service wallet', 'TBP2rNp6aZXJ7RUMqh21FpZGWXvyYUEfDL', '3200', 5, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TUyTiAkE5R5GF9MrDW9oTWPCqYai42ngTc', '2000', 1, '2026-12-26', '2026-12-26'],
      ['Service wallet', 'TAZBrY1cTpi9BsXRfQYj8E1mkdq9Vs4GTu', '1413.51889', 1, '2026-12-13', '2026-12-13'],
      ['Service wallet', 'TKtJgLEmAkqZ2Tuj3eBnqJKkeCHbghAx62', '500', 1, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TGGXTFirxu5s4yCh5dD5Z9DK7aH243eAY7', '200', 1, '2026-12-13', '2026-12-13'],
    ],
  );
  // FixedFloat has its own part. A payment from a wallet the trace does not tie to the group is not the group's:
  // what the recipients whose owner is uncertain paid on to busy wallets is left out.
  assert.ok(facts.services.every((item) => item.wallet.id !== facts.fixedFloat.wallet?.id && !item.wallet.label.startsWith('FixedFloat')));
  const intoBridge = trace.transfers.filter((transfer) => transfer.to === BRIDGE);
  assert.equal(intoBridge.length, 31, 'every payment into the bridge on the trace came from a wallet tied to the group');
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
  assert.match(text, /It did this 15 seconds before the theft\. Between 26 Nov 2026 and 25 Dec 2026 it did the same before 27 other drains and before 20 collector wallets were emptied\./);
  assert.match(text, /7 wallets tied to the group held 37,402\.62 USDT/);
  assert.match(text, /28 of the 46 drains on this trace came 12 to 24 seconds after/);
  assert.match(text, /28 pools have been used so far, and 1,077,761\.16 USDT was swept into them\./);

  // What a detective has to copy is written out in full.
  for (const value of [
    'TFLpEY3KryHM5usENha5spEY2izpSqPjs2',
    'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20',
    'TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz',
    'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK',
    'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf',
    'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    'Total in 7 wallets | USDT: 37,402.624726',
    `- Wallet: Consolidation wallet 4 | Address: ${HOLDER} | USDT: 15,105.172417 | Why it is tied to the group:`,
    `- Wallet: Pool AB | Address: ${POOL_AB} | USDT: 7,596.908953 | Why it is tied to the group:`,
    'Left out of that total: TEixWXn4VQkHjjU9rrZLvSj594PAqZUi2w holds 8,115.02 USDT.',
    'TKodFM52omn8daLcqjebhWsfMg6g69uy7j holds 1,899.29 USDT.',
    'TJv45nyLGrLUWdbFqXHkmwJYjHkJxUnmDK holds 1,539.359192 USDT.',
    `- Wallet: Deposit hub | Address: ${HUB} | USDT paid in: 1,749,026.3 | Payments: 851 | When: 2 Dec 2026 to 31 Dec 2026 | What is known:`,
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
  const stale: Snapshot = { ...snapshot, checkedAt: '2027-01-02T01:00:00Z', balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], asOf: '2027-01-01T21:51:56Z' } } };
  const { text } = explain(stale);
  assert.match(text, /At the last check, 2 Jan 2027, 01:00 UTC, 7 wallets tied to the group held 37,402\.62 USDT/);
  assert.match(text, /1 of those figures is from an earlier check\./);
  assert.match(text, /Not read in the latest check\. Figure from 1 Jan 2027, 21:51 UTC\./);
});

test('the figures follow the latest check', () => {
  // A check that reads Pool S while it still holds what was swept into it.
  const before: Snapshot = {
    ...snapshot,
    balances: { ...snapshot.balances, [POOL_S]: { usdt: '237224.924399', trx: '0', source: 'account' } },
  };
  const earlier = explain(before);
  assert.equal(earlier.facts.holders.length, 8);
  assert.equal(earlier.facts.holdersTotal, '274627.549125');
  assert.match(earlier.text, /8 wallets tied to the group held 274,627\.55 USDT/);
  assert.ok(earlier.text.includes(`- Wallet: Pool S | Address: ${POOL_S} | USDT: 237,224.924399 | Why it is tied to the group:`), 'on the freeze list while it holds USDT');
  assert.ok(earlier.text.includes(`Pool: Pool S | Address: ${POOL_S} | First filled (UTC): 16 Dec 2026, 16:09:45 | USDT swept in: 237,224.92 | USDT held now: 237,224.92 |`));

  // The saved check: Pools S and T are not read, and both were empty when the trace was last followed. Pool AB is read, and holds what it took in.
  const { facts, text } = explain();
  assert.equal(facts.holders.length, 7);
  assert.ok(!text.includes(`Address: ${POOL_S} | USDT:`), 'an emptied wallet is not on the freeze list');
  assert.ok(text.includes(`Pool: Pool S | Address: ${POOL_S} | First filled (UTC): 16 Dec 2026, 16:09:45 | USDT swept in: 237,224.92 | USDT held now: Emptied |`));
  assert.ok(text.includes('Pool: Pool T | Address: TGdZQ6bauddxy48JxAj7xZFaUphLtGQ65y | First filled (UTC): 17 Dec 2026, 16:10:39 | USDT swept in: 28,008.29 | USDT held now: Emptied |'));
  assert.ok(text.includes(`Pool: Pool AB | Address: ${POOL_AB} | First filled (UTC): 1 Jan 2027, 16:10:09 | USDT swept in: 7,596.91 | USDT held now: 7,596.91 |`));
  assert.ok(text.includes(`Pool: Pool O | Address: ${POOL_O} | First filled (UTC): 12 Dec 2026, 16:17:00 | USDT swept in: 2,722.49 | USDT held now: Emptied |`));
  assert.ok(text.includes('Pool: Pool A | Address: TLk6hTg4Nh3Rp4i4kskkwLXsxdRS5tdaCC | First filled (UTC): 26 Nov 2026, 16:48:57 | USDT swept in: 267,573.05 | USDT held now: Emptied |'));

  // Everything has moved on, and the check has also read Pool G and found it empty.
  const emptied: Snapshot = {
    ...snapshot,
    balances: { ...Object.fromEntries(Object.entries(snapshot.balances).map(([id, balance]) => [id, { ...balance, usdt: '0' }])), [POOL_G]: { usdt: '0', trx: '0', source: 'account' } },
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
  assert.equal(facts.drains.length, 46);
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
