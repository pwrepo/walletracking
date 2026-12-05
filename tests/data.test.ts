import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isTronAddress } from '../lib/address';
import { buildGraph, buildView } from '../lib/model';
import type { Snapshot, Trace } from '../lib/types';
import { validateTrace } from '../lib/validate';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');

test('the saved trace is internally consistent', () => {
  assert.deepEqual(validateTrace(trace), []);
});

test('the validator catches a mistyped address and a dangling transfer', () => {
  const broken: Trace = {
    ...trace,
    wallets: [...trace.wallets, { id: 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATk', address: 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATk', label: 'typo', role: 'source' }],
    transfers: [...trace.transfers, { id: 'x', time: '2026-12-01T00:00:00Z', from: 'nobody', to: trace.wallets[0].id, amount: '1', token: 'USDT', tag: 'move' }],
  };
  const problems = validateTrace(broken);
  assert.ok(problems.some((problem) => problem.includes('Bad address checksum')));
  assert.ok(problems.some((problem) => problem.includes('unlisted wallet: nobody')));
});

test('every balance in the saved check belongs to a listed wallet', () => {
  const listed = new Set(trace.wallets.map((wallet) => wallet.address));
  for (const address of Object.keys(snapshot.balances)) {
    assert.ok(isTronAddress(address));
    assert.ok(listed.has(address), address);
  }
});

test('the view adds up the freeze total without the uncertain wallet', () => {
  const view = buildView(trace, snapshot);
  assert.equal(view.groupTotal, '162068.612689');
  assert.equal(view.uncertainTotal, '3000');
  assert.deepEqual(
    view.holders.map((wallet) => wallet.label),
    ['Bridge staging wallet', 'Collector', 'Recipient of 3,000 USDT'],
  );
  assert.deepEqual(view.fixedFloat, { total: '251121.59', orders: 29 });
  assert.equal(view.stolen, '11764.45');
  assert.equal(view.myWallet?.address, 'TFLpEY3KryHM5usENha5spEY2izpSqPjs2');
});

test('the graph draws every flow left to right and folds away one-time deposit addresses', () => {
  const view = buildView(trace, snapshot);
  const graph = buildGraph(view);
  const at = new Map(graph.nodes.map((node) => [node.wallet.id, node]));
  for (const edge of graph.edges) {
    if (edge.token === 'TRX') continue;
    assert.ok(at.get(edge.from)!.x < at.get(edge.to)!.x, `${view.wallets.get(edge.from)!.name} -> ${view.wallets.get(edge.to)!.name}`);
  }
  assert.ok(graph.nodes.every((node) => !node.wallet.hidden));
  assert.ok(graph.nodes.length > 60 && graph.nodes.length < 100);
});

test('movements found by a check show up as new, with unlabeled wallets', () => {
  const stranger = 'TY3mk1xNTpgW5MKLJo1P52Q2Xb7qMQ2qhc';
  const fresh = 'TBP2rNp6aZXJ7RUMqh21FpZGWXvyYUEfDL';
  const live: Snapshot = {
    ...snapshot,
    discovered: [
      { id: 'f'.repeat(64), hash: 'f'.repeat(64), time: '2026-12-05T01:00:00Z', from: 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S', to: 'TLZ6uZzsfN3UQSgxEA71wFRZeXRoty2xYT', amount: '8166.09355', token: 'USDT', tag: 'move', discovered: true },
      { ...trace.transfers[0], discovered: true },
    ],
  };
  const view = buildView(trace, live);
  assert.equal(view.discovered.length, 1, 'a transfer already in the trace is not new');
  assert.equal(view.wallets.get('TLZ6uZzsfN3UQSgxEA71wFRZeXRoty2xYT')?.role, 'unlabeled');
  assert.equal(view.wallets.get(stranger)?.role, 'source');
  assert.equal(view.wallets.get(fresh)?.role, 'service');
  const graph = buildGraph(view);
  assert.ok(graph.edges.some((edge) => edge.discovered && edge.to === 'TLZ6uZzsfN3UQSgxEA71wFRZeXRoty2xYT'));
});

test('problems from a check are grouped by wallet and stale figures are flagged', () => {
  const staging = 'TE2Vv7ZPN1Ka5jKvgLkvV3TfSKVb7dBH6P';
  const collector = 'TXKqAyMFuP7ccQpuSepNkqdApvrDdbwpg6';
  const limited = 'TronGrid is limiting requests from this server (HTTP 429).';
  const live: Snapshot = {
    ...snapshot,
    checkedAt: '2026-12-05T20:57:18Z',
    balances: { ...snapshot.balances, [staging]: { ...snapshot.balances[staging], asOf: '2026-12-05T20:02:00Z' } },
    errors: [
      { address: staging, what: 'balance', kind: 'rate-limit', message: limited },
      { address: staging, what: 'movements', kind: 'rate-limit', message: limited },
      { address: collector, what: 'movements', kind: 'out-of-time', message: 'The check ran out of time before this could be read.' },
    ],
  };
  const view = buildView(trace, live);
  assert.equal(view.watched, 4);
  assert.equal(view.usingApiKey, false);
  assert.deepEqual(
    view.problems.map((problem) => [problem.wallet.label, problem.balance, problem.movements, problem.messages.length, problem.kinds]),
    [
      ['Bridge staging wallet', true, true, 1, ['rate-limit']],
      ['Collector', false, true, 1, ['out-of-time']],
    ],
  );
  assert.deepEqual(view.staleHolders.map((wallet) => wallet.label), ['Bridge staging wallet']);
  assert.equal(view.groupTotal, '162068.612689', 'a stale figure still counts, and is flagged rather than dropped');

  // Results saved by the first version had no "what": treat them as nothing read.
  const old = buildView(trace, { ...snapshot, errors: [{ address: collector, message: 'TronGrid did not answer' }] });
  assert.deepEqual([old.problems[0].balance, old.problems[0].movements], [true, true]);
  assert.deepEqual(buildView(trace, snapshot).problems, []);
});
