import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TronGrid, TronGridError } from '../lib/tron';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
const POOL_G = 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S';
const FEE = 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK';
const ENERGY = 'TUi5qPcjDuqbmwfunMbzwkpLNhaqRpqcJg';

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

test('reads the energy an address delegated and nothing else it sent', async () => {
  // Recorded on 13 Dec 2026: six transactions the energy wallet sent within twenty minutes.
  const { impl, calls } = fakeFetch(() => ({ body: fixture('delegations') }));
  const list = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getEnergyDelegations(ENERGY, { since: 1797098640001, max: 6 });
  // Left out: a delegation of bandwidth, two returns of delegated energy and a new account being activated.
  assert.deepEqual(list.delegations, [
    { hash: 'ad35a59271064df253a10851fbe9fd1c9e918e6f9f46fd06130747d8a65bf60c', timestamp: 1797137112000, from: ENERGY, to: 'TFgPhFWtc6XQbMC69BXTxjuDxFAQynxxfY', raw: 721985000000n },
    { hash: 'e325c925915a3ed1ef0818dd3d9afd291220a859f7d618893027d95fc684bd4f', timestamp: 1797136986000, from: ENERGY, to: 'TFgPhFWtc6XQbMC69BXTxjuDxFAQynxxfY', raw: 13959000000n },
  ]);
  // TronGrid has more than the six transactions asked for, so what the address delegated before the oldest of them was not read.
  assert.equal(list.unreadUpTo, 1797136014000);
  assert.equal(calls.length, 1, 'it stops at the cap and does not follow the next page');
  assert.equal(calls[0].url.pathname, `/v1/accounts/${ENERGY}/transactions`);
  const asked = calls[0].url.searchParams;
  assert.equal(asked.get('only_from'), 'true');
  assert.equal(asked.get('only_confirmed'), 'true');
  assert.equal(asked.get('min_timestamp'), '1797098640001');
  assert.equal(asked.get('limit'), '6');
});

test('a delegation list read to its end says nothing was left unread, and failed delegations are left out', async () => {
  const page = JSON.parse(fixture('delegations'));
  delete page.meta.fingerprint;
  delete page.meta.links;
  page.data[1].ret[0].contractRet = 'OUT_OF_TIME'; // the larger of the two energy delegations
  const { impl, calls } = fakeFetch(() => ({ body: JSON.stringify(page) }));
  const list = await new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getEnergyDelegations(ENERGY);
  assert.deepEqual(list.delegations.map((delegation) => delegation.raw), [13959000000n]);
  assert.equal('unreadUpTo' in list, false);
  assert.equal(calls[0].url.searchParams.get('limit'), '200', 'one page unless told otherwise');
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

/** Collects the waits a client asks for, so tests run instantly and can check the pacing. */
function noWaiting() {
  const waits: number[] = [];
  return { waits, sleepImpl: async (ms: number) => void waits.push(ms) };
}
const SLOW_DOWN = '{"success":false,"error":"The key exceeds the frequency limit","statusCode":429}';
const limited = (body = '{}', headers: Record<string, string> = {}, status = 429) =>
  (async () => new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } })) as unknown as typeof fetch;

test('asks about once a second unless told otherwise', () => {
  const before = process.env.TRONGRID_MIN_INTERVAL_MS;
  delete process.env.TRONGRID_MIN_INTERVAL_MS;
  assert.equal(new TronGrid().stats.intervalMs, 1100);
  assert.equal(new TronGrid({ apiKey: 'test-key' }).stats.intervalMs, 1100, 'a key does not make it ask faster');
  process.env.TRONGRID_MIN_INTERVAL_MS = '400';
  assert.equal(new TronGrid().stats.intervalMs, 400);
  for (const bad of ['0', '-5', 'fast', '999999']) {
    process.env.TRONGRID_MIN_INTERVAL_MS = bad;
    assert.equal(new TronGrid().stats.intervalMs, 1100, `"${bad}" is ignored`);
  }
  if (before === undefined) delete process.env.TRONGRID_MIN_INTERVAL_MS;
  else process.env.TRONGRID_MIN_INTERVAL_MS = before;
});

test('pauses when TronGrid says to slow down, briefly at first and then for longer', async () => {
  let attempts = 0;
  const { impl } = fakeFetch(() => {
    attempts += 1;
    return attempts <= 2 ? { status: 429, body: SLOW_DOWN } : { body: fixture('account') };
  });
  const { waits, sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 0, sleepImpl });
  const account = await client.getAccount(POOL_G);
  assert.equal(account?.usdtRaw, 8166093550n);
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [5000, 31000], 'the second pause outlasts a 30-second block');
  const { notes, ...stats } = client.stats;
  assert.deepEqual(stats, { requests: 3, answered: 1, limited: 2, notSent: 0, waitedMs: 36000, intervalMs: 0 });
  assert.equal(notes.length, 2);
  assert.match(notes[0], /HTTP 429 on \/v1\/accounts\/TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S, request 1\. TronGrid said: "The key exceeds the frequency limit"\. Pausing 5 s\./);
});

test('stops sending once TronGrid keeps limiting, and says why', async () => {
  let attempts = 0;
  const impl = (async () => {
    attempts += 1;
    return new Response(SLOW_DOWN, { status: 429 });
  }) as unknown as typeof fetch;
  const { waits, sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 0, sleepImpl });
  await assert.rejects(client.getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.message, 'TronGrid is limiting requests (HTTP 429: The key exceeds the frequency limit).');
    return true;
  });
  assert.equal(attempts, 3, 'one try and one more after each of the two pauses');
  assert.deepEqual(waits, [5000, 31000]);

  // Everything after that is left unsent, so the block is not kept in place by this check.
  await assert.rejects(client.getAccount(FEE), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.kind, 'rate-limit');
    assert.match(error.message, /^Not asked: TronGrid was still limiting requests/);
    return true;
  });
  await assert.rejects(client.getUsdtTransfers(FEE), /^TronGridError: Not asked/);
  assert.equal(attempts, 3);
  assert.equal(client.stats.notSent, 2);
  assert.match(client.stats.notes[2], /Stopping here\.$/);
});

test('asks more slowly after being told to slow down', async () => {
  let attempts = 0;
  const { impl } = fakeFetch(() => {
    attempts += 1;
    // The second paced request is refused, then refused again straight after the pause.
    return attempts === 2 || attempts === 3 ? { status: 429, body: SLOW_DOWN } : { body: fixture('account') };
  });
  const { sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 1000, sleepImpl });
  await client.getAccount(POOL_G);
  assert.equal(client.stats.intervalMs, 1000);
  await client.getAccount(FEE);
  assert.equal(attempts, 4);
  assert.equal(client.stats.intervalMs, 2000, 'doubled once: a refusal straight after a pause does not count against the pace');

  const slowest = new TronGrid({ fetchImpl: limited(), minIntervalMs: 4000, sleepImpl });
  await assert.rejects(slowest.getAccount(POOL_G));
  assert.equal(slowest.stats.intervalMs, 5000, 'never slower than one request in five seconds');
});

test('waits at least as long as the server asks', async () => {
  const short = noWaiting();
  await assert.rejects(new TronGrid({ fetchImpl: limited('{}', { 'retry-after': '2' }), minIntervalMs: 0, sleepImpl: short.sleepImpl }).getAccount(POOL_G));
  assert.deepEqual(short.waits, [5000, 31000], 'a short request does not shorten the pauses');

  const long = noWaiting();
  await assert.rejects(new TronGrid({ fetchImpl: limited('{}', { 'retry-after': '40' }), minIntervalMs: 0, sleepImpl: long.sleepImpl }).getAccount(POOL_G));
  assert.deepEqual(long.waits, [41000, 41000], 'one second more than asked');

  const huge = noWaiting();
  await assert.rejects(new TronGrid({ fetchImpl: limited('{}', { 'retry-after': '900' }), minIntervalMs: 0, sleepImpl: huge.sleepImpl }).getAccount(POOL_G));
  assert.deepEqual(huge.waits, [61000, 61000], 'but never more than about a minute');

  // TronGrid can also answer 403 with the wait in the text.
  const inText = noWaiting();
  const suspended = limited('{"Error":"The key exceeds the frequency limit(15), and the query server is suspended for 30s"}', {}, 403);
  const client = new TronGrid({ fetchImpl: suspended, minIntervalMs: 0, sleepImpl: inText.sleepImpl });
  await assert.rejects(client.getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError && error.kind === 'rate-limit');
    assert.match(error.message, /HTTP 403: The key exceeds the frequency limit\(15\)/);
    return true;
  });
  assert.deepEqual(inText.waits, [31000, 31000]);
  assert.match(client.stats.notes[0], /asked for 30 s\. Pausing 31 s\./);
});

test('records an answer that is not JSON, such as a gateway page', async () => {
  const page = (async () => new Response('<html><body><h1>429 Too Many Requests</h1>\n<p>nginx</p></body></html>', { status: 429, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
  const { sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: page, minIntervalMs: 0, sleepImpl });
  await assert.rejects(client.getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.message, 'TronGrid is limiting requests (HTTP 429).', 'the page shows only TronGrid\'s own reason');
    return true;
  });
  assert.match(client.stats.notes[0], /TronGrid said: "429 Too Many Requests nginx"/);
});

test('never lets the key into an error or a log line', async () => {
  const KEY = '00000000-0000-4000-8000-000000000000'; // made up: shaped like a TronGrid key, but not one
  const echo = limited(`{"Error":"key ${KEY} exceeds the frequency limit"}`);
  const { sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: echo, minIntervalMs: 0, sleepImpl, apiKey: KEY });
  await assert.rejects(client.getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.message.includes(KEY), false);
    assert.match(error.message, /key \[key\] exceeds/);
    return true;
  });
  assert.equal(JSON.stringify(client.stats).includes(KEY), false);
});

test('stops waiting on a failing connection once the retry budget is spent', async () => {
  let attempts = 0;
  const impl = (async () => {
    attempts += 1;
    return new Response('{}', { status: 503 });
  }) as unknown as typeof fetch;
  const { waits, sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 0, sleepImpl, retryBudgetMs: 5000 });
  await assert.rejects(client.getAccount(POOL_G), /HTTP 503/);
  assert.deepEqual(waits, [1500, 3000], 'the third wait of 6 s would exceed what is left of the budget');
  attempts = 0;
  await assert.rejects(client.getAccount(FEE), /HTTP 503/);
  assert.equal(attempts, 1, 'no budget left: one try, no waiting');
});

test('does not start a request after the deadline', async () => {
  const { impl, calls } = fakeFetch(() => ({ body: fixture('account') }));
  const late = new TronGrid({ fetchImpl: impl, minIntervalMs: 0, deadline: Date.now() - 1 });
  await assert.rejects(late.getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.kind, 'out-of-time');
    return true;
  });
  assert.equal(calls.length, 0);

  // A pause that would end after the deadline is not taken. The check stops asking instead.
  const { waits, sleepImpl } = noWaiting();
  const client = new TronGrid({ fetchImpl: limited(), minIntervalMs: 0, sleepImpl, deadline: Date.now() + 1000 });
  await assert.rejects(client.getAccount(POOL_G), /HTTP 429/);
  assert.deepEqual(waits, []);
  await assert.rejects(client.getAccount(FEE), /Not asked/);
  assert.equal(client.stats.requests, 1);
});

test('a refused key is reported at once and points at the setting', async () => {
  let attempts = 0;
  const impl = (async () => {
    attempts += 1;
    return new Response('{"Error":"ApiKey not exists"}', { status: 401 });
  }) as unknown as typeof fetch;
  await assert.rejects(new TronGrid({ fetchImpl: impl, minIntervalMs: 0, apiKey: 'wrong' }).getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.kind, 'http');
    assert.match(error.message, /HTTP 401.*ApiKey not exists.*TRONGRID_API_KEY/);
    assert.equal(error.message.includes('wrong'), false, 'the key itself never appears in an error');
    return true;
  });
  assert.equal(attempts, 1);
});

test('retries a dropped connection, then says it could not reach TronGrid', async () => {
  let attempts = 0;
  const impl = (async () => {
    attempts += 1;
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  const { sleepImpl } = noWaiting();
  await assert.rejects(new TronGrid({ fetchImpl: impl, minIntervalMs: 0, sleepImpl }).getAccount(POOL_G), (error: unknown) => {
    assert.ok(error instanceof TronGridError);
    assert.equal(error.kind, 'network');
    assert.match(error.message, /could not be reached: fetch failed/);
    return true;
  });
  assert.equal(attempts, 4);
});

test('reports a clear error for other HTTP failures', async () => {
  const { impl, calls } = fakeFetch(() => ({ status: 404, body: '{}' }));
  await assert.rejects(new TronGrid({ fetchImpl: impl, minIntervalMs: 0 }).getAccount(POOL_G), /HTTP 404/);
  assert.equal(calls.length, 1);
});

test('knows whether it is using a key, and ignores the placeholder', () => {
  const before = process.env.TRONGRID_API_KEY;
  process.env.TRONGRID_API_KEY = 'YOUR_API_KEY_HERE';
  assert.equal(new TronGrid().usesKey, false);
  process.env.TRONGRID_API_KEY = 'a-real-looking-key';
  assert.equal(new TronGrid().usesKey, true);
  delete process.env.TRONGRID_API_KEY;
  assert.equal(new TronGrid().usesKey, false);
  assert.equal(new TronGrid().keyLooksRight, true, 'no key is not a wrong key');
  if (before !== undefined) process.env.TRONGRID_API_KEY = before;
});

test('tidies a pasted key and notices one that is not shaped like a TronGrid key', async () => {
  const KEY = '00000000-0000-4000-8000-000000000000'; // made up: shaped like a TronGrid key, but not one
  for (const pasted of [KEY, ` ${KEY} `, `"${KEY}"`, `'${KEY}'\n`]) {
    const { impl, calls } = fakeFetch(() => ({ body: fixture('account') }));
    const client = new TronGrid({ fetchImpl: impl, minIntervalMs: 0, apiKey: pasted });
    assert.equal(client.keyLooksRight, true);
    await client.getAccount(POOL_G);
    assert.equal(calls[0].headers['TRON-PRO-API-KEY'], KEY);
  }
  assert.equal(new TronGrid({ apiKey: 'my trongrid key' }).keyLooksRight, false);
  assert.equal(new TronGrid({ apiKey: KEY.slice(0, 30) }).keyLooksRight, false);
  assert.equal(new TronGrid({ apiKey: '  ' }).usesKey, false, 'only spaces is no key');
});
