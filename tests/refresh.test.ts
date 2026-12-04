import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refreshTrace } from '../lib/refresh';
import type { AccountInfo, TokenTransfer, TransferQuery, TronReader, TrxTransfer } from '../lib/tron';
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
