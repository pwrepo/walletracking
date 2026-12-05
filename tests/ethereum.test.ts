import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EthereumApi, EthereumApiError } from '../lib/ethereum';
import { isChecksumAddress, keccak256, sameAddress, toChecksumAddress } from '../lib/evm';
import { ETHEREUM_USDT_CONTRACT } from '../lib/known';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
const RECIPIENT = '0xc8f78e421CC58423045F3339dD58D3484c08D451';
const HOLDER = '0x4FF06c814ee493C083Ca280aca491149176A3225';
const text = (value: string) => new TextEncoder().encode(value);

/** A stand-in for the explorer: answers each request from a queue and keeps the URLs it was asked for. */
function explorer(answers: (Response | Error | (() => Response))[]) {
  const asked: URL[] = [];
  const waits: number[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    asked.push(new URL(String(input)));
    const next = answers.shift();
    if (!next) throw new Error('no answer queued');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  }) as typeof fetch;
  const options = { fetchImpl, sleepImpl: async (ms: number) => void waits.push(ms), minIntervalMs: 0, apiUrl: 'https://explorer.test/api' };
  return { asked, waits, options };
}
const ok = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });

test('Keccak-256 matches the published values', () => {
  assert.equal(keccak256(text('')), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(keccak256(text('abc')), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  // One byte short of a block, exactly a block, and one over: the padding differs for each.
  assert.equal(keccak256(new Uint8Array(135).map((_, i) => (i * 31 + 7) & 0xff)), 'adee8145bb33dc0320ad44945eeeb391e4668f0f7c69ccbbf6550a7cba245e52');
  assert.equal(keccak256(new Uint8Array(136).map((_, i) => (i * 31 + 7) & 0xff)), 'eaccfc5aa7bf6bf1941809ef7cc9ee6a2fa306a7dd1de3f2e8504849b0a5e3c4');
  assert.equal(keccak256(new Uint8Array(137).map((_, i) => (i * 31 + 7) & 0xff)), 'ea0e0b9657469f0b4f53604f1068ab4bd4a5e7b0a458d24a78f1fe2ec7bd4db0');
});

test('an Ethereum address is accepted only with the right capitals', () => {
  // The examples from EIP-55, then the addresses on this trace.
  for (const address of [
    '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
    '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
    RECIPIENT,
    HOLDER,
    ETHEREUM_USDT_CONTRACT,
  ]) {
    assert.ok(isChecksumAddress(address), address);
    assert.equal(toChecksumAddress(address.toLowerCase()), address);
  }
  assert.ok(!isChecksumAddress(HOLDER.toLowerCase()), 'all lower case carries no checksum');
  assert.ok(!isChecksumAddress(HOLDER.replace('4FF0', '4fF0')), 'one capital wrong');
  assert.ok(!isChecksumAddress(HOLDER.replace('6c81', '6c18')), 'two characters swapped');
  assert.ok(!isChecksumAddress(HOLDER.slice(0, -1)));
  assert.equal(toChecksumAddress('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK'), undefined);
  assert.ok(sameAddress(HOLDER, HOLDER.toLowerCase()));
});

test('reads a USDT balance as the explorer gives it', async () => {
  const { asked, options } = explorer([ok(fixture('eth-tokenbalance'))]);
  assert.equal(await new EthereumApi(options).getUsdtBalance(HOLDER), 129725543659n);
  const url = asked[0];
  assert.equal(url.origin + url.pathname, 'https://explorer.test/api');
  assert.deepEqual(
    [url.searchParams.get('module'), url.searchParams.get('action'), url.searchParams.get('contractaddress'), url.searchParams.get('address')],
    ['account', 'tokenbalance', ETHEREUM_USDT_CONTRACT, HOLDER],
  );
  assert.equal(url.searchParams.get('apikey'), null, 'no key is sent unless one is set');
});

test('lists what an address sent, and nothing else', async () => {
  const { asked, options } = explorer([ok(fixture('eth-tokentx')), ok(fixture('eth-tokentx')), ok(fixture('eth-tokentx-none'))]);
  const api = new EthereumApi(options);
  const sent = await api.getUsdtSent(RECIPIENT);
  // Five transfers touch the address. One is outgoing. The 0.0001 USDT that arrived later is a scammer's dust.
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    hash: '0xf25573fc50477f4fdee6ea635f274255d1138be2b51182e7e7f901f0f1ea5a1b',
    timestamp: Date.parse('2026-12-05T13:05:59Z'),
    from: RECIPIENT,
    to: HOLDER,
    raw: 129725543659n,
  });
  assert.deepEqual([asked[0].searchParams.get('action'), asked[0].searchParams.get('sort'), asked[0].searchParams.get('address')], ['tokentx', 'desc', RECIPIENT.toLowerCase()]);

  assert.deepEqual(await api.getUsdtSent(RECIPIENT, { since: Date.parse('2026-12-05T13:05:59Z') }), [], 'nothing newer than the transfer already known');
  assert.deepEqual(await api.getUsdtSent(HOLDER), [], '"No token transfers found" is an empty list, not an error');
});

test('look-alike tokens and transfers of nothing are not movements', async () => {
  const usdt = ETHEREUM_USDT_CONTRACT.toLowerCase();
  const from = HOLDER.toLowerCase();
  const row = (extra: object) => ({ hash: `0x${'a'.repeat(64)}`, from, to: RECIPIENT.toLowerCase(), value: '5000000000', timeStamp: '1796475959', contractAddress: usdt, ...extra });
  const body = JSON.stringify({
    message: 'OK',
    status: '1',
    result: [
      row({ hash: `0x${'1'.repeat(64)}`, contractAddress: '0xde1766c341d4cefd673faed383068650d459703d' }), // a token that only calls itself USDT
      row({ hash: `0x${'2'.repeat(64)}`, value: '0' }), // anyone can record a transfer of nothing from any address
      row({ hash: `0x${'3'.repeat(64)}`, from: RECIPIENT.toLowerCase(), to: from }), // incoming
      row({ hash: 'not-a-hash' }),
      row({ hash: `0x${'4'.repeat(64)}`, timeStamp: '1796479559' }),
      row({ hash: `0x${'5'.repeat(64)}` }),
    ],
  });
  const sent = await new EthereumApi(explorer([ok(body)]).options).getUsdtSent(HOLDER);
  assert.deepEqual(sent.map((item) => item.hash), [`0x${'4'.repeat(64)}`, `0x${'5'.repeat(64)}`], 'the two real ones, newest first');
  assert.equal(sent[0].to, RECIPIENT, 'addresses come back with their checksum capitals');
});

test('says what went wrong, and asks again only when that can help', async () => {
  const limited = JSON.stringify({ status: '0', message: 'NOTOK', result: 'Max rate limit reached' });
  await assert.rejects(new EthereumApi(explorer([ok(limited)]).options).getUsdtBalance(HOLDER), (error: unknown) => error instanceof EthereumApiError && error.kind === 'rate-limit' && /Max rate limit reached/.test(error.message));
  await assert.rejects(new EthereumApi(explorer([ok(JSON.stringify({ status: '0', message: 'Invalid address hash', result: null }))]).options).getUsdtBalance(HOLDER), /reported an error: Invalid address hash/);
  await assert.rejects(new EthereumApi(explorer([ok(JSON.stringify({ status: '0', message: 'NOTOK', result: 'Error! Missing Or invalid Action name' }))]).options).getUsdtSent(HOLDER), /reported an error/);

  // A server error or a "slow down" is tried once more after a pause.
  const recovers = explorer([new Response('busy', { status: 503 }), ok(fixture('eth-tokenbalance'))]);
  assert.equal(await new EthereumApi(recovers.options).getUsdtBalance(HOLDER), 129725543659n);
  assert.deepEqual([recovers.asked.length, recovers.waits], [2, [2000]]);

  const stillLimited = explorer([new Response('', { status: 429 }), new Response('', { status: 429 })]);
  await assert.rejects(new EthereumApi(stillLimited.options).getUsdtBalance(HOLDER), (error: unknown) => error instanceof EthereumApiError && error.kind === 'rate-limit');
  assert.equal(stillLimited.asked.length, 2);

  const dropped = explorer([new TypeError('fetch failed'), new TypeError('fetch failed')]);
  await assert.rejects(new EthereumApi(dropped.options).getUsdtBalance(HOLDER), (error: unknown) => error instanceof EthereumApiError && error.kind === 'network' && /could not be reached/.test(error.message));

  // A refusal of the request itself is not repeated.
  const refused = explorer([new Response('no', { status: 403 })]);
  await assert.rejects(new EthereumApi(refused.options).getUsdtBalance(HOLDER), /HTTP 403/);
  assert.equal(refused.asked.length, 1);

  const garbled = explorer([ok('<html>maintenance</html>'), ok('<html>maintenance</html>')]);
  await assert.rejects(new EthereumApi(garbled.options).getUsdtBalance(HOLDER), /could not be read/);
});

test('sends nothing for text that is not an address, or after the deadline', async () => {
  const none = explorer([]);
  await assert.rejects(new EthereumApi(none.options).getUsdtBalance('0x1234'), /Not an Ethereum address/);
  await assert.rejects(new EthereumApi(none.options).getUsdtSent('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK'), /Not an Ethereum address/);
  await assert.rejects(new EthereumApi({ ...none.options, deadline: Date.now() - 1 }).getUsdtBalance(HOLDER), (error: unknown) => error instanceof EthereumApiError && error.kind === 'out-of-time');
  assert.equal(none.asked.length, 0);
});

test('a key is sent when one is set and never shows up in an error', async () => {
  const key = 'SECRETKEY123';
  const withKey = explorer([ok(fixture('eth-tokenbalance')), ok(JSON.stringify({ status: '0', message: 'NOTOK', result: `Invalid API Key ${key}` }))]);
  const api = new EthereumApi({ ...withKey.options, apiKey: ` "${key}" `, apiUrl: 'https://explorer.test/v2/api?chainid=1' });
  await api.getUsdtBalance(HOLDER);
  assert.equal(withKey.asked[0].searchParams.get('apikey'), key, 'quotes and spaces around a pasted key are dropped');
  assert.equal(withKey.asked[0].searchParams.get('chainid'), '1', 'what the address of the service already carries is kept');
  await assert.rejects(api.getUsdtBalance(HOLDER), (error: unknown) => error instanceof Error && !error.message.includes(key) && error.message.includes('[key]'));

  const placeholder = explorer([ok(fixture('eth-tokenbalance'))]);
  await new EthereumApi({ ...placeholder.options, apiKey: 'YOUR_API_KEY_HERE' }).getUsdtBalance(HOLDER);
  assert.equal(placeholder.asked[0].searchParams.get('apikey'), null, 'the placeholder from .env.example counts as no key');
});
