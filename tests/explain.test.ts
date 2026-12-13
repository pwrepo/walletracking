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
const POOL_P = 'TYvrLWpQm5mJx7Xp3zwzfnnuveqesxQyeS';
/** Consolidation wallet 3: where Pools N, O and P were paid on 13 Dec. The one wallet of the group that holds USDT in the saved check. */
const HOLDER = 'TMeLnB4yQNBWYitQP6jNMHmW9i4v9Srg7V';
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

  assert.equal(facts.topUps.length, 39);
  assert.equal(facts.drains.length, 27);
  assert.equal(facts.drainedTotal, '45936.032469');
  assert.equal(facts.drainsAfterTopUp, 25, 'two drains on the trace have no top-up before them');
  assert.deepEqual(facts.drainSeconds, [12, 18]);
  assert.equal(facts.sweepsAfterTopUp.length, 12);
  assert.deepEqual(facts.sweepSeconds, [9, 12]);
  assert.deepEqual(
    facts.pools.map((pool) => pool.wallet.label),
    ['Pool A', 'Pool B', 'Pool C', 'Pool D', 'Pool E', 'Pool F', 'Pool H', 'Pool G', 'Pool I', 'Pool J', 'Pool K', 'Pool L', 'Pool M', 'Pool N', 'Pool O', 'Pool P'],
  );
  assert.equal(facts.sweptTotal, '748977.332537');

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
  assert.equal(facts.holders.length, 1);
  assert.equal(facts.holdersTotal, '43674.578129');
  assert.equal(facts.uncertainTotal, '75699.941');
});

test('what the group paid into other busy wallets is added up for each wallet', () => {
  const { facts } = explain();
  // One line per wallet, largest first. A payment through a one-time address counts at the wallet it was forwarded to.
  assert.deepEqual(
    facts.services.map((item) => [item.wallet.label, item.wallet.id, item.total, item.payments, item.first.slice(0, 10), item.last.slice(0, 10)]),
    [
      ['Deposit hub', HUB, '454127.59', 158, '2026-12-02', '2026-12-13'],
      ['USDT0 bridge', BRIDGE, '353531.633166', 6, '2026-12-05', '2026-12-11'],
      ['Service wallet', 'TMbowXH7W52B8TEUfMXUWLaQ3hnETc33SG', '50000', 1, '2026-12-09', '2026-12-09'],
      ['3 other deposit wallets', 'group:other-hubs', '12000', 4, '2026-12-12', '2026-12-12'],
      ['Service wallet', 'TRcBoCL37xLU4FzzwwpwAdx2TcTmvXUEiZ', '11298.13', 1, '2026-12-10', '2026-12-10'],
      ['Service wallet', 'TBP2rNp6aZXJ7RUMqh21FpZGWXvyYUEfDL', '3200', 5, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TAZBrY1cTpi9BsXRfQYj8E1mkdq9Vs4GTu', '1413.51889', 1, '2026-12-13', '2026-12-13'],
      ['Service wallet', 'TKtJgLEmAkqZ2Tuj3eBnqJKkeCHbghAx62', '500', 1, '2026-12-02', '2026-12-02'],
      ['Service wallet', 'TGGXTFirxu5s4yCh5dD5Z9DK7aH243eAY7', '200', 1, '2026-12-13', '2026-12-13'],
    ],
  );
  // FixedFloat has its own part. A payment from a wallet the trace does not tie to the group is not the group's.
  assert.ok(facts.services.every((item) => item.wallet.id !== facts.fixedFloat.wallet?.id && !item.wallet.label.startsWith('FixedFloat')));
  const intoBridge = trace.transfers.filter((transfer) => transfer.to === BRIDGE);
  assert.equal(intoBridge.length, 7, 'one of the seven payments into the bridge came from a wallet not tied to the group');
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
  assert.match(text, /It did this 15 seconds before the theft\. Between 26 Nov 2026 and 13 Dec 2026 it did the same before 24 other drains and before 12 collector wallets were emptied\./);
  assert.match(text, /1 wallet tied to the group held 43,674\.58 USDT/);
  assert.match(text, /25 of the 27 drains on this trace came 12 to 18 seconds after/);
  assert.match(text, /16 pools have been used so far, and 748,977\.33 USDT was swept into them\./);

  // What a detective has to copy is written out in full.
  for (const value of [
    'TFLpEY3KryHM5usENha5spEY2izpSqPjs2',
    'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20',
    'TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz',
    'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK',
    'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf',
    'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    'Total in 1 wallet | USDT: 43,674.578129',
    `- Wallet: Consolidation wallet 3 | Address: ${HOLDER} | USDT: 43,674.578129 | Why it is tied to the group:`,
    'Left out of that total: TAEdQ9UvzUs9ximLTGQ6szHQhakGSbZsNR holds 72,699.941 USDT.',
    'TXY34okj1wMbtFKAhrW6YwxZzBfPAavt5h holds 3,000 USDT.',
    `- Wallet: Deposit hub | Address: ${HUB} | USDT paid in: 454,127.59 | Payments: 158 | When: 2 Dec 2026 to 13 Dec 2026 | What is known:`,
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
  const stale: Snapshot = { ...snapshot, checkedAt: '2026-12-14T01:00:00Z', balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], asOf: '2026-12-13T19:04:30Z' } } };
  const { text } = explain(stale);
  assert.match(text, /At the last check, 14 Dec 2026, 01:00 UTC, 1 wallet tied to the group held 43,674\.58 USDT/);
  assert.match(text, /1 of those figures is from an earlier check\./);
  assert.match(text, /Not read in the latest check\. Figure from 13 Dec 2026, 19:04 UTC\./);
});

test('the figures follow the latest check', () => {
  // A check that reads Pool P while it still holds what was swept into it, and finds part of the rest in the consolidation wallet.
  const before: Snapshot = {
    ...snapshot,
    balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], usdt: '29534.985292' }, [POOL_P]: { usdt: '8399.588815', trx: '0', source: 'account' } },
  };
  const earlier = explain(before);
  assert.equal(earlier.facts.holders.length, 2);
  assert.equal(earlier.facts.holdersTotal, '37934.574107');
  assert.match(earlier.text, /2 wallets tied to the group held 37,934\.57 USDT/);
  assert.ok(earlier.text.includes(`- Wallet: Pool P | Address: ${POOL_P} | USDT: 8,399.588815 | Why it is tied to the group:`), 'on the freeze list while it holds USDT');
  assert.ok(earlier.text.includes(`Pool: Pool P | Address: ${POOL_P} | First filled (UTC): 13 Dec 2026, 16:35:33 | USDT swept in: 8,399.59 | USDT held now: 8,399.59 |`));

  // The saved check: Pool P is not read, and it was empty when the trace was last followed.
  const { facts, text } = explain();
  assert.equal(facts.holders.length, 1);
  assert.ok(!text.includes(`Address: ${POOL_P} | USDT:`), 'an emptied wallet is not on the freeze list');
  assert.ok(text.includes(`Pool: Pool P | Address: ${POOL_P} | First filled (UTC): 13 Dec 2026, 16:35:33 | USDT swept in: 8,399.59 | USDT held now: Emptied |`));
  assert.ok(text.includes(`Pool: Pool O | Address: ${POOL_O} | First filled (UTC): 12 Dec 2026, 16:17:00 | USDT swept in: 2,722.49 | USDT held now: Emptied |`));
  assert.ok(text.includes('Pool: Pool A | Address: TLk6hTg4Nh3Rp4i4kskkwLXsxdRS5tdaCC | First filled (UTC): 26 Nov 2026, 16:48:57 | USDT swept in: 267,573.05 | USDT held now: Emptied |'));

  // Everything has moved on, and the check has also read Pool G and found it empty.
  const emptied: Snapshot = { ...snapshot, balances: { ...snapshot.balances, [HOLDER]: { ...snapshot.balances[HOLDER], usdt: '0' }, [POOL_G]: { usdt: '0', trx: '0', source: 'account' } } };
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
  assert.equal(facts.drains.length, 27);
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
