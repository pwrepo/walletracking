/**
 * npm run mock
 *
 * A stand-in for TronGrid on http://127.0.0.1:8787, for working on the app offline.
 * It answers from data/trace.json and data/snapshot.json, then adds a few MADE-UP
 * movements (set MOCK_SCENARIO=quiet to leave them out). Nothing it returns is real
 * chain data beyond what is already in those two files.
 *
 *   npm run mock
 *   TRONGRID_BASE_URL=http://127.0.0.1:8787 npm run dev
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
import { toRaw } from '../lib/format';
import type { Snapshot, Trace } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const made = (name: string) => addressFromBytes(createHash('sha256').update(`mock:${name}`).digest().subarray(0, 20));
const fakeHash = (name: string) => createHash('sha256').update(`mock-tx:${name}`).digest('hex');

interface Row {
  hash: string;
  at: number;
  from: string;
  to: string;
  raw: bigint;
  token: 'USDT' | 'TRX';
}

const rows: Row[] = trace.transfers
  .filter((t) => t.hash && t.from !== t.to && (t.token === 'USDT' || t.token === 'TRX') && !t.from.startsWith('group:') && !t.to.startsWith('group:'))
  .map((t) => ({ hash: t.hash!, at: Date.parse(t.time), from: t.from, to: t.to, raw: toRaw(t.amount), token: t.token as 'USDT' | 'TRX' }));
const balances = new Map(Object.entries(snapshot.balances).map(([address, b]) => [address, { usdt: toRaw(b.usdt), trx: toRaw(b.trx) }]));
const notActivated = new Set(Object.entries(snapshot.balances).filter(([, b]) => b.source === 'transfers').map(([address]) => address));

if (process.env.MOCK_SCENARIO !== 'quiet') {
  const fee = trace.wallets.find((w) => w.role === 'fee')!.address!;
  const poolG = trace.wallets.find((w) => w.label === 'Pool G')!.address!;
  const topUpAt = Date.parse('2026-12-05T02:10:00Z');
  rows.push(
    { hash: fakeHash('topup'), at: topUpAt, from: fee, to: made('victim'), raw: 600_000n, token: 'TRX' },
    { hash: fakeHash('drain'), at: topUpAt + 14_000, from: made('victim'), to: made('collector'), raw: 2_480_500_000n, token: 'USDT' },
    { hash: fakeHash('pool-g-out'), at: Date.parse('2026-12-05T03:00:00Z'), from: poolG, to: made('next'), raw: balances.get(poolG)!.usdt, token: 'USDT' },
  );
  balances.set(poolG, { usdt: 0n, trx: balances.get(poolG)!.trx });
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
    .filter((row) => row.token === (trc20 ? 'USDT' : 'TRX') && row.at >= since && row.at <= until)
    .filter((row) => (url.searchParams.get('only_from') ? row.from === address : url.searchParams.get('only_to') ? row.to === address : row.from === address || row.to === address))
    .sort((a, b) => b.at - a.at)
    .slice(0, Number(url.searchParams.get('limit') ?? 20));
  const data = trc20
    ? picked.map((row) => ({ transaction_id: row.hash, token_info: { symbol: 'USDT', address: USDT, decimals: 6, name: 'Tether USD' }, block_timestamp: row.at, from: row.from, to: row.to, type: 'Transfer', value: row.raw.toString() }))
    : picked.map((row) => ({
        ret: [{ contractRet: 'SUCCESS' }],
        txID: row.hash,
        block_timestamp: row.at,
        raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { amount: Number(row.raw), owner_address: addressToHex(row.from), to_address: addressToHex(row.to) } } }] },
      }));
  return send(200, { data, success: true, meta: { ...meta, page_size: data.length } });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Mock TronGrid on http://127.0.0.1:${PORT} (${process.env.MOCK_SCENARIO === 'quiet' ? 'no new movements' : 'with made-up new movements'})`);
});
