import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildExplanation, explanationText } from '../lib/explain';
import { explorerName, isPublicChain, payoutAddressUrl, payoutTxUrl } from '../lib/explorers';
import { buildExport, exportMarkdown } from '../lib/export';
import { buildFacts } from '../lib/facts';
import { buildFixedFloat, layoutFixedFloat, outcomeText, targetsOf } from '../lib/fixedfloat';
import { buildView } from '../lib/model';
import type { FixedFloatData, Snapshot, Trace } from '../lib/types';
import { validateFixedFloat } from '../lib/validate';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
const saved = load<FixedFloatData>('fixedfloat');
const view = buildView(trace, snapshot);
const facts = buildFacts(trace, view);
const build = (data: FixedFloatData = saved) => buildFixedFloat(facts, data);

// Made-up values for the tests. None of this is a real payout.
const BTC = 'bc1qtestonlytestonlytestonlytestonlytest00';
const SOURCE = 'Made-up reply for a test';
const order = (n: number) => build().orders[n - 1];
const paidBtc = (n: number, amount: string, by: 'hash' | 'address' = 'hash') => ({
  deposit: by === 'hash' ? order(n).deposit.hash! : order(n).depositAddress,
  status: 'paid' as const,
  payout: { coin: 'BTC', network: 'Bitcoin', amount, address: BTC, hash: `${n}`.padStart(2, '0').repeat(32) },
  source: SOURCE,
});

test('the saved FixedFloat file is consistent with the trace', () => {
  assert.deepEqual(validateFixedFloat(saved, trace), []);
  assert.equal(saved.hotWallet, 'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf');
  assert.equal(saved.forwards.length, 29);
  assert.equal(new Set(saved.forwards.map((forward) => forward.hash)).size, 29);
  const known = new Set(trace.transfers.map((transfer) => transfer.hash));
  for (const forward of saved.forwards) assert.ok(!known.has(forward.hash), 'a forward is its own transaction, not the deposit');
});

test('every order runs from its paying wallet to the hot wallet', () => {
  const orders = build();
  assert.equal(orders.orders.length, 29);
  assert.equal(orders.total, '251121.59');
  assert.deepEqual(
    orders.batches.map((batch) => [batch.payer.label, batch.orders.length, batch.total, batch.mine]),
    [
      ['FixedFloat payer (Pool A)', 11, '100001', false],
      ['FixedFloat payer 2 (Pool A)', 4, '21481', false],
      ['FixedFloat payer (Pool B)', 14, '129639.59', true],
    ],
  );
  assert.deepEqual(
    orders.orders.map((item) => item.n),
    Array.from({ length: 29 }, (_, index) => index + 1),
  );
  assert.equal(orders.orders.filter((item) => item.mine).length, 14);
  for (const item of orders.orders) {
    assert.ok(item.forward, `order ${item.n} has its forwarding transaction`);
    assert.ok(item.forward.seconds >= 42 && item.forward.seconds <= 84, `order ${item.n}: ${item.forward.seconds} s`);
    assert.equal(item.payer.address, item.deposit.from);
    assert.equal(item.depositAddress, item.deposit.to);
  }
  assert.deepEqual(orders.forwardSeconds, [42, 84]);
  assert.equal(orders.orders[15].forward!.hash, '9b5b0751210120e20964c66435945294b62f17340cc0ae80a5ff9602398a01c8');
});

test('with nothing from FixedFloat, every payout is shown as not known', () => {
  const orders = build();
  assert.deepEqual([orders.confirmed, orders.withCandidates, orders.unknown], [0, 0, 29]);
  assert.deepEqual(
    orders.targets.map((target) => [target.kind, target.orders.length, target.detail]),
    [
      ['unknown', 11, ['11 orders, 100,001.00 USDT in']],
      ['unknown', 4, ['4 orders, 21,481.00 USDT in']],
      ['unknown', 14, ['14 orders, 129,639.59 USDT in']],
    ],
  );
  assert.ok(orders.orders.every((item) => outcomeText(item) === 'Not known'));
  assert.ok(orders.searches.some((search) => search.network === 'TRON' && search.result === 'none'));
  assert.ok(orders.searches.some((search) => search.result === 'not-searched'));
  assert.deepEqual(orders.unmatched, []);
});

test("what FixedFloat reports replaces the question mark, and orders paid to one address meet there", () => {
  const data: FixedFloatData = {
    ...saved,
    records: [
      paidBtc(16, '0.0621'),
      paidBtc(17, '0.1101'),
      paidBtc(18, '0.11', 'address'),
      { deposit: order(19).deposit.hash!, status: 'refunded', payout: { coin: 'USDT', network: 'TRON', amount: '9990', address: order(19).payer.address! }, source: SOURCE },
      { deposit: order(20).deposit.hash!, status: 'held', source: SOURCE },
      { deposit: order(21).deposit.hash!, status: 'expired', source: SOURCE },
    ],
  };
  assert.deepEqual(validateFixedFloat(data, trace), []);
  const orders = build(data);
  assert.deepEqual([orders.confirmed, orders.withCandidates, orders.unknown], [6, 0, 23]);

  const paid = orders.targets.find((target) => target.kind === 'paid')!;
  assert.equal(paid.label, 'BTC to bc1qte…st00');
  assert.deepEqual(
    paid.orders.map((item) => item.n),
    [16, 17, 18],
  );
  assert.deepEqual(paid.detail, ['Bitcoin. 3 orders, 25,638.59 USDT in', '0.2822 BTC out']);
  assert.equal(paid.mine, true);
  assert.equal(outcomeText(orders.orders[16]), 'Paid 0.1101 BTC on Bitcoin');
  assert.equal(outcomeText(orders.orders[18]), 'Refunded');
  assert.equal(outcomeText(orders.orders[19]), 'Held by FixedFloat');
  assert.equal(outcomeText(orders.orders[20]), 'Order expired, deposit kept');
  assert.deepEqual(orders.targets.map((target) => target.kind).sort(), ['expired', 'held', 'paid', 'refunded', 'unknown', 'unknown', 'unknown']);
  // The rest of that batch is still unknown.
  assert.equal(orders.targets.find((target) => target.kind === 'unknown' && target.mine)!.orders.length, 8);
});

test('a candidate is kept apart from a finding, and a report from FixedFloat overrides it', () => {
  const eth = { coin: 'ETH', network: 'Ethereum', address: '0x000000000000000000000000000000000000dEaD' };
  const ltc = { coin: 'LTC', network: 'Litecoin', address: 'ltc1qtestonlytestonlytestonlytestonly000' };
  const data: FixedFloatData = {
    ...saved,
    candidates: [
      { deposits: [order(1).deposit.hash!, order(2).depositAddress], payout: eth, basis: 'Made-up reason A.' },
      { deposits: [order(2).deposit.hash!], payout: ltc, basis: 'Made-up reason B.' },
      { deposits: [order(16).deposit.hash!], payout: eth, basis: 'Made-up reason C.' },
    ],
    records: [paidBtc(16, '0.0621')],
  };
  assert.deepEqual(validateFixedFloat(data, trace), []);
  const orders = build(data);
  assert.deepEqual([orders.confirmed, orders.withCandidates, orders.unknown], [1, 2, 26]);
  assert.equal(outcomeText(orders.orders[0]), '1 candidate, not confirmed');
  assert.equal(outcomeText(orders.orders[1]), '2 candidates, not confirmed');
  assert.deepEqual(
    targetsOf(orders, orders.orders[1]).map((target) => target.label),
    ['Possible: ETH to 0x0000…dEaD', 'Possible: LTC to ltc1qt…y000'],
  );
  assert.equal(orders.orders[15].outcome.kind, 'record', 'the report wins over the candidate');
  assert.ok(!orders.targets.find((target) => target.kind === 'candidate')!.orders.includes(orders.orders[15]));
  assert.deepEqual(orders.targets.find((target) => target.kind === 'candidate')!.detail, ['Ethereum. Not confirmed', '2 orders, 10,702.00 USDT in']);
});

test('the file is checked before it is trusted', () => {
  const bad: FixedFloatData = {
    ...saved,
    forwards: [...saved.forwards.slice(1), { ...saved.forwards[0], time: '2026-11-01T00:00:00Z' }, { depositAddress: 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK', hash: 'f'.repeat(64), time: '2026-11-28T00:00:00Z' }],
    records: [
      { deposit: 'not-an-order', status: 'paid', payout: { coin: 'BTC', network: 'Bitcoin' }, source: SOURCE },
      { deposit: order(1).deposit.hash!, status: 'paid', source: SOURCE },
      { deposit: order(1).depositAddress, status: 'held', source: SOURCE },
      { deposit: order(2).deposit.hash!, status: 'sent' as never, payout: { coin: '', network: 'Bitcoin', amount: '1,5', address: '"><script>alert(1)</script>' }, source: ' ' },
    ],
    candidates: [{ deposits: [], payout: { coin: 'ETH', network: '' }, basis: '' }],
    searches: [...saved.searches, { network: 'Bitcoin', what: 'x', result: 'maybe' as never, detail: 'y' }],
  };
  const problems = validateFixedFloat(bad, trace).join('\n');
  for (const expected of [
    'is dated before its deposit',
    'not a deposit address in trace.json: TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK',
    'Record 1: "not-an-order" is not the deposit transaction or deposit address of any order',
    'Record 2: a paid order needs a payout',
    'Record 3: a second record for the order',
    'Record 4: unknown status "sent"',
    'Record 4: say where this came from',
    'Record 4: the payout needs a coin',
    'Record 4: the payout address has characters an address cannot have',
    'Record 4: bad payout amount 1,5',
    'Candidate 1: name at least one order',
    'Candidate 1: say why it is a candidate',
    'Candidate 1: the payout needs a network',
    'Unknown search result "maybe"',
  ]) {
    assert.ok(problems.includes(expected), `missing: ${expected}\n${problems}`);
  }
  assert.deepEqual(build(bad).unmatched, ['Record for not-an-order']);
  assert.ok(validateFixedFloat({ ...saved, hotWallet: 'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcg' }, trace)[0].startsWith('Bad hot wallet address'));
});

test('payout links go to the explorer for the right blockchain, and only for plain values', () => {
  assert.equal(payoutAddressUrl('Bitcoin', BTC), `https://mempool.space/address/${BTC}`);
  assert.equal(payoutAddressUrl('btc', BTC), `https://mempool.space/address/${BTC}`);
  assert.equal(payoutTxUrl('Ethereum', '0xabc123abc123'), 'https://etherscan.io/tx/0xabc123abc123');
  assert.equal(payoutAddressUrl(' ERC20 ', '0x000000000000000000000000000000000000dEaD'), 'https://etherscan.io/address/0x000000000000000000000000000000000000dEaD');
  assert.equal(payoutAddressUrl('TRON', 'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf'), 'https://tronscan.org/address/TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf/transactions');
  assert.equal(payoutAddressUrl('Litecoin', 'ltc1qtestonly000'), 'https://blockchair.com/litecoin/address/ltc1qtestonly000');
  assert.equal(payoutAddressUrl('BEP20', '0xabc123abc123'), 'https://bscscan.com/address/0xabc123abc123');
  // Monero has no public address pages, and an unknown chain gets no guess.
  assert.equal(payoutAddressUrl('Monero', '4TestOnlyTestOnly'), undefined);
  assert.equal(isPublicChain('XMR'), false);
  assert.equal(isPublicChain('Bitcoin'), true);
  assert.equal(explorerName('Some New Chain'), undefined);
  assert.equal(payoutAddressUrl('Some New Chain', 'abcdef123456'), undefined);
  // Nothing but plain characters reaches a link.
  assert.equal(payoutAddressUrl('Bitcoin', 'bc1q/../../evil'), undefined);
  assert.equal(payoutAddressUrl('Bitcoin', 'javascript:alert(1)'), undefined);
  assert.equal(payoutTxUrl('Bitcoin', 'abc?x=1#frag'), undefined);
});

test('the layout gives every order its own row and keeps end points apart', () => {
  const data: FixedFloatData = { ...saved, records: [paidBtc(16, '0.0621'), paidBtc(17, '0.1101'), { deposit: order(18).deposit.hash!, status: 'held', source: SOURCE }] };
  for (const orders of [build(), build(data)]) {
    const layout = layoutFixedFloat(orders);
    const rows = orders.orders.map((item) => layout.lanes.get(item.n)!);
    assert.equal(new Set(rows).size, 29);
    for (let index = 1; index < rows.length; index += 1) assert.ok(rows[index] - rows[index - 1] >= 24, 'rows are at least a line apart');
    assert.ok(rows[11] - rows[10] > 24 && rows[15] - rows[14] > 24, 'a gap between batches');
    const ends = orders.targets.map((target) => layout.targets.get(target.id)!).sort((a, b) => a - b);
    assert.equal(ends.length, orders.targets.length);
    for (let index = 1; index < ends.length; index += 1) assert.ok(ends[index] - ends[index - 1] >= 48, 'end points do not overlap');
    assert.ok(layout.band.top < rows[0] && layout.band.bottom > rows[28]);
    assert.ok(layout.height > Math.max(...rows, ...ends));
    assert.ok(layout.x.payer < layout.x.deposit && layout.x.deposit < layout.x.bandLeft && layout.x.bandRight < layout.x.target && layout.x.target < layout.width);
    assert.deepEqual(
      layout.payers.map((payer) => payer.batch.index),
      [0, 1, 2],
    );
  }
});

test('the orders that carry my funds are traced back to my own wallet', () => {
  const orders = build();
  const [poolA, poolA2, poolB] = orders.batches;
  assert.deepEqual([poolA.lead, poolA2.lead], [[], []]);
  assert.deepEqual(
    poolB.lead.map((stage) => [stage.wallet.label, stage.amount, stage.out.length, stage.out[0].time]),
    [
      ['My wallet', '11764.45', 1, '2026-11-28T00:01:03Z'],
      ['Collector (my funds)', '11965.595915', 1, '2026-11-28T16:19:33Z'],
      ['Pool B', '129638.59', 1, '2026-11-28T18:21:57Z'],
    ],
  );
  // Each wallet pays the next one, and the last pays the wallet that placed the orders. Every step has its transaction.
  const next = [...poolB.lead.slice(1).map((stage) => stage.wallet.id), poolB.payer.id];
  poolB.lead.forEach((stage, index) => {
    for (const transfer of stage.out) assert.deepEqual([transfer.from, transfer.to, Boolean(transfer.hash), transfer.path], [stage.wallet.id, next[index], true, 'mine']);
  });
  assert.equal(poolB.lead[0].wallet.id, facts.victim?.id);

  // On the graph they are stacked above the paying wallet, my wallet at the top, beside the rows of its own orders.
  const layout = layoutFixedFloat(orders);
  const [first, second, payer] = layout.payers;
  assert.deepEqual([first.lead, second.lead], [[], []]);
  assert.deepEqual(
    payer.lead.map((y) => payer.y - y),
    [156, 104, 52],
  );
  assert.ok(payer.lead[0] >= layout.lanes.get(poolB.orders[0].n)!);
});

test('a batch with few orders still has room for the path above it', () => {
  // Two of the fourteen orders that carry my funds, so their paying wallet has almost no rows beside it.
  const kept = new Set(facts.pathOrders.slice(0, 2).map((row) => row.id));
  const few: Trace = { ...trace, transfers: trace.transfers.filter((row) => !(row.tag === 'deposit' && row.path === 'mine' && row.show === 'timeline') || kept.has(row.id)) };
  const orders = buildFixedFloat(buildFacts(few, buildView(few, snapshot)), saved);
  const layout = layoutFixedFloat(orders);
  const [, above, payer] = layout.payers;
  assert.equal(payer.batch.orders.length, 2);
  assert.deepEqual(
    payer.lead.map((y) => payer.y - y),
    [156, 104, 52],
  );
  const rowsAbove = above.batch.orders.map((item) => layout.lanes.get(item.n)!);
  assert.ok(payer.lead[0] > rowsAbove[rowsAbove.length - 1] + 24, 'my wallet sits clear of the batch above');
  assert.ok(layout.band.bottom > payer.y && layout.height > payer.y);
});

test('the raw data file and the explanation carry what is known about the orders', () => {
  const plain = buildExport(trace, view, facts, build());
  assert.ok(plain.fixedFloat.orders.every((item) => /^[0-9a-f]{64}$/.test(item.forwardedHash ?? '') && item.afterFixedFloat === 'Not known'));
  assert.equal(plain.fixedFloat.orders[15].forwardedTime, '2026-11-28T18:26:39Z');
  assert.equal(plain.fixedFloat.payoutSearches.length, saved.searches.length);
  assert.deepEqual(plain.fixedFloat.reportedByFixedFloat, []);
  const markdown = exportMarkdown(plain);
  assert.ok(markdown.includes('Where payouts were looked for on the public record:'));
  assert.ok(!markdown.includes('Reported by FixedFloat, by order number:'));
  for (const forward of saved.forwards) assert.ok(markdown.includes(forward.hash));

  const text = explanationText(buildExplanation(facts, view.wallets, { fixedFloat: build() }), 'x');
  assert.match(text, /Each deposit was forwarded from its one-time address to that wallet 42 to 84 seconds after it arrived\./);
  assert.match(text, /The public TRON record was searched for payouts that match these orders and none was found\./);
  assert.match(text, /Nothing from FixedFloat's own records has been added to this trace yet\./);

  // Once FixedFloat has answered for an order.
  const answered = build({ ...saved, records: [paidBtc(16, '0.0621')], candidates: [{ deposits: [order(1).deposit.hash!], payout: { coin: 'ETH', network: 'Ethereum', address: '0x000000000000000000000000000000000000dEaD' }, basis: 'Made-up reason.' }] });
  const filled = buildExport(trace, view, facts, answered);
  assert.equal(filled.fixedFloat.orders[15].afterFixedFloat, 'Paid 0.0621 BTC on Bitcoin');
  assert.deepEqual(filled.fixedFloat.reportedByFixedFloat.map((row) => [row.order, row.status, row.payout?.address]), [[16, 'paid', BTC]]);
  assert.deepEqual(filled.fixedFloat.candidatePayouts.map((row) => [row.orders, row.payout.coin, row.basis]), [[[1], 'ETH', 'Made-up reason.']]);
  const filledMarkdown = exportMarkdown(filled);
  assert.ok(filledMarkdown.includes('Reported by FixedFloat, by order number:'));
  assert.ok(filledMarkdown.includes('Candidate payouts. These are leads to check. Nobody has confirmed them:'));
  assert.ok(filledMarkdown.includes(BTC));
  const after = explanationText(buildExplanation(facts, view.wallets, { fixedFloat: answered }), 'x');
  assert.match(after, /FixedFloat has reported on 1 of these 14 orders so far\./);
  assert.match(after, /FixedFloat has reported on 1 of the 29 orders so far\./);
});
