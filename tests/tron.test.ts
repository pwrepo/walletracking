import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TronGrid } from '../lib/tron';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
const POOL_G = 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S';
const FEE = 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK';

/** A stand-in for fetch that answers from recorded TronGrid responses and remembers what was asked. */
function fakeFetch(answers: (url: URL) => { status?: number; body: string }) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const { status = 200, body } = answers(url);
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}

test('reads USDT and TRX balances from an account record', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: fixture('account') }));
  const account = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getAccount(POOL_G);
  assert.deepEqual(account, { usdtRaw: 8166093550n, trxRaw: 1638831673n, createdAt: 1796401455000 });
  assert.equal(calls[0].url.pathname, `/v1/accounts/${POOL_G}`);
});

test('returns null for an address that was never activated', async () => {
  const { impl } = fakeFetch(() => ({ body: fixture('account-unactivated') }));
  assert.equal(await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getAccount(POOL_G), null);
});

test('follows pages of USDT transfers and asks only for confirmed USDT', async () => {
  const { impl, calls } = fakeFetch((url) => ({ body: fixture(url.searchParams.get('fingerprint') ? 'trc20-page2' : 'trc20') }));
  const transfers = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getUsdtTransfers(POOL_G, { direction: 'in', since: 1796401455000 });
  assert.equal(transfers.length, 4);
  assert.equal(transfers.reduce((total, t) => total + t.raw, 0n), 8166093550n);
  assert.equal(transfers[0].hash, '0a44aab341b3470c5974c36f294b7418dec749d8a42b56d1e80735130f6b31a8');
  assert.equal(calls.length, 2);
  const asked = calls[0].url.searchParams;
  assert.equal(asked.get('contract_address'), 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
  assert.equal(asked.get('only_confirmed'), 'true');
  assert.equal(asked.get('only_to'), 'true');
  assert.equal(asked.get('min_timestamp'), '1796401455000');
  assert.equal(calls[1].url.searchParams.get('fingerprint'), 'PAGE2');
});

test('reads TRX transfers and converts hex addresses', async () => {
  const { impl } = fakeFetch(() => ({ body: fixture('transactions') }));
  const transfers = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getTrxTransfers(FEE, { direction: 'out' });
  assert.deepEqual(transfers, [
    {
      hash: '393098c6fea0755f5378b2ff3a703e105d7bbef8a8bf9a764ad1673d769985f5',
      timestamp: 1796401455000,
      from: FEE,
      to: 'TNJpnzpg7qr8CJeu8fq6qJyT6yNuckc7oZ',
      raw: 600000n,
    },
  ]);
});

test('refuses anything that is not a valid address before making a request', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: fixture('account') }));
  const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 0 });
  await assert.rejects(client.getAccount('TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1s'), /Not a valid TRON address/);
  await assert.rejects(client.getAccount('x/../../wallet/createtransaction'), /Not a valid TRON address/);
  assert.equal(calls.length, 0);
});

test('sends the API key only as a header and only when one is set', async () => {
  const withKey = fakeFetch(() => ({ body: fixture('account') }));
  await new TronGrid({ fetchImpl: withKey.impl, minIntervalMs: 0, apiKey: 'test-key' }).getAccount(POOL_G);
  assert.equal(withKey.calls[0].headers['TRON-PRO-API-KEY'], 'test-key');
  assert.equal(withKey.calls[0].url.href.includes('test-key'), false);

  const without = fakeFetch(() => ({ body: fixture('account') }));
  await new TronGrid({ fetchImpl: without.impl, minIntervalMs: 0, apiKey: '' }).getAccount(POOL_G);
  assert.equal('TRON-PRO-API-KEY' in without.calls[0].headers, false);
});

test('retries when the endpoint says it is busy', async () => {
  let attempts = 0;
  const { impl } = fakeFetch(() => {
    attempts += 1;
    return attempts === 1 ? { status: 429, body: '{}' } : { body: fixture('account') };
  });
  const account = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getAccount(POOL_G);
  assert.equal(account?.usdtRaw, 8166093550n);
  assert.equal(attempts, 2);
});

test('reports a clear error for other HTTP failures', async () => {
  const { impl } = fakeFetch(() => ({ status: 403, body: '{}' }));
  await assert.rejects(new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getAccount(POOL_G), /HTTP 403/);
});
