import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressFromBytes } from '../lib/address';
import { ENERGY_MAX_LOOKUPS, refreshTrace } from '../lib/refresh';
import type { AccountInfo, EnergyDelegation, TokenTransfer, TransferQuery, TronReader, TrxTransfer } from '../lib/tron';
import type { Snapshot, Trace } from '../lib/types';

const FEE = 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK';
const POOL = 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S';
const QUIET = 'TXY34okj1wMbtFKAhrW6YwxZzBfPAavt5h';
const VICTIM = 'TGMobqQoqjkTDRmjZrnsuZYLmjVwuFtC2U';
const COLLECTOR = 'TTNENNdPbBZa5mn8W9RVSNzcZ3GeKws4py';
const NEXT = 'TPEhvo3YuSwzNdynMXn4UJ1PKu5n7svbNP';
const T0 = Date.parse('2026-12-04T16:24:15Z');
const hash = (n: number) => n.toString(16).padStart(64, '0');

const trace: Trace = {
  meta: { title: 'test', chain: 'TRON', token: { symbol: 'USDT', contract: 'x', decimals: 6 }, tracedTo: '2026-12-04T19:00:00Z' },
  wallets: [
    { id: FEE, address: FEE, label: 'Fee wallet', role: 'fee', watch: true },
    { id: POOL, address: POOL, label: 'Pool', role: 'pool', watch: true },
    { id: QUIET, address: QUIET, label: 'Recipient', role: 'relay', watch: true },
    { id: COLLECTOR, address: COLLECTOR, label: 'Collector', role: 'collector' },
  ],
  transfers: [
    { id: hash(1), hash: hash(1), time: '2026-12-04T16:24:12Z', from: FEE, to: COLLECTOR, amount: '0.6', token: 'TRX', tag: 'fee-topup' },
    { id: hash(2), hash: hash(2), time: '2026-12-04T16:24:24Z', from: COLLECTOR, to: POOL, amount: '499.41', token: 'USDT', tag: 'sweep' },
  ],
};

interface Chain {
  accounts: Record<string, AccountInfo | null>;
  usdt: TokenTransfer[];
  trx: TrxTransfer[];
  /** Energy one wallet lent another. */
  energy?: EnergyDelegation[];
  fail?: string;
}

function reader(chain: Chain) {
  const asked: { kind: string; address: string; query?: TransferQuery }[] = [];
  const inWindow = (timestamp: number, query: TransferQuery = {}) => timestamp >= (query.since ?? 0) && timestamp <= (query.until ?? Infinity);
  const side = (from: string, to: string, address: string, query: TransferQuery = {}) =>
    query.direction === 'out' ? from === address : query.direction === 'in' ? to === address : from === address || to === address;
  const api: TronReader = {
    async getAccount(address) {
      asked.push({ kind: 'account', address });
      if (chain.fail === address) throw new Error('TronGrid did not answer');
      return chain.accounts[address] ?? null;
    },
    async getUsdtTransfers(address, query) {
      asked.push({ kind: 'usdt', address, query });
      return chain.usdt.filter((t) => side(t.from, t.to, address, query) && inWindow(t.timestamp, query));
    },
    async getTrxTransfers(address, query) {
      asked.push({ kind: 'trx', address, query });
      return chain.trx.filter((t) => side(t.from, t.to, address, query) && inWindow(t.timestamp, query));
    },
    async getEnergyDelegations(address, query = {}) {
      asked.push({ kind: 'energy', address, query });
      const made = (chain.energy ?? []).filter((d) => d.from === address && inWindow(d.timestamp, query)).sort((a, b) => b.timestamp - a.timestamp);
      // Like the real list, it stops at `max` and says how far back it got.
      const max = query.max ?? 200;
      return made.length > max ? { delegations: made.slice(0, max), unreadUpTo: made[max - 1].timestamp } : { delegations: made };
    },
  };
  return { api, asked };
}

const usdt = (n: number, timestamp: number, from: string, to: string, raw: bigint): TokenTransfer => ({
  hash: hash(n),
  timestamp,
  from,
  to,
  raw,
  symbol: 'USDT',
  decimals: 6,
  contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
});

const quietChain = (): Chain => ({
  accounts: { [FEE]: { usdtRaw: 0n, trxRaw: 5_000_000n }, [POOL]: { usdtRaw: 499_410_000n, trxRaw: 1_000_000n } },
  usdt: [usdt(2, T0 + 9000, COLLECTOR, POOL, 499_410_000n), usdt(90, T0 - 500_000, FEE, QUIET, 3_000_000_000n)],
  trx: [{ hash: hash(1), timestamp: T0 - 3000, from: FEE, to: COLLECTOR, raw: 600_000n }],
});

test('reports balances and finds nothing new when the chain matches the saved trace', async () => {
  const { api } = reader(quietChain());
  const snapshot = await refreshTrace(trace, null, api, new Date('2026-12-04T20:00:00.123Z'));
  assert.equal(snapshot.checkedAt, '2026-12-04T20:00:00Z');
  assert.deepEqual(snapshot.balances[POOL], { usdt: '499.41', trx: '1', source: 'account' });
  assert.deepEqual(snapshot.discovered, []);
  assert.deepEqual(snapshot.errors, []);
});

test('adds up transfer history for a wallet that is not activated', async () => {
  const { api } = reader(quietChain());
  const snapshot = await refreshTrace(trace, null, api);
  assert.deepEqual(snapshot.balances[QUIET], { usdt: '3000', trx: '0', source: 'transfers' });
});

test('finds a pool being emptied', async () => {
  const chain = quietChain();
  chain.accounts[POOL] = { usdtRaw: 0n, trxRaw: 400_000n };
  chain.usdt.push(usdt(3, T0 + 3_600_000, POOL, NEXT, 499_410_000n));
  const snapshot = await refreshTrace(trace, null, reader(chain).api);
  assert.equal(snapshot.balances[POOL].usdt, '0');
  assert.deepEqual(snapshot.discovered, [
    { id: hash(3), hash: hash(3), time: '2026-12-04T17:24:15Z', from: POOL, to: NEXT, amount: '499.41', token: 'USDT', tag: 'move', discovered: true },
  ]);
});

test('finds a new fee-wallet top-up and the drain that follows it', async () => {
  const chain = quietChain();
  const topUpAt = T0 + 7_200_000;
  chain.trx.push({ hash: hash(4), timestamp: topUpAt, from: FEE, to: VICTIM, raw: 600_000n });
  chain.trx.push({ hash: hash(5), timestamp: topUpAt + 60_000, from: FEE, to: NEXT, raw: 900_000_000n }); // too large to be a top-up
  chain.usdt.push(usdt(6, topUpAt + 15_000, VICTIM, COLLECTOR, 1_250_500_000n));
  chain.usdt.push(usdt(7, topUpAt + 900_000, VICTIM, NEXT, 1_000_000n)); // outside the drain window
  const { api, asked } = reader(chain);
  const snapshot = await refreshTrace(trace, null, api);
  assert.deepEqual(
    snapshot.discovered.map((t) => [t.tag, t.token, t.amount, t.from, t.to]),
    [
      ['fee-topup', 'TRX', '0.6', FEE, VICTIM],
      ['drain', 'USDT', '1250.5', VICTIM, COLLECTOR],
    ],
  );
  assert.match(snapshot.discovered[1].note ?? '', /15 seconds after/);
  // It looks for the drain only around the new top-up, not around the one already saved.
  assert.deepEqual(asked.filter((call) => call.kind === 'usdt' && call.query?.until).map((call) => call.address), [VICTIM]);
});

test('keeps earlier finds until they are added to the trace, without repeating them', async () => {
  const chain = quietChain();
  chain.usdt.push(usdt(3, T0 + 3_600_000, POOL, NEXT, 499_410_000n));
  const first = await refreshTrace(trace, null, reader(chain).api);
  const second = await refreshTrace(trace, first, reader(chain).api);
  assert.equal(second.discovered.length, 1);

  const promoted: Trace = { ...trace, transfers: [...trace.transfers, { ...first.discovered[0], discovered: undefined }] };
  const third = await refreshTrace(promoted, second, reader(chain).api);
  assert.deepEqual(third.discovered, []);
});

test('one wallet failing does not lose the others, and keeps its last good figure with its date', async () => {
  const chain = quietChain();
  chain.fail = POOL;
  const previous: Snapshot = { checkedAt: '2026-12-04T19:11:00Z', balances: { [POOL]: { usdt: '499.41', trx: '1', source: 'account' } }, discovered: [], errors: [] };
  const snapshot = await refreshTrace(trace, previous, reader(chain).api, new Date('2026-12-04T21:00:00Z'));
  assert.deepEqual(snapshot.errors, [{ address: POOL, what: 'balance', message: 'TronGrid did not answer' }]);
  assert.deepEqual(snapshot.balances[POOL], { usdt: '499.41', trx: '1', source: 'account', asOf: '2026-12-04T19:11:00Z' });
  assert.equal(snapshot.balances[FEE].trx, '5');
  assert.equal(snapshot.balances[FEE].asOf, undefined, 'a figure read in this check carries no earlier date');
  assert.equal(snapshot.balances[QUIET].usdt, '3000');

  // Failing again keeps the date of the last real read, not of the failed check in between.
  const again = await refreshTrace(trace, snapshot, reader(chain).api, new Date('2026-12-04T22:00:00Z'));
  assert.equal(again.balances[POOL].asOf, '2026-12-04T19:11:00Z');

  // Once it can be read again the date goes away.
  chain.fail = undefined;
  const recovered = await refreshTrace(trace, again, reader(chain).api);
  assert.deepEqual(recovered.balances[POOL], { usdt: '499.41', trx: '1', source: 'account' });
  assert.deepEqual(recovered.errors, []);
});

test('every balance is read before any search for movements', async () => {
  const { api, asked } = reader(quietChain());
  await refreshTrace(trace, null, api);
  const lastBalanceRead = asked.findLastIndex((call) => call.kind === 'account');
  const firstMovementSearch = asked.findIndex((call) => call.query?.direction === 'out');
  assert.ok(lastBalanceRead < firstMovementSearch);
  // The fee wallet is searched first: a new top-up is the earliest sign of a new drain.
  assert.deepEqual([asked[firstMovementSearch].kind, asked[firstMovementSearch].address], ['trx', FEE]);
});

test('when the source refuses part-way through, balances already read stay fresh', async () => {
  const chain = quietChain();
  const { api } = reader(chain);
  const refuse = Object.assign(new Error('TronGrid is limiting requests from this server (HTTP 429).'), { kind: 'rate-limit' });
  const limitedApi = { ...api, getTrxTransfers: async () => Promise.reject(refuse), getUsdtTransfers: async (address: string, query?: TransferQuery) => (query?.direction === 'out' ? Promise.reject(refuse) : api.getUsdtTransfers(address, query)) };
  const snapshot = await refreshTrace(trace, null, limitedApi, new Date('2026-12-04T21:00:00Z'));
  assert.deepEqual(
    snapshot.errors.map((error) => [error.address, error.what, error.kind]),
    [
      [FEE, 'movements', 'rate-limit'],
      [POOL, 'movements', 'rate-limit'],
      [QUIET, 'movements', 'rate-limit'],
    ],
  );
  assert.deepEqual(snapshot.balances[POOL], { usdt: '499.41', trx: '1', source: 'account' });
  assert.equal(snapshot.balances[QUIET].usdt, '3000');
});

test('only wallets marked watch are read', async () => {
  const { api, asked } = reader(quietChain());
  await refreshTrace(trace, null, api);
  assert.deepEqual([...new Set(asked.filter((call) => call.kind === 'account').map((call) => call.address))], [FEE, POOL, QUIET]);
});

// Energy. Since 6 Dec 2026 most transfers are paid for by a wallet that lends energy to the sender seconds before, with no TRX sent.
const ENERGY = 'TUi5qPcjDuqbmwfunMbzwkpLNhaqRpqcJg';
const energyTrace: Trace = { ...trace, wallets: [...trace.wallets, { id: ENERGY, address: ENERGY, label: 'Energy wallet', role: 'relay', watch: true, lendsEnergy: true }] };
const TRACED_TO = Date.parse(trace.meta.tracedTo);
/** Half an hour after the trace was last followed by hand. */
const LATER = Date.parse('2026-12-04T19:30:00Z');
const NOW = new Date('2026-12-04T21:00:00Z');
const delegation = (n: number, timestamp: number, to: string): EnergyDelegation => ({ hash: hash(n), timestamp, from: ENERGY, to, raw: 13_959_000_000n });
const energyChain = (): Chain => {
  const chain = quietChain();
  chain.accounts[ENERGY] = { usdtRaw: 0n, trxRaw: 1_461_727_735n };
  return chain;
};
/** The lookups: searches for USDT a wallet sent within a window, after a top-up or a delegation. */
const lookups = (asked: { kind: string; address: string; query?: TransferQuery }[]) => asked.filter((call) => call.query?.until !== undefined);

test('finds USDT moved right after the energy wallet delegated energy', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM), delegation(19, T0, NEXT)]; // the second was made before the trace ends
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n));
  chain.usdt.push(usdt(22, LATER + 600_000, VICTIM, NEXT, 1_000_000n)); // ten minutes later: not this pattern
  chain.usdt.push(usdt(23, T0 + 6000, NEXT, COLLECTOR, 5_000_000n));
  const { api, asked } = reader(chain);
  const snapshot = await refreshTrace(energyTrace, null, api, NOW);
  assert.deepEqual(snapshot.discovered, [
    {
      id: hash(21),
      hash: hash(21),
      time: '2026-12-04T19:30:09Z',
      from: VICTIM,
      to: COLLECTOR,
      amount: '1250.5',
      token: 'USDT',
      tag: 'move',
      discovered: true,
      note: 'Moved 9 seconds after the energy wallet delegated energy.',
    },
  ]);
  assert.deepEqual(snapshot.errors, []);

  // It asks for what was delegated after the trace was last followed by hand, then looks at the three minutes after the delegation.
  assert.deepEqual(asked.slice(-2), [
    { kind: 'energy', address: ENERGY, query: { since: TRACED_TO + 1, max: 200 } },
    { kind: 'usdt', address: VICTIM, query: { direction: 'out', since: LATER, until: LATER + 180_000, max: 20 } },
  ]);
  assert.equal(asked.filter((call) => call.kind === 'energy').length, 1, 'the delegations are read once, after everything else');

  // What it found is a movement to review. No balance is read for the wallets in it, so nothing joins the freeze totals.
  assert.deepEqual(Object.keys(snapshot.balances), [FEE, POOL, QUIET, ENERGY]);
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:30:00Z' } });
});

test('only a watched wallet marked lendsEnergy has its delegations read', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM)];
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n));
  const unmarked: Trace = { ...trace, wallets: [...trace.wallets, { id: ENERGY, address: ENERGY, label: 'Energy wallet', role: 'relay', watch: true }] };
  const unwatched: Trace = { ...trace, wallets: [...trace.wallets, { id: ENERGY, address: ENERGY, label: 'Energy wallet', role: 'relay', lendsEnergy: true }] };
  for (const other of [trace, unmarked, unwatched]) {
    const { api, asked } = reader(chain);
    const snapshot = await refreshTrace(other, null, api, NOW);
    assert.deepEqual(asked.filter((call) => call.kind === 'energy'), []);
    assert.deepEqual(snapshot.discovered, []);
    assert.equal('energy' in snapshot, false);
  }
});

test('does not look into a delegation the saved trace already explains', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM), delegation(24, LATER + 60_000, POOL)];
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n));
  const saved: Trace = {
    ...energyTrace,
    transfers: [...energyTrace.transfers, { id: hash(21), hash: hash(21), time: '2026-12-04T19:30:09Z', from: VICTIM, to: COLLECTOR, amount: '1250.5', token: 'USDT', tag: 'drain' }],
  };
  const { api, asked } = reader(chain);
  const snapshot = await refreshTrace(saved, null, api, NOW);
  assert.deepEqual(snapshot.discovered, []);
  assert.deepEqual(snapshot.errors, []);
  // No lookup for the drained wallet: the saved row shows what it sent. None for the pool either: a watched wallet's transfers are read anyway.
  assert.deepEqual(lookups(asked), []);
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:31:00Z' } });
});

test('a drain the fee wallet already led to is not looked into or listed a second time', async () => {
  const chain = energyChain();
  chain.trx.push({ hash: hash(4), timestamp: LATER - 6000, from: FEE, to: VICTIM, raw: 600_000n });
  chain.energy = [delegation(20, LATER, VICTIM)];
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n));
  const { api, asked } = reader(chain);
  const snapshot = await refreshTrace(energyTrace, null, api, NOW);
  assert.deepEqual(
    snapshot.discovered.map((t) => [t.tag, t.note]),
    [
      ['fee-topup', undefined],
      ['drain', 'Moved 15 seconds after a fee-wallet top-up.'],
    ],
  );
  assert.deepEqual(lookups(asked).map((call) => [call.address, call.query?.until]), [[VICTIM, LATER - 6000 + 120_000]]);
});

test('looks into the wallets lent energy most recently and says what it left unread', async () => {
  const chain = energyChain();
  const receivers = Array.from({ length: 13 }, (_, i) => addressFromBytes(new Uint8Array(20).fill(i + 1)));
  // One delegation a minute, each followed by a transfer six seconds later.
  chain.energy = receivers.map((to, i) => delegation(100 + i, LATER + i * 60_000, to));
  receivers.forEach((from, i) => chain.usdt.push(usdt(200 + i, LATER + i * 60_000 + 6000, from, COLLECTOR, 10_000_000n)));
  const first = reader(chain);
  const snapshot = await refreshTrace(energyTrace, null, first.api, NOW);

  // Ten lookups, newest first. The three oldest delegations are left out and reported.
  assert.equal(ENERGY_MAX_LOOKUPS, 10);
  assert.deepEqual(lookups(first.asked).map((call) => call.address), receivers.slice(3).reverse());
  assert.deepEqual(snapshot.discovered.map((t) => t.from), receivers.slice(3));
  assert.deepEqual(snapshot.errors, [
    {
      address: ENERGY,
      what: 'movements',
      kind: 'cap',
      message:
        'One check looks into at most 10 wallets, the ones lent energy most recently. 3 earlier delegations were left unread, made between 4 Dec 2026, 19:30:00 UTC and 4 Dec 2026, 19:32:00 UTC.',
    },
  ]);
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:42:00Z', unreadTo: '2026-12-04T19:32:00Z' } });

  // The next check starts after what this one read. It does not go back, and it goes on saying that something was left unread.
  const second = reader(chain);
  const again = await refreshTrace(energyTrace, snapshot, second.api, new Date('2026-12-04T22:00:00Z'));
  assert.deepEqual(second.asked.filter((call) => call.kind === 'energy').map((call) => call.query?.since), [Date.parse('2026-12-04T19:42:00Z') + 1]);
  assert.deepEqual(lookups(second.asked), []);
  assert.equal(again.discovered.length, 10);
  assert.deepEqual(again.errors, [{ address: ENERGY, what: 'movements', kind: 'cap', message: 'Earlier checks left energy delegations unread, the latest on 4 Dec 2026, 19:32:00 UTC.' }]);
  assert.deepEqual(again.energy, snapshot.energy);

  // Once the trace has been followed by hand past that time, there is nothing left to say.
  const followed: Trace = { ...energyTrace, meta: { ...energyTrace.meta, tracedTo: '2026-12-04T20:00:00Z' } };
  const after = await refreshTrace(followed, again, reader(chain).api, new Date('2026-12-04T22:30:00Z'));
  assert.deepEqual(after.errors, []);
  assert.deepEqual(after.energy, { [ENERGY]: { readTo: '2026-12-04T20:00:00Z' } });
});

test('says so when the energy wallet sent more transactions than one check reads', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM), delegation(25, LATER + 60_000, NEXT)];
  const { api } = reader(chain);
  // The list reached back to 19:30:30 only: the older delegation was not in it.
  const cut: TronReader = { ...api, getEnergyDelegations: async (address, query) => ({ delegations: (await api.getEnergyDelegations(address, query)).delegations.slice(0, 1), unreadUpTo: LATER + 30_000 }) };
  const snapshot = await refreshTrace(energyTrace, null, cut, NOW);
  assert.deepEqual(snapshot.errors, [
    { address: ENERGY, what: 'movements', kind: 'cap', message: 'Only its newest 200 transactions were read, so energy it delegated before 4 Dec 2026, 19:30:30 UTC was left unread.' },
  ]);
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:31:00Z', unreadTo: '2026-12-04T19:30:30Z' } });
});

test('a failed read of the delegations becomes an error entry and leaves the rest of the check in place', async () => {
  const chain = energyChain();
  chain.accounts[POOL] = { usdtRaw: 0n, trxRaw: 400_000n };
  chain.usdt.push(usdt(3, T0 + 3_600_000, POOL, NEXT, 499_410_000n));
  chain.energy = [delegation(20, LATER, VICTIM)];
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n));
  const refuse = Object.assign(new Error('TronGrid is limiting requests (HTTP 429).'), { kind: 'rate-limit' });
  const { api } = reader(chain);
  const snapshot = await refreshTrace(energyTrace, null, { ...api, getEnergyDelegations: async () => Promise.reject(refuse) }, NOW);
  assert.deepEqual(snapshot.errors, [{ address: ENERGY, what: 'movements', message: 'TronGrid is limiting requests (HTTP 429).', kind: 'rate-limit' }]);
  assert.deepEqual(snapshot.discovered.map((t) => t.id), [hash(3)], 'the pool being emptied is still found');
  assert.equal(snapshot.balances[POOL].usdt, '0');
  assert.equal(snapshot.balances[ENERGY].trx, '1461.727735');

  // Nothing counts as read, so the next check asks for the same delegations and finds the transfer.
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:00:00Z' } });
  const next = await refreshTrace(energyTrace, snapshot, reader(chain).api, NOW);
  assert.deepEqual(next.discovered.map((t) => t.id), [hash(3), hash(21)]);
  assert.deepEqual(next.errors, []);
});

test('a lookup that fails stops the search there and keeps what was found before it', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM), delegation(25, LATER + 60_000, NEXT), delegation(26, LATER + 120_000, COLLECTOR)];
  chain.usdt.push(usdt(21, LATER + 9000, VICTIM, COLLECTOR, 1_250_500_000n), usdt(27, LATER + 66_000, NEXT, COLLECTOR, 2_000_000n), usdt(28, LATER + 123_000, COLLECTOR, POOL, 3_000_000n));
  const { api } = reader(chain);
  const outOfTime = Object.assign(new Error('The check ran out of time before this could be read.'), { kind: 'out-of-time' });
  // Newest first: the collector is looked into, then the lookup for the second wallet fails.
  const failing: TronReader = { ...api, getUsdtTransfers: async (address, query) => (address === NEXT && query?.until ? Promise.reject(outOfTime) : api.getUsdtTransfers(address, query)) };
  const snapshot = await refreshTrace(energyTrace, null, failing, NOW);
  assert.deepEqual(snapshot.discovered.map((t) => t.id), [hash(28)]);
  assert.deepEqual(snapshot.errors, [{ address: ENERGY, what: 'movements', message: 'The check ran out of time before this could be read.', kind: 'out-of-time' }]);
  assert.deepEqual(snapshot.energy, { [ENERGY]: { readTo: '2026-12-04T19:00:00Z' } });

  // The next check takes up the ones that were not looked into, and does not ask again about the one already found.
  const second = reader(chain);
  const next = await refreshTrace(energyTrace, snapshot, second.api, NOW);
  assert.deepEqual(lookups(second.asked).map((call) => call.address), [NEXT, VICTIM]);
  assert.deepEqual(next.discovered.map((t) => t.id), [hash(21), hash(27), hash(28)]);
  assert.deepEqual(next.errors, []);
  assert.deepEqual(next.energy, { [ENERGY]: { readTo: '2026-12-04T19:32:00Z' } });
});

test('a delegation of the last few minutes is read again by the next check', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM)]; // one minute before the check, and nothing has moved yet
  const first = await refreshTrace(energyTrace, null, reader(chain).api, new Date('2026-12-04T19:31:00Z'));
  assert.deepEqual(first.discovered, []);
  assert.deepEqual(first.energy, { [ENERGY]: { readTo: '2026-12-04T19:26:00Z' } }, 'read up to five minutes before the check, which is before the delegation');

  chain.usdt.push(usdt(21, LATER + 90_000, VICTIM, COLLECTOR, 1_250_500_000n));
  const second = await refreshTrace(energyTrace, first, reader(chain).api, new Date('2026-12-04T19:50:00Z'));
  assert.deepEqual(second.discovered.map((t) => [t.id, t.note]), [[hash(21), 'Moved 90 seconds after the energy wallet delegated energy.']]);
  assert.deepEqual(second.energy, { [ENERGY]: { readTo: '2026-12-04T19:30:00Z' } });
});

test('delegations to one wallet made close together share one lookup', async () => {
  const chain = energyChain();
  chain.energy = [delegation(30, LATER, VICTIM), delegation(31, LATER + 126_000, VICTIM)];
  chain.usdt.push(usdt(32, LATER + 135_000, VICTIM, COLLECTOR, 7_000_000n));
  const { api, asked } = reader(chain);
  const snapshot = await refreshTrace(energyTrace, null, api, NOW);
  assert.deepEqual(lookups(asked).map((call) => call.query), [{ direction: 'out', since: LATER, until: LATER + 126_000 + 180_000, max: 20 }]);
  assert.equal(snapshot.discovered.length, 1);
  assert.match(snapshot.discovered[0].note ?? '', /^Moved 9 seconds after/, 'counted from the delegation just before the transfer');
});

test('a transfer from outside the time asked for is not put down to the delegation', async () => {
  const chain = energyChain();
  chain.energy = [delegation(20, LATER, VICTIM)];
  chain.usdt.push(usdt(22, LATER + 600_000, VICTIM, NEXT, 1_000_000n)); // ten minutes after the delegation
  const { api } = reader(chain);
  // A source that ignores the end of the time asked for, as another endpoint might.
  const loose: TronReader = { ...api, getUsdtTransfers: async (address, query) => api.getUsdtTransfers(address, { ...query, until: undefined }) };
  const snapshot = await refreshTrace(energyTrace, null, loose, NOW);
  assert.deepEqual(snapshot.discovered, []);
});
