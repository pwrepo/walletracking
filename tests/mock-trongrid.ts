/**
 * npm run mock
 *
 * A stand-in for TronGrid on http://127.0.0.1:8787, for working on the app offline.
 * It answers from data/trace.json and data/snapshot.json, then adds a few MADE-UP
 * movements (set MOCK_SCENARIO=quiet to leave them out): a fee-wallet top-up and the drain
 * after it, a watched wallet sending its USDT on, and the energy wallet lending energy to a
 * wallet whose USDT moves nine seconds later. Nothing it returns is real chain data beyond
 * what is already in those two files.
 *
 * Under /api it also stands in for the Ethereum explorer, answering from data/bridge.json
 * and the saved check, with one made-up movement of its own.
 *
 *   npm run mock
 *   TRONGRID_BASE_URL=http://127.0.0.1:8787 ETHEREUM_API_URL=http://127.0.0.1:8787/api npm run dev
 *
 * MOCK_LIMIT_AFTER=5 makes it refuse everything after five requests, to see how the app copes.
 *
 * MOCK_MIN_GAP_MS=400 refuses a request that comes less than 400 ms after the one before, and then
 * refuses everything for MOCK_PENALTY_MS (default 30000). Each request during that block restarts it,
 * which is how a caller that keeps asking stays blocked.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { addressFromBytes, addressToHex } from '../lib/address';
import { otherKey } from '../lib/bridge';
import { networkKey } from '../lib/explorers';
import { toRaw } from '../lib/format';
import { ETHEREUM_USDT_CONTRACT } from '../lib/known';
import type { BridgeData, Snapshot, Trace } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
const bridge = load<BridgeData>('bridge');
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const made = (name: string) => addressFromBytes(createHash('sha256').update(`mock:${name}`).digest().subarray(0, 20));
const fakeHash = (name: string) => createHash('sha256').update(`mock-tx:${name}`).digest('hex');

interface Row {
  hash: string;
  at: number;
  from: string;
  to: string;
  raw: bigint;
  /** `ENERGY` is one wallet lending another its energy. No tokens move, and `raw` is the staked TRX behind it. */
  token: 'USDT' | 'TRX' | 'ENERGY';
}

const rows: Row[] = trace.transfers
  .filter((t) => t.hash && t.from !== t.to && (t.token === 'USDT' || t.token === 'TRX') && !t.from.startsWith('group:') && !t.to.startsWith('group:'))
  .map((t) => ({ hash: t.hash!, at: Date.parse(t.time), from: t.from, to: t.to, raw: toRaw(t.amount), token: t.token as 'USDT' | 'TRX' }));
const balances = new Map(Object.entries(snapshot.balances).map(([address, b]) => [address, { usdt: toRaw(b.usdt), trx: toRaw(b.trx) }]));
const notActivated = new Set(Object.entries(snapshot.balances).filter(([, b]) => b.source === 'transfers').map(([address]) => address));

/** The Ethereum side: what bridge.json records, as the explorer would list it. */
interface EthRow {
  hash: string;
  at: number;
  from: string;
  to: string;
  raw: bigint;
}
const onEthereum = (network: string) => networkKey(network) === 'ethereum';
const bridgeOnEthereum = (bridge.known ?? []).find((item) => onEthereum(item.network))?.address ?? `0x${'b'.repeat(40)}`;
const ethRows: EthRow[] = [
  ...bridge.crossings.filter((c) => onEthereum(c.network) && c.hash && c.time).map((c) => ({ hash: c.hash!, at: Date.parse(c.time!), from: bridgeOnEthereum, to: c.to, raw: toRaw(c.amount) })),
  ...bridge.moves.filter((m) => onEthereum(m.network)).map((m) => ({ hash: m.hash, at: Date.parse(m.time), from: m.from, to: m.to, raw: toRaw(m.amount) })),
];
const ethBalances = new Map(bridge.wallets.filter((w) => onEthereum(w.network)).map((w) => [w.address.toLowerCase(), toRaw(snapshot.elsewhere?.balances[otherKey(w.network, w.address)]?.usdt ?? '0')]));

if (process.env.MOCK_SCENARIO !== 'quiet') {
  const fee = trace.wallets.find((w) => w.role === 'fee')!.address!;
  // A day after the saved trace ends, so the made-up movements are always newer than the real ones.
  const later = Date.parse(trace.meta.tracedTo) + 6 * 3_600_000;
  rows.push(
    { hash: fakeHash('topup'), at: later, from: fee, to: made('victim'), raw: 600_000n, token: 'TRX' },
    { hash: fakeHash('drain'), at: later + 14_000, from: made('victim'), to: made('collector'), raw: 2_480_500_000n, token: 'USDT' },
  );
  // The watched wallet with the most USDT sends all of it on.
  const holder = trace.wallets
    .filter((w) => w.watch && w.address && w.role !== 'fee' && (balances.get(w.address)?.usdt ?? 0n) > 0n)
    .sort((a, b) => (balances.get(b.address!)!.usdt > balances.get(a.address!)!.usdt ? 1 : -1))[0]?.address;
  if (holder) {
    rows.push({ hash: fakeHash('holder-out'), at: later + 3_600_000, from: holder, to: made('next'), raw: balances.get(holder)!.usdt, token: 'USDT' });
    balances.set(holder, { usdt: 0n, trx: balances.get(holder)!.trx });
  }
  // The wallet that lends energy lends it to another wallet, whose USDT moves nine seconds later. No TRX is sent.
  const lender = trace.wallets.find((w) => w.watch && w.lendsEnergy)?.address;
  if (lender) {
    rows.push(
      { hash: fakeHash('delegation'), at: later + 1_800_000, from: lender, to: made('powered'), raw: 13_959_000_000n, token: 'ENERGY' },
      { hash: fakeHash('powered-out'), at: later + 1_809_000, from: made('powered'), to: made('collector'), raw: 1_310_250_000n, token: 'USDT' },
    );
  }
  // The same on Ethereum: the watched wallet with the most USDT pays it into the bridge there.
  const ethHolder = bridge.wallets
    .filter((w) => w.watch && onEthereum(w.network) && (ethBalances.get(w.address.toLowerCase()) ?? 0n) > 0n)
    .sort((a, b) => (ethBalances.get(b.address.toLowerCase())! > ethBalances.get(a.address.toLowerCase())! ? 1 : -1))[0]?.address;
  if (ethHolder) {
    ethRows.push({ hash: `0x${fakeHash('eth-out')}`, at: later + 2 * 3_600_000, from: ethHolder, to: bridgeOnEthereum, raw: ethBalances.get(ethHolder.toLowerCase())! });
    ethBalances.set(ethHolder.toLowerCase(), 0n);
  }
}

const PORT = Number(process.env.MOCK_PORT ?? 8787);
/** MOCK_LIMIT_AFTER=5 answers five requests, then refuses the rest with HTTP 429, like a rate-limited endpoint. */
const LIMIT_AFTER = Number(process.env.MOCK_LIMIT_AFTER ?? Infinity);
const MIN_GAP_MS = Number(process.env.MOCK_MIN_GAP_MS ?? 0);
const PENALTY_MS = Number(process.env.MOCK_PENALTY_MS ?? 30_000);
let answered = 0;
let lastRequestAt = 0;
let blockedUntil = 0;
createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);

  // The Ethereum explorer is another service, so it is not part of the TronGrid limits below.
  if (url.pathname === '/api') {
    const address = (url.searchParams.get('address') ?? '').toLowerCase();
    const action = url.searchParams.get('action');
    console.log(`  ${new Date().toISOString().slice(11, 23)} 200 /api ${action} ${address}`);
    let body: unknown = { message: 'Unknown action', result: null, status: '0' };
    if (request.method === 'GET' && action === 'tokenbalance') body = { message: 'OK', result: (ethBalances.get(address) ?? 0n).toString(), status: '1' };
    if (request.method === 'GET' && action === 'tokentx') {
      const result = ethRows
        .filter((row) => row.from.toLowerCase() === address || row.to.toLowerCase() === address)
        .sort((a, b) => b.at - a.at)
        .map((row) => ({ hash: row.hash, from: row.from.toLowerCase(), to: row.to.toLowerCase(), value: row.raw.toString(), timeStamp: String(Math.floor(row.at / 1000)), contractAddress: ETHEREUM_USDT_CONTRACT.toLowerCase(), tokenDecimal: '6', tokenName: 'Tether', tokenSymbol: 'USDT' }));
      body = result.length ? { message: 'OK', result, status: '1' } : { message: 'No token transfers found', result: [], status: '0' };
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
    return;
  }

  answered += 1;
  const now = Date.now();
  const tooSoon = MIN_GAP_MS > 0 && now - lastRequestAt < MIN_GAP_MS;
  const blocked = now < blockedUntil;
  lastRequestAt = now;
  if (tooSoon || blocked) blockedUntil = now + PENALTY_MS;
  if (answered > LIMIT_AFTER || tooSoon || blocked) {
    console.log(`  ${new Date(now).toISOString().slice(11, 23)} 429 ${url.pathname}`);
    response.writeHead(429, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ success: false, error: 'The key exceeds the frequency limit', statusCode: 429 }));
    return;
  }
  console.log(`  ${new Date(now).toISOString().slice(11, 23)} 200 ${url.pathname}`);
  const match = url.pathname.match(/^\/v1\/accounts\/(T[1-9A-HJ-NP-Za-km-z]{33})(\/transactions(\/trc20)?)?$/);
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (request.method !== 'GET' || !match) return send(404, { success: false, error: 'not found' });
  const [, address, list, trc20] = match;
  const meta = { at: Date.now(), page_size: 0 };

  if (!list) {
    const balance = balances.get(address);
    if (notActivated.has(address) || !balance) return send(200, { data: notActivated.has(address) ? [] : [{ address: addressToHex(address), balance: 0, trc20: [] }], success: true, meta });
    return send(200, { data: [{ address: addressToHex(address), balance: Number(balance.trx), trc20: balance.usdt ? [{ [USDT]: balance.usdt.toString() }] : [] }], success: true, meta });
  }

  const since = Number(url.searchParams.get('min_timestamp') ?? 0);
  const until = Number(url.searchParams.get('max_timestamp') ?? Infinity);
  const picked = rows
    .filter((row) => (row.token === 'USDT') === Boolean(trc20) && row.at >= since && row.at <= until)
    .filter((row) => (url.searchParams.get('only_from') ? row.from === address : url.searchParams.get('only_to') ? row.to === address : row.from === address || row.to === address))
    .sort((a, b) => b.at - a.at)
    .slice(0, Number(url.searchParams.get('limit') ?? 20));
  const data = trc20
    ? picked.map((row) => ({ transaction_id: row.hash, token_info: { symbol: 'USDT', address: USDT, decimals: 6, name: 'Tether USD' }, block_timestamp: row.at, from: row.from, to: row.to, type: 'Transfer', value: row.raw.toString() }))
    : picked.map((row) => ({
        ret: [{ contractRet: 'SUCCESS' }],
        txID: row.hash,
        block_timestamp: row.at,
        raw_data: {
          contract: [
            row.token === 'ENERGY'
              ? { type: 'DelegateResourceContract', parameter: { value: { balance: Number(row.raw), resource: 'ENERGY', receiver_address: addressToHex(row.to), owner_address: addressToHex(row.from) } } }
              : { type: 'TransferContract', parameter: { value: { amount: Number(row.raw), owner_address: addressToHex(row.from), to_address: addressToHex(row.to) } } },
          ],
        },
      }));
  return send(200, { data, success: true, meta: { ...meta, page_size: data.length } });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Mock TronGrid on http://127.0.0.1:${PORT} (${process.env.MOCK_SCENARIO === 'quiet' ? 'no new movements' : 'with made-up new movements'})`);
});
