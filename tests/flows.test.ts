import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildFlows, exactAmount, flowTotals } from '../lib/flows';
import type { WalletFlows } from '../lib/flows';
import { sumAmounts } from '../lib/format';
import { buildGraph, buildView } from '../lib/model';
import type { Snapshot, Trace, Transfer, Wallet } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');

/** What a tooltip lists for one direction: amount, token, the other wallet and how many transfers. */
function listed(flows: WalletFlows, direction: 'in' | 'out') {
  return flows[direction].map((flow) => [flow.edge.amount, flow.edge.token, flow.other, flow.edge.count]);
}

// A small made-up trace: a drain, a collector that pays a pool twice, a summed row with a rounded
// amount, a payer whose deposits are drawn as one line and listed singly, and a return that is not drawn.
const wallets: Wallet[] = [
  { id: 'fee', address: 'fee', label: 'Fee wallet', role: 'fee' },
  { id: 'victim', address: 'victim', label: 'My wallet', role: 'victim', mine: true },
  { id: 'collector', address: 'collector', label: 'Collector', role: 'collector', mine: true },
  { id: 'group:others', label: '3 other collectors', role: 'collector', members: ['a', 'b', 'c'] },
  { id: 'pool', address: 'pool', label: 'Pool', role: 'pool', mine: true },
  { id: 'payer', address: 'payer', label: 'Payer', role: 'relay', mine: true },
  { id: 'exchange', address: 'exchange', label: 'Exchange', role: 'service' },
  { id: 'deposit1', address: 'deposit1', label: 'One-time address', role: 'service', hidden: true },
  { id: 'deposit2', address: 'deposit2', label: 'One-time address', role: 'service', hidden: true },
];
const row = (id: string, from: string, to: string, amount: string, more: Partial<Transfer> = {}): Transfer => ({
  id,
  hash: id,
  time: `2026-11-28T00:00:${id.padStart(2, '0')}Z`,
  from,
  to,
  amount,
  token: 'USDT',
  tag: 'move',
  ...more,
});
const small: Trace = {
  meta: { title: 'Test', chain: 'TRON', token: { symbol: 'USDT', contract: 'x', decimals: 6 }, tracedTo: '2026-11-29T00:00:00Z' },
  wallets,
  transfers: [
    row('1', 'fee', 'victim', '0.6', { token: 'TRX', tag: 'fee-topup' }),
    row('2', 'victim', 'collector', '100.5', { tag: 'drain', path: 'mine' }),
    row('3', 'collector', 'pool', '60.25', { tag: 'sweep', path: 'mine' }),
    row('4', 'collector', 'pool', '40.25', { tag: 'sweep', path: 'mine' }),
    row('5', 'group:others', 'pool', '900', { hash: undefined, count: 3, approx: true, tag: 'sweep' }),
    row('6', 'pool', 'payer', '1000.5'),
    row('7', 'pool', 'payer', '2.5', { token: 'TRX' }),
    row('8', 'payer', 'exchange', '700', { hash: undefined, count: 2, show: 'graph', tag: 'deposit' }),
    row('9', 'payer', 'deposit1', '300', { show: 'timeline', tag: 'deposit' }),
    row('10', 'payer', 'deposit2', '400', { show: 'timeline', tag: 'deposit' }),
    row('11', 'payer', 'pool', '300.5', { show: 'timeline', tag: 'return' }),
  ],
};

function flowsOf(data: Trace, check: Snapshot) {
  const view = buildView(data, check);
  const graph = buildGraph(view);
  return { view, graph, flows: buildFlows(view, graph) };
}

test('a wallet lists every line in and out with its exact amount, largest first', () => {
  const { flows } = flowsOf(small, { checkedAt: '2026-11-29T00:00:00Z', balances: {}, discovered: [], errors: [] });
  const pool = flows.get('pool')!;

  // Two payments from the same collector are one line. The summed row keeps its count and its "about".
  assert.deepEqual(listed(pool, 'in'), [
    ['900', 'USDT', 'group:others', 3],
    ['100.5', 'USDT', 'collector', 2],
  ]);
  assert.deepEqual(
    pool.in.map((flow) => flow.approx),
    [true, false],
  );
  assert.deepEqual(pool.totalIn, [{ token: 'USDT', amount: '1000.5', count: 5, approx: true }]);

  // USDT before TRX, each with its own total.
  assert.deepEqual(listed(pool, 'out'), [
    ['1000.5', 'USDT', 'payer', 1],
    ['2.5', 'TRX', 'payer', 1],
  ]);
  assert.deepEqual(pool.totalOut, [
    { token: 'USDT', amount: '1000.5', count: 1, approx: false },
    { token: 'TRX', amount: '2.5', count: 1, approx: false },
  ]);

  const victim = flows.get('victim')!;
  assert.deepEqual(listed(victim, 'in'), [['0.6', 'TRX', 'fee', 1]]);
  assert.deepEqual(listed(victim, 'out'), [['100.5', 'USDT', 'collector', 1]]);
});

test('money the table lists but no line carries is reported, so the tooltip and the table agree', () => {
  const { flows } = flowsOf(small, { checkedAt: '2026-11-29T00:00:00Z', balances: {}, discovered: [], errors: [] });

  // The return to the pool is in the table of both wallets and is not drawn.
  assert.deepEqual(flows.get('pool')!.notDrawnIn, [{ token: 'USDT', amount: '300.5', count: 1, approx: false }]);
  assert.deepEqual(flows.get('payer')!.notDrawnOut, [{ token: 'USDT', amount: '300.5', count: 1, approx: false }]);

  // The two deposits listed singly are the summed line to the exchange, so they are not counted twice.
  assert.deepEqual(listed(flows.get('payer')!, 'out'), [['700', 'USDT', 'exchange', 2]]);
  assert.deepEqual(flows.get('payer')!.notDrawnIn, []);
  assert.deepEqual(flows.get('exchange')!.notDrawnIn, []);
  assert.deepEqual(flows.get('pool')!.notDrawnOut, []);

  // One-time addresses are folded away, so they have no entry of their own.
  assert.equal(flows.has('deposit1'), false);
});

test('amounts are written with every digit, and marked where the trace has a rounded figure', () => {
  assert.equal(exactAmount('117672.994085', 'USDT'), '117,672.994085 USDT');
  assert.equal(exactAmount('129638.59', 'USDT'), '129,638.59 USDT');
  assert.equal(exactAmount('172159.21', 'USDT', true), 'about 172,159.21 USDT');
  assert.equal(exactAmount('0.6', 'TRX'), '0.6 TRX');
});

test('Pool B shows what the four other collectors paid in, as its table does', () => {
  const { view, flows } = flowsOf(trace, snapshot);
  const id = (label: string) => trace.wallets.find((wallet) => wallet.label === label)!.id;
  const pool = flows.get(id('Pool B'))!;

  assert.deepEqual(listed(pool, 'in'), [
    ['117672.994085', 'USDT', id('4 other collectors (Pool B)'), 4],
    ['11965.595915', 'USDT', id('Collector (my funds)'), 1],
  ]);
  assert.deepEqual(pool.totalIn, [{ token: 'USDT', amount: '129638.59', count: 5, approx: false }]);
  assert.deepEqual(
    pool.out.map((flow) => [flow.edge.amount, flow.edge.token, view.wallets.get(flow.other)!.label]),
    [
      ['129638.59', 'USDT', 'FixedFloat payer (Pool B)'],
      ['2120.026953', 'TRX', 'Holding wallet'],
    ],
  );
  assert.deepEqual([pool.notDrawnIn, pool.notDrawnOut], [[], []]);

  // The same rows, in the same amounts, as the table under the graph lists for Pool B.
  const table = view.transfers.filter((transfer) => (transfer.from === id('Pool B') || transfer.to === id('Pool B')) && transfer.show !== 'graph');
  assert.deepEqual(table.map((transfer) => transfer.amount).sort(), [...pool.in, ...pool.out].map((flow) => flow.edge.amount).sort());
});

test('every hop on the path of my funds shows its exact amount', () => {
  const { view, flows } = flowsOf(trace, snapshot);
  const mine = [...flows].filter(([id]) => view.wallets.get(id)!.mine);
  const hops = mine.flatMap(([id, wallet]) => wallet.out.filter((flow) => flow.edge.mine).map((flow) => `${view.wallets.get(id)!.label} -> ${view.wallets.get(flow.other)!.label}: ${exactAmount(flow.edge.amount, flow.edge.token, flow.approx)}`));
  assert.deepEqual(hops, [
    'My wallet -> Collector (my funds): 11,764.45 USDT',
    'Collector (my funds) -> Pool B: 11,965.595915 USDT',
    'Pool B -> FixedFloat payer (Pool B): 129,638.59 USDT',
    'FixedFloat payer (Pool B) -> FixedFloat: 129,639.59 USDT',
  ]);
  // Nothing on that path is left to the table alone.
  for (const [id, wallet] of mine) assert.deepEqual([wallet.notDrawnIn, wallet.notDrawnOut], [[], []], view.wallets.get(id)!.label);
});

test('in the saved trace the lines and the table agree for every wallet, with thirteen rows not drawn', () => {
  const { view, graph, flows } = flowsOf(trace, snapshot);

  // Every line is listed once at each end, so nothing is dropped or counted twice.
  for (const token of ['USDT', 'USDD', 'TRX'] as const) {
    const drawn = sumAmounts(graph.edges.filter((edge) => edge.token === token).map((edge) => edge.amount), 18);
    for (const side of ['totalIn', 'totalOut'] as const) {
      const total = sumAmounts([...flows.values()].flatMap((wallet) => wallet[side].filter((item) => item.token === token).map((item) => item.amount)), 18);
      assert.equal(total, drawn, `${token} ${side}`);
    }
  }
  assert.equal(flows.size, graph.nodes.length);

  const notDrawn = [...flows].flatMap(([id, wallet]) => [
    ...wallet.notDrawnIn.map((extra) => `${view.wallets.get(id)!.name} in ${exactAmount(extra.amount, extra.token)} (${extra.count})`),
    ...wallet.notDrawnOut.map((extra) => `${view.wallets.get(id)!.name} out ${exactAmount(extra.amount, extra.token)} (${extra.count})`),
  ]);
  // A transfer between two wallets that are both drawn is reported at each end. The test payment of 1,000 USDT
  // and its return are reported once each, because the wallet that sent it has no line and so no node.
  // Two rows are kept off the graph on purpose. The bridge payout that filled payout wallet 1 would close a loop
  // through the bridge, and FixedFloat's ten payouts to the distributor of 2 Dec would move the path of my funds
  // off the first columns. The TRX that two wallets with other funds sent to the staking wallet on 13 Dec is
  // listed with it and not drawn, because it is not traced money.
  // Five more since 18 Dec. Two bridge payouts went to wallets whose funds crossed the bridge again (payout wallet 17
  // and a pass-through), so with the one above the bridge has three. A payee sent 1,463.57 USDT back to the wallet
  // that had paid it, which would run in a circle. And 9.297 USDT into the fee wallet and 3 USDT out of it would
  // pull the fee wallet out of its place above the first column.
  assert.deepEqual(notDrawn.sort(), [
    '9 other addresses out 1,463.57 USDT (1)',
    'Collector TXmNea…L6JE in 2.509347 USDT (1)',
    'Distributor (2 Dec) in 27,962.988 USDT (10)',
    'Fee wallet in 9.297 USDT (1)',
    'Fee wallet out 3 USDT (1)',
    'FixedFloat out 27,962.988 USDT (10)',
    'FixedFloat payer 2 (Pool A) out 78,519 USDT (1)',
    'Pass-through TGt5Y5…CbGa in 84,944.51 USDT (1)',
    'Pass-through TUUf87…N9ms in 84,641.335247 USDT (1)',
    'Payout wallet 17 in 99,970.002396 USDT (1)',
    'Pool A in 78,519 USDT (1)',
    'Recipient of 72,588.94 USDT in 1,000 USDT (1)',
    'Recipient of 72,588.94 USDT out 1,000 USDT (1)',
    'Recipient of 97,347.45 USDT in 1,463.57 USDT (1)',
    'Service payout wallet out 9.297 USDT (1)',
    'Staking wallet in 778,921.591706 TRX (2)',
    'TRX sweep wallet 2 in 3 USDT (1)',
    'USDT0 bridge out 269,555.847643 USDT (3)',
  ]);
  assert.equal(graph.nodes.some((node) => node.wallet.label === 'Test-payment sender'), false);
});

test('lines left over from a long list are added up exactly', () => {
  const { view, flows } = flowsOf(trace, snapshot);
  const fee = [...flows].find(([id]) => view.wallets.get(id)!.role === 'fee')![1];
  // 52 top-ups of 0.6 TRX, and the 340.266763 TRX it had left when it was emptied on 26 Dec.
  assert.equal(fee.out.length, 53);
  assert.deepEqual(fee.totalOut, [{ token: 'TRX', amount: '371.466763', count: 53, approx: false }]);
  assert.deepEqual(flowTotals(fee.out.slice(8)), [{ token: 'TRX', amount: '27', count: 45, approx: false }]);
});
