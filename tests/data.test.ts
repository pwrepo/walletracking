import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isTronAddress } from '../lib/address';
import { buildGraph, buildView, ROW_HEIGHT } from '../lib/model';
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

test('the validator catches a takeover that cannot be right', () => {
  const takeovers = trace.takeovers!;
  assert.equal(takeovers.length, 66);
  const [first] = takeovers;
  // An address that is not on the trace: the key holders are not wallets of it.
  const OUTSIDE = first.keyHolder;
  assert.ok(!trace.wallets.some((wallet) => wallet.address === OUTSIDE || wallet.members?.includes(OUTSIDE)));
  const withFirst = (change: Partial<typeof first>): Trace => ({ ...trace, takeovers: [{ ...first, ...change }, ...takeovers.slice(1)] });
  const caught = (broken: Trace, words: string) => {
    const problems = validateTrace(broken);
    assert.equal(problems.length, 1, `${words}: ${problems.join(' / ')}`);
    assert.ok(problems[0].includes(words), `${words}: ${problems[0]}`);
  };
  caught(withFirst({ wallet: OUTSIDE, keyHolder: first.wallet, fee: undefined }), 'is not a wallet in trace.json or a member of a group in it');
  caught(withFirst({ keyHolder: first.wallet }), 'holds its own key, so it was not taken over');
  caught(withFirst({ hash: 'abc' }), 'give the transaction that replaced the keys');
  caught(withFirst({ time: 'yesterday' }), 'bad time yesterday');
  caught(withFirst({ fee: { ...first.fee!, time: '2026-09-22T02:54:45Z' } }), 'the fee is dated after the keys were replaced');
  caught(withFirst({ fee: { ...first.fee!, from: OUTSIDE } }), 'which is not a wallet in trace.json');
  caught({ ...trace, takeovers: [...takeovers, first] }, `a second entry for ${first.wallet}`);

  // The fee of a takeover that is also a row of the trace must be that row.
  const onTrace = takeovers.find((item) => item.fee && trace.transfers.some((transfer) => transfer.hash === item.fee!.hash))!;
  const other = takeovers.find((item) => item !== onTrace && !item.fee)!;
  caught({ ...trace, takeovers: takeovers.map((item) => (item === other ? { ...item, fee: { ...onTrace.fee!, time: item.time } } : item)) }, 'is in trace.json as a transfer between other wallets');

  // A group is taken over as a whole or not at all, or a drain out of it could not be counted.
  const group = trace.wallets.find((wallet) => wallet.id === 'group:x9s4va-drained')!;
  caught({ ...trace, takeovers: takeovers.filter((item) => item.wallet !== group.members![0]) }, 'group:x9s4va-drained mixes 14 taken-over wallets with 1 that was not. Split it into two groups');

  // A wallet Tether has frozen is kept off the list for a freeze request.
  const frozen = trace.wallets.find((wallet) => wallet.frozen)!;
  assert.deepEqual([frozen.address, frozen.frozen, frozen.watch], ['TMdrWmSDXFuVujjHMHGXiYsJizVU5a77aN', { since: '2025-11-20T19:28:51Z', hash: '125a1821f90625f711416dc2e0ae3a431f4adf06d07a65aa62c6c4fa79641d62', usdt: '72932.798734', readAt: '2027-01-02T01:38:09Z' }, undefined]);
  caught({ ...trace, wallets: trace.wallets.map((wallet) => (wallet === frozen ? { ...wallet, watch: true } : wallet)) }, 'is marked "frozen" and "watch"');
  caught({ ...trace, wallets: trace.wallets.map((wallet) => (wallet === frozen ? { ...wallet, frozen: { ...frozen.frozen!, usdt: '1.2345678' } } : wallet)) }, 'Bad "frozen.usdt"');
});

test('every balance in the saved check belongs to a listed wallet', () => {
  const listed = new Set(trace.wallets.map((wallet) => wallet.address));
  for (const address of Object.keys(snapshot.balances)) {
    assert.ok(isTronAddress(address));
    assert.ok(listed.has(address), address);
  }
});

test('the view carries the takeovers of each wallet and the wallets Tether has frozen', () => {
  const view = buildView(trace, snapshot);
  const FROZEN = 'TMdrWmSDXFuVujjHMHGXiYsJizVU5a77aN';
  // A wallet of its own has its one key change.
  assert.deepEqual(
    view.wallets.get('TJf2KiDiTo9nNQNjc7JUWKxZHQ4aA4G3JP')!.takeovers?.map((item) => [item.keyHolder, item.time, item.fee?.from]),
    [['TNzBaayrZuCoKuB6sHwjTd9LHJeykKpYwd', '2026-12-17T17:27:45Z', 'TCwy7pvVQxU4JzNnLy3pd5EcpjCKsDvt5b']],
  );
  // A group has one for each member, oldest first.
  const group = view.wallets.get('group:x9s4va-drained')!;
  assert.equal(group.takeovers?.length, 15);
  assert.deepEqual([...group.takeovers!.map((item) => item.wallet)].sort(), [...group.members!].sort());
  assert.deepEqual(group.takeovers!.map((item) => item.time), [...group.takeovers!.map((item) => item.time)].sort());
  // 66 takeovers on ten wallets and six groups. My wallet and the wallets the group runs are not among them.
  const taken = [...view.wallets.values()].filter((wallet) => wallet.takeovers);
  assert.deepEqual([taken.length, taken.reduce((count, wallet) => count + wallet.takeovers!.length, 0)], [16, trace.takeovers!.length]);
  assert.equal(view.myWallet?.takeovers, undefined);
  assert.ok(taken.every((wallet) => wallet.role === 'victim' || wallet.role === 'source'));

  // The frozen wallet is listed apart: it is not a holder and adds nothing to the freeze total.
  assert.deepEqual(view.frozen.map((wallet) => [wallet.id, wallet.frozen?.since, wallet.takeovers?.[0].time]), [[FROZEN, '2025-11-20T19:28:51Z', '2026-12-19T12:12:30Z']]);
  assert.equal(view.frozenTotal, '72932.798734');
  assert.ok(!view.holders.some((wallet) => wallet.id === FROZEN));
  const plain = buildView({ ...trace, takeovers: undefined, wallets: trace.wallets.map((wallet) => ({ ...wallet, frozen: undefined })) }, snapshot);
  assert.deepEqual([plain.frozen, plain.frozenTotal, [...plain.wallets.values()].filter((wallet) => wallet.takeovers).length], [[], '0', 0]);
  assert.equal(plain.groupTotal, view.groupTotal);
});

test('the view adds up the freeze total without the uncertain wallet', () => {
  const view = buildView(trace, snapshot);
  assert.equal(view.groupTotal, '37402.624726');
  assert.equal(view.uncertainTotal, '11553.669192');
  assert.deepEqual(
    view.holders.map((wallet) => [wallet.label, Boolean(wallet.uncertain)]),
    [
      ['Consolidation wallet 4', false],
      ['Recipient of 97,347.45 USDT', true],
      ['Pool AB', false],
      ['Collector', false],
      ['Pool AA', false],
      ['Pool Z', false],
      ['Recipient of 2,000 USDT', true],
      ['Recipient of 195,082.19 USDT', true],
      ['Collector', false],
      ['TRX sweep wallet 2', false],
    ],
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
    if (edge.fees) continue;
    assert.ok(at.get(edge.from)!.x < at.get(edge.to)!.x, `${view.wallets.get(edge.from)!.name} -> ${view.wallets.get(edge.to)!.name}`);
  }
  assert.ok(graph.nodes.every((node) => !node.wallet.hidden));
  assert.ok(graph.nodes.length > 300 && graph.nodes.length < 400, String(graph.nodes.length));
  // The payouts in pieces are drawn as one node for each batch, not one for each of the 876 one-time addresses.
  const batches = graph.nodes.filter((node) => node.wallet.label.endsWith('one-time addresses'));
  assert.deepEqual(batches.map((node) => node.wallet.members?.length).sort((a, b) => (a ?? 0) - (b ?? 0)), [3, 3, 4, 4, 6, 7, 10, 11, 11, 14, 15, 18, 21, 22, 25, 25, 26, 27, 27, 28, 31, 31, 31, 32, 32, 33, 34, 37, 38, 44, 72, 154]);
});

test('TRX bought with traced USDT is drawn with the money flows, and TRX sent for fees stays behind the switch', () => {
  const view = buildView(trace, snapshot);
  const graph = buildGraph(view);
  const at = new Map(graph.nodes.map((node) => [node.wallet.id, node]));
  const CONVERTER = 'TD5hCxZFCGBtEeMqnkAoUMFYWzvb4e2oKP';
  const THROUGH = 'TDMMULN8e7dSGQEhcsCa25Pnd13NgRgDE3';
  const STAKING = 'TREr3S65BRXbRxsJu5mPpjVCfNPPPPPPPP';

  // The bridge return of 13 Dec was swapped for TRX, which went on to a staking wallet. Those two lines are money on the move.
  const proceeds = graph.edges.filter((edge) => edge.token === 'TRX' && !edge.fees);
  assert.deepEqual(
    proceeds.map((edge) => [edge.from, edge.to, edge.amount]),
    [
      [CONVERTER, THROUGH, '428574.941329'],
      [THROUGH, STAKING, '428574.941334'],
    ],
  );
  // So the wallets they reach are laid out with the others, one column after the other, and are drawn without the switch.
  assert.deepEqual([CONVERTER, THROUGH, STAKING].map((id) => [at.get(id)!.wallet.label, at.get(id)!.trxOnly]), [['TRX converter', false], ['TRX pass-through', false], ['Staking wallet', false]]);
  const first = at.get(CONVERTER)!.rank;
  assert.deepEqual([THROUGH, STAKING].map((id) => at.get(id)!.rank), [first + 1, first + 2]);

  // Every other TRX line pays fees, activates a wallet or sweeps up what was left. No USDT or USDD line is ever one of those.
  const fees = graph.edges.filter((edge) => edge.fees);
  assert.equal(fees.length, 70);
  assert.ok(fees.every((edge) => edge.token === 'TRX' && edge.transfers.every((transfer) => !transfer.proceeds)));
  assert.equal(fees.length + proceeds.length, graph.edges.filter((edge) => edge.token === 'TRX').length);
  // A wallet that only such lines reach is left out until they are switched on.
  assert.deepEqual(
    graph.nodes.filter((node) => node.trxOnly).map((node) => node.wallet.label).sort(),
    ['Collector', 'Drained wallet', 'Drained wallet', 'Energy wallet', 'TRX pass-through', 'TRX pass-through', 'TRX sweep wallet', 'Taken-over wallet, frozen by Tether', 'Takeover fee wallet'],
  );
  // TRX is another unit, so the scale for line widths is still the largest USDT or USDD line.
  assert.equal(graph.maxAmount, 688122.517986);

  // Without the mark the same two rows are fee lines, and the wallets they reach are drawn only with the switch.
  const unmarked: Trace = { ...trace, transfers: trace.transfers.map((transfer) => ({ ...transfer, proceeds: undefined })) };
  const plain = buildGraph(buildView(unmarked, snapshot));
  assert.equal(plain.edges.filter((edge) => edge.fees).length, 72);
  assert.deepEqual([THROUGH, STAKING].map((id) => plain.nodes.find((node) => node.wallet.id === id)!.trxOnly), [true, true]);

  // The mark only means something on a TRX row that is not a fee top-up, and the data check says so.
  const usdt = trace.transfers.find((transfer) => transfer.token === 'USDT')!;
  const topUp = trace.transfers.find((transfer) => transfer.tag === 'fee-topup')!;
  const wrong: Trace = { ...trace, transfers: trace.transfers.map((transfer) => (transfer === usdt || transfer === topUp ? { ...transfer, proceeds: true } : transfer)) };
  const problems = validateTrace(wrong);
  assert.equal(problems.length, 2);
  for (const id of [usdt.id, topUp.id]) assert.ok(problems.some((problem) => problem.startsWith(`Transfer ${id} is marked "proceeds"`)), id);
});

test('the path of my funds runs along the top row of the graph', () => {
  const graph = buildGraph(buildView(trace, snapshot));
  const path = ['My wallet', 'Collector (my funds)', 'Pool B', 'FixedFloat payer (Pool B)', 'FixedFloat'];
  const on = path.map((label) => graph.nodes.filter((node) => node.wallet.label === label));
  assert.deepEqual(on.map((found) => found.length), [1, 1, 1, 1, 1]);
  const row = on[0][0].y;
  assert.deepEqual(on.map(([node]) => node.y), [row, row, row, row, row]);
  assert.deepEqual(on.map(([node]) => node.rank), [0, 1, 2, 3, 4], 'one column after the other');
  // Only the fee wallet, which is slotted in above the first column, sits higher. Nothing else is on that row.
  for (const node of graph.nodes) {
    if (path.includes(node.wallet.label)) continue;
    if (node.wallet.role === 'fee') assert.ok(node.y < row);
    else assert.ok(node.y >= row + ROW_HEIGHT, node.wallet.name);
  }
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
  // Consolidation wallet 4 and Pool AB: two wallets of the group that the saved check reads.
  const holder = 'TGCeTKFwaJrqFiwMtwxULvUzSoop4uzRiP';
  const other = 'TKmyHFYBRRkx8MZYgZgjvaNRp3YPHNmDF5';
  const limited = 'TronGrid is limiting requests from this server (HTTP 429).';
  const live: Snapshot = {
    ...snapshot,
    checkedAt: '2027-01-01T22:40:18Z',
    balances: { ...snapshot.balances, [holder]: { ...snapshot.balances[holder], asOf: '2027-01-01T21:59:56Z' } },
    errors: [
      { address: holder, what: 'balance', kind: 'rate-limit', message: limited },
      { address: holder, what: 'movements', kind: 'rate-limit', message: limited },
      { address: other, what: 'movements', kind: 'out-of-time', message: 'The check ran out of time before this could be read.' },
    ],
  };
  const view = buildView(trace, live);
  assert.equal(view.watched, 13);
  assert.equal(view.usingApiKey, false);
  assert.deepEqual(
    view.problems.map((problem) => [problem.wallet.label, problem.balance, problem.movements, problem.messages.length, problem.kinds]),
    [
      ['Consolidation wallet 4', true, true, 1, ['rate-limit']],
      ['Pool AB', false, true, 1, ['out-of-time']],
    ],
  );
  assert.deepEqual(view.staleHolders.map((wallet) => wallet.label), ['Consolidation wallet 4']);
  assert.equal(view.groupTotal, '37402.624726', 'a stale figure still counts, and is flagged rather than dropped');

  // Results saved by the first version had no "what": treat them as nothing read.
  const old = buildView(trace, { ...snapshot, errors: [{ address: other, message: 'TronGrid did not answer' }] });
  assert.deepEqual([old.problems[0].balance, old.problems[0].movements], [true, true]);
  assert.deepEqual(buildView(trace, snapshot).problems, []);
});

test('the saved trace marks the energy wallet for the check, and the validator catches a mark that does nothing', () => {
  const lenders = trace.wallets.filter((wallet) => wallet.lendsEnergy);
  assert.deepEqual(lenders.map((wallet) => [wallet.label, wallet.watch]), [['Energy wallet', true]]);

  const unwatched: Trace = { ...trace, wallets: trace.wallets.map((wallet) => (wallet.lendsEnergy ? { ...wallet, watch: undefined } : wallet)) };
  assert.deepEqual(validateTrace(unwatched), [
    'TUi5qPcjDuqbmwfunMbzwkpLNhaqRpqcJg is marked "lendsEnergy" but not "watch", so no check reads the energy it delegates. Add "watch": true or remove "lendsEnergy"',
  ]);
  const group: Trace = { ...trace, wallets: [...trace.wallets, { id: 'group:lenders', label: 'Lenders', role: 'relay', watch: true, lendsEnergy: true }] };
  assert.deepEqual(validateTrace(group), ['Only a wallet with an address can be marked "lendsEnergy": group:lenders']);
});

test('delegations a check left unread are shown as a limit of the check, not as a wallet it failed to read', () => {
  const energy = 'TUi5qPcjDuqbmwfunMbzwkpLNhaqRpqcJg';
  const left = 'One check looks into at most 10 wallets, the ones lent energy most recently. 58 earlier delegations were left unread, made between 13 Dec 2026, 04:14:54 UTC and 13 Dec 2026, 04:41:03 UTC.';
  const capped = buildView(trace, { ...snapshot, errors: [{ address: energy, what: 'movements', kind: 'cap', message: left }] });
  assert.deepEqual(
    capped.problems.map((problem) => [problem.wallet.label, problem.balance, problem.movements, problem.messages, problem.kinds]),
    [['Energy wallet', false, false, [left], ['cap']]],
  );

  // A read that failed in the same check still counts as movements not checked.
  const failed = buildView(trace, { ...snapshot, errors: [{ address: energy, what: 'movements', kind: 'rate-limit', message: 'TronGrid is limiting requests (HTTP 429).' }, { address: energy, what: 'movements', kind: 'cap', message: left }] });
  assert.deepEqual([failed.problems[0].balance, failed.problems[0].movements, failed.problems[0].kinds], [false, true, ['rate-limit', 'cap']]);
});
