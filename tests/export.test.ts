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
  assert.equal(data.transfers.length, 310);
  assert.equal(data.summedRows.length, 86);
  assert.deepEqual(new Set(data.transfers.map((row) => row.hash)).size, 310, 'no hash twice');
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
  assert.equal(data.heldNow.totalUsdt, '32517.880949');
  assert.equal(sumAmounts(data.heldNow.wallets.map((wallet) => wallet.usdt)), data.heldNow.totalUsdt);
  assert.deepEqual(
    data.heldNow.wallets.map((wallet) => wallet.label),
    ['Pool T', 'Consolidation wallet'],
  );
  assert.deepEqual(
    data.heldNow.ownerUncertain.map((wallet) => wallet.address),
    ['TAEdQ9UvzUs9ximLTGQ6szHQhakGSbZsNR', 'TVmXdBPqUn6xNKxdjkbJjJV9Js68ZQc1x5', 'TEixWXn4VQkHjjU9rrZLvSj594PAqZUi2w', 'TQyeYUrSh62kWfTyiYTNeM3h1oEfuzMwN4', 'TXY34okj1wMbtFKAhrW6YwxZzBfPAavt5h', 'TKodFM52omn8daLcqjebhWsfMg6g69uy7j'],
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
  assert.equal(data.pattern.drains.length, 31);
  assert.equal(data.pattern.drains.filter((row) => row.reportingVictim).length, 1);
  assert.equal(data.pattern.drains.filter((row) => row.secondsAfterTopUp === null).length, 4);
  assert.equal(data.pattern.collectorsEmptiedAfterTopUp.length, 15);
  assert.equal(data.reportingVictimPath.length, 5);
  assert.ok(data.reportingVictimPath[1].what.includes('TJLuq35BM5JQnfnYazRFoPnc6LptYrPzyz'), 'sentences in the file give addresses in full');
  assert.equal(data.summary.figures.usdtTakenFromReportingVictim, '11764.45');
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
  assert.equal(data.transfers.length, 310, 'not mixed in with the reviewed transfers');
  assert.ok(exportMarkdown(data).includes('## Movements found by the latest check and not yet reviewed'));
  assert.ok(!exportMarkdown(make()).includes('not yet reviewed\n'));
});
