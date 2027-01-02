import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isTronAddress } from '../lib/address';
import { buildExport, exportJson, exportMarkdown } from '../lib/export';
import { buildFacts } from '../lib/facts';
import { sumAmounts } from '../lib/format';
import { buildView } from '../lib/model';
import type { Snapshot, Trace } from '../lib/types';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');

function make(fromTrace: Trace = trace, fromSnapshot: Snapshot = snapshot) {
  const view = buildView(fromTrace, fromSnapshot);
  return buildExport(fromTrace, view, buildFacts(fromTrace, view));
}

/** Rows of every Markdown table, split on the pipes that are not escaped. */
function tables(markdown: string): string[][][] {
  const found: string[][][] = [];
  let current: string[][] | null = null;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('| ')) {
      current ??= found[found.push([]) - 1];
      current.push(line.slice(2, -2).split(/(?<!\\) \| /));
    } else {
      current = null;
    }
  }
  return found;
}

test('the export holds every wallet and every transfer once', () => {
  const data = make();
  assert.equal(data.wallets.length, trace.wallets.length);
  assert.equal(data.transfers.length + data.summedRows.length, trace.transfers.length);
  assert.equal(data.transfers.length, 419);
  assert.equal(data.summedRows.length, 138);
  assert.deepEqual(new Set(data.transfers.map((row) => row.hash)).size, 419, 'no hash twice');
  for (const row of data.transfers) {
    assert.match(row.hash, /^[0-9a-f]{64}$/);
    assert.ok(row.from && isTronAddress(row.from), `from of ${row.hash}`);
    assert.ok(row.to && isTronAddress(row.to), `to of ${row.hash}`);
    assert.match(row.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  }
  for (const wallet of data.wallets) {
    if (wallet.address) assert.ok(isTronAddress(wallet.address), wallet.address);
  }
  assert.deepEqual(
    data.transfers.map((row) => row.time),
    [...data.transfers.map((row) => row.time)].sort(),
    'oldest first',
  );
});

test('summed rows say whether their transfers are also listed one by one', () => {
  const data = make();
  const repeated = data.summedRows.filter((row) => row.alsoListedSingly);
  assert.equal(repeated.length, 6);
  // The three FixedFloat sums add up to exactly the 29 orders that are listed singly.
  const orderSums = repeated.filter((row) => row.type === 'FixedFloat order');
  assert.equal(sumAmounts(orderSums.map((row) => row.amount)), data.fixedFloat.totalUsdt);
  assert.equal(orderSums.reduce((count, row) => count + (row.transfersSummed ?? 0), 0), data.fixedFloat.orders.length);
  assert.ok(data.summedRows.some((row) => !row.alsoListedSingly && row.from === null), 'a sum over several wallets has no single address');
});

test('the parts written for Tether and for FixedFloat are complete', () => {
  const data = make();
  assert.equal(data.heldNow.totalUsdt, '37402.624726');
  assert.equal(sumAmounts(data.heldNow.wallets.map((wallet) => wallet.usdt)), data.heldNow.totalUsdt);
  assert.deepEqual(
    data.heldNow.wallets.map((wallet) => wallet.label),
    ['Consolidation wallet 4', 'Pool AB', 'Collector', 'Pool AA', 'Pool Z', 'Collector', 'TRX sweep wallet 2'],
  );
  assert.deepEqual(
    data.heldNow.ownerUncertain.map((wallet) => wallet.address),
    ['TEixWXn4VQkHjjU9rrZLvSj594PAqZUi2w', 'TKodFM52omn8daLcqjebhWsfMg6g69uy7j', 'TJv45nyLGrLUWdbFqXHkmwJYjHkJxUnmDK'],
  );

  assert.equal(data.fixedFloat.hotWallet, 'TDoXUNZ6PajKuiUkcYg3EDSV9bnqGqsbcf');
  assert.equal(data.fixedFloat.orders.length, 29);
  assert.equal(sumAmounts(data.fixedFloat.orders.map((order) => order.usdt)), '251121.59');
  assert.equal(data.fixedFloat.orders.filter((order) => order.reportingVictimFunds).length, 14);
  for (const order of data.fixedFloat.orders) {
    assert.match(order.hash, /^[0-9a-f]{64}$/);
    assert.ok(order.depositAddress && isTronAddress(order.depositAddress));
    assert.ok(order.sentFrom && isTronAddress(order.sentFrom));
  }
  assert.equal(new Set(data.fixedFloat.orders.map((order) => order.depositAddress)).size, 29, 'each order has its own deposit address');
});

test('the pattern tables match the facts', () => {
  const data = make();
  assert.equal(data.pattern.feeWallet, 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK');
  assert.equal(data.pattern.drains.length, 46);
  assert.equal(data.pattern.drains.filter((row) => row.reportingVictim).length, 1);
  assert.equal(data.pattern.drains.filter((row) => row.secondsAfterTopUp === null).length, 18);
  assert.equal(data.pattern.collectorsEmptiedAfterTopUp.length, 20);
  assert.equal(data.reportingVictimPath.length, 5);
  assert.ok(data.reportingVictimPath[1].what.includes('TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz'), 'sentences in the file give addresses in full');
  assert.equal(data.summary.figures.usdtTakenFromReportingVictim, '11764.45');
});

test('the takeovers have their own part, and it matches the facts', () => {
  const data = make();
  const taken = data.takeovers!;
  assert.equal(taken.wallets.length, 66);
  assert.deepEqual([taken.usdtMovedOutAfterwards, taken.walletsEmptiedAfterwards], ['1114424.641575', 64]);
  assert.equal(sumAmounts(taken.movedOut.map((row) => row.usdt)), taken.usdtMovedOutAfterwards);
  assert.equal(taken.movedOut.reduce((count, row) => count + row.walletsEmptied, 0), taken.walletsEmptiedAfterwards);
  assert.equal(taken.keyHolders.reduce((count, row) => count + row.wallets, 0), taken.wallets.length);
  for (const row of taken.wallets) {
    assert.ok(isTronAddress(row.wallet) && isTronAddress(row.keyHolder) && row.wallet !== row.keyHolder, row.wallet);
    assert.match(row.keyChangeHash, /^[0-9a-f]{64}$/);
    assert.match(row.keysReplaced, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.ok(row.listedAs, `${row.wallet} is listed under a wallet or a group`);
    // The fee is there in full or not at all, and it was sent before the change.
    assert.equal(row.feeSentBy === null, row.feeHash === null);
    assert.equal(row.feeTime === null, row.feeHash === null);
    if (row.feeTime) assert.ok(row.feeTime <= row.keysReplaced, row.wallet);
  }
  assert.equal(taken.wallets.filter((row) => row.feeHash).length, 42);
  assert.deepEqual(
    taken.feeWallets.map((row) => [row.address, row.label, row.takeoversPaidFor, row.trxFromGroupWallets, row.fundedBy.map((item) => item.trx)]),
    [['TCwy7pvVQxU4JzNnLy3pd5EcpjCKsDvt5b', 'Takeover fee wallet', 42, '11000', ['5000', '3000', '3000']]],
  );
  assert.deepEqual([data.summary.figures.walletsTakenOver, data.summary.figures.usdtMovedOutOfTakenOverWallets], [66, '1114424.641575']);
  // The drains say which of them followed a takeover, and those are the rows of the part.
  const after = data.pattern.drains.filter((row) => row.keysReplacedFirst);
  assert.equal(after.length, 14);
  assert.deepEqual(after.map((row) => row.drainTime), taken.movedOut.map((row) => row.time));
  assert.ok(after.every((row) => row.topUpTime === null));
  // What Tether has frozen is listed apart from what a freeze request would name.
  assert.deepEqual(
    data.heldNow.alreadyFrozenByTether.map((row) => [row.address, row.frozenSince, row.freezeHash, row.usdt, row.readAt]),
    [['TMdrWmSDXFuVujjHMHGXiYsJizVU5a77aN', '2025-11-20T19:28:51Z', '125a1821f90625f711416dc2e0ae3a431f4adf06d07a65aa62c6c4fa79641d62', '72932.798734', '2027-01-02T01:38:09Z']],
  );
  assert.ok(!data.heldNow.wallets.some((row) => row.address === 'TMdrWmSDXFuVujjHMHGXiYsJizVU5a77aN'));

  const markdown = exportMarkdown(data);
  assert.ok(markdown.includes('## Wallets that were taken over'));
  assert.ok(markdown.includes('66 wallets. 1114424.641575 USDT was moved out of 64 of them after the change.'));
  assert.ok(markdown.includes('Already frozen: the USDT contract reports these addresses as blacklisted'));
  assert.ok(markdown.includes('| Wallets taken over | 66 |'));

  // A trace without takeovers has no such part.
  const plain = make({ ...trace, takeovers: undefined, wallets: trace.wallets.map((wallet) => ({ ...wallet, frozen: undefined })) });
  assert.equal(plain.takeovers, undefined);
  assert.deepEqual(plain.heldNow.alreadyFrozenByTether, []);
  assert.ok(plain.pattern.drains.every((row) => !row.keysReplacedFirst));
  assert.ok(!exportMarkdown(plain).includes('## Wallets that were taken over'));
  assert.ok(!exportMarkdown(plain).includes('Already frozen'));
});

test('JSON is the export as it is, and the same data always gives the same file', () => {
  const data = make();
  assert.deepEqual(JSON.parse(exportJson(data)), JSON.parse(JSON.stringify(data)));
  assert.equal(exportJson(make()), exportJson(data));
  assert.equal(exportMarkdown(make()), exportMarkdown(data));
});

test('Markdown carries the same data in well-formed tables', () => {
  const data = make();
  const markdown = exportMarkdown(data);
  for (const heading of ['How to read this file', 'Summary', 'Key identifiers', 'USDT held now by wallets tied to the group', 'FixedFloat orders', 'What ties the wallets together', 'All wallets', 'All single transfers', 'Summed rows', 'Glossary']) {
    assert.ok(markdown.includes(`\n## ${heading}\n`), heading);
  }
  for (const row of data.transfers) assert.ok(markdown.includes(row.hash), row.hash);
  for (const wallet of data.wallets) {
    if (wallet.address) assert.ok(markdown.includes(wallet.address), wallet.address);
  }
  const all = tables(markdown);
  assert.ok(all.length >= 14);
  for (const rows of all) {
    const columns = rows[0].length;
    assert.ok(rows.every((row) => row.length === columns), `a table under "${rows[0].join(', ')}" has a row with the wrong number of cells`);
  }
  const transfers = all.find((rows) => rows[0].join() === ['#', 'Time (UTC)', 'Type', 'Amount', 'Token', 'From', 'To', 'Transaction hash', "Reporting victim's funds", 'Note'].join())!;
  assert.equal(transfers.length, 2 + data.transfers.length, 'a head row, a rule and one row per transfer');
  // Whole words only: a base58 address can hold these letters by chance, as TGeeZuXFnGdiFrka1W4eNaNz9xAxMQyJe8 does.
  assert.doesNotMatch(markdown, /\bundefined\b|\bNaN\b|\[object|\bnull\b/);
});

test('the file is written for other readers and names no person', () => {
  const markdown = exportMarkdown(make());
  const json = exportJson(make());
  for (const text of [markdown, json]) {
    assert.doesNotMatch(text, /\b[Mm]y\b/);
    assert.doesNotMatch(text, /@/, 'no email address');
    assert.ok(text.includes("Reporting victim's wallet"));
  }
});

test('a note cannot break a table', () => {
  const awkward: Trace = {
    ...trace,
    wallets: trace.wallets.map((wallet) => (wallet.role === 'fee' ? { ...wallet, note: 'First line | with a pipe\nand a second line' } : wallet)),
  };
  const markdown = exportMarkdown(make(awkward));
  assert.ok(markdown.includes('First line \\| with a pipe and a second line'));
  for (const rows of tables(markdown)) assert.ok(rows.every((row) => row.length === rows[0].length));
});

test('movements nobody has reviewed get their own section', () => {
  const found: Snapshot = {
    ...snapshot,
    discovered: [{ id: 'f'.repeat(64), hash: 'f'.repeat(64), time: '2026-12-05T02:10:14Z', from: 'TQgKQFCHdFUL5nnkh8mprpDVcRstbtjH1S', to: 'TTW9cvje8J4LFY9mxcD3hXeJJGZdyy45zg', amount: '100', token: 'USDT', tag: 'move', discovered: true }],
  };
  const data = make(trace, found);
  assert.equal(data.notYetReviewed.length, 1);
  assert.equal(data.transfers.length, 419, 'not mixed in with the reviewed transfers');
  assert.ok(exportMarkdown(data).includes('## Movements found by the latest check and not yet reviewed'));
  assert.ok(!exportMarkdown(make()).includes('not yet reviewed\n'));
});
