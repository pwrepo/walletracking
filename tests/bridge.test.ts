import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildBridge, otherKey, totalHeld } from '../lib/bridge';
import type { EthereumReader, EthereumTransfer } from '../lib/ethereum';
import { buildExplanation, explanationText } from '../lib/explain';
import { buildExport, exportJson, exportMarkdown } from '../lib/export';
import { buildFacts } from '../lib/facts';
import { buildView } from '../lib/model';
import { refreshBridge } from '../lib/refresh';
import type { BridgeData, Snapshot, Trace } from '../lib/types';
import { validateBridge } from '../lib/validate';

const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8')) as T;
const trace = load<Trace>('trace');
const snapshot = load<Snapshot>('snapshot');
const bridge = load<BridgeData>('bridge');

const CONTRACT = 'TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt';
const RECIPIENT = '0xc8f78e421CC58423045F3339dD58D3484c08D451';
const HOLDER = '0x4FF06c814ee493C083Ca280aca491149176A3225';
const BRIDGE_ON_ETHEREUM = '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0';
const FORWARD = '0xf25573fc50477f4fdee6ea635f274255d1138be2b51182e7e7f901f0f1ea5a1b';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

function make(from: Snapshot = snapshot, data: BridgeData = bridge) {
  const view = buildView(trace, from);
  const facts = buildFacts(trace, view);
  return { view, facts, bridged: buildBridge(view, data, from) };
}

test('the saved bridge file is consistent with the trace', () => {
  assert.deepEqual(validateBridge(bridge, trace), []);
  assert.equal(bridge.contract, CONTRACT);
  // Every balance the saved check holds for another blockchain belongs to a listed wallet.
  const listed = new Set(bridge.wallets.map((wallet) => otherKey(wallet.network, wallet.address)));
  for (const key of Object.keys(snapshot.elsewhere?.balances ?? {})) assert.ok(listed.has(key), key);
});

test('the validator catches what would send a reader to the wrong place', () => {
  const problems = (change: (data: BridgeData) => void) => {
    const copy = structuredClone(bridge);
    change(copy);
    return validateBridge(copy, trace).join('\n');
  };
  assert.match(problems((data) => (data.wallets[1].address = HOLDER.replace('6c81', '6c18'))), /does not match its checksum/);
  assert.match(problems((data) => (data.wallets[1].address = HOLDER.toLowerCase())), /does not match its checksum/, 'lower case carries no checksum, so a typo would go unseen');
  assert.match(problems((data) => (data.crossings[0].deposit = 'f'.repeat(64))), /is not a transaction in trace\.json/);
  assert.match(problems((data) => (data.crossings[0].deposit = 'dcd5140140b9ce28c7b70802687aca406c09976a18dab130b2b8d6cd51fecb20')), /does not pay into the bridge contract/);
  assert.match(problems((data) => (data.crossings[1].deposit = data.crossings[0].deposit)), /a second crossing for transaction/);
  assert.match(problems((data) => (data.crossings[1].amount = '9764.5')), /9764\.5 USDT arrived but only 9764 was sent/);
  assert.match(problems((data) => (data.crossings[1].time = '2026-12-05T09:40:00Z')), /arriving before they were sent/);
  assert.match(problems((data) => (data.crossings[1].hash = '6bcf96be')), /is not a Ethereum transaction hash/);
  assert.match(problems((data) => (data.crossings[2].hash = data.crossings[1].hash)), /is listed twice/);
  assert.match(problems((data) => data.wallets.shift()), /received bridged funds but is not listed under "wallets"/);
  assert.match(problems((data) => data.wallets.push({ ...data.wallets[1] })), /is listed twice/);
  assert.match(problems((data) => (data.moves[0].from = BRIDGE_ON_ETHEREUM)), /the sender .* is not listed under "wallets"/);
  assert.match(problems((data) => (data.moves[0].amount = '1.2345678')), /bad amount/);
  assert.match(problems((data) => (data.wallets[0].network = 'Etherium')), /is not a blockchain this app knows/);
  assert.match(problems((data) => data.wallets.push({ network: 'Bitcoin', address: 'bc1qexampleexampleexampleexample', label: 'Elsewhere', watch: true })), /the check cannot read Bitcoin/);
  assert.match(problems((data) => (data.contract = 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATk')), /Bad bridge contract address/);
  assert.match(problems((data) => (data.contract = '')), /Name the bridge contract/);

  // Nothing bridged is a valid state, and so is a blockchain the check cannot read as long as nothing there is watched.
  assert.deepEqual(validateBridge({ contract: '', crossings: [], wallets: [], moves: [] }, trace), []);
  assert.equal(problems((data) => data.wallets.push({ network: 'Bitcoin', address: 'bc1qexampleexampleexampleexample', label: 'Elsewhere' })), '');
});

test('the view adds up what crossed and what is held on the other side', () => {
  const { view, bridged } = make();
  assert.equal(bridged.contract?.label, 'USDT0 bridge');
  assert.deepEqual(bridged.networks, ['Ethereum']);
  assert.deepEqual(
    bridged.crossings.map((item) => [item.n, item.deposit?.amount, item.crossing.amount, item.sender?.label, item.fromGroup, item.wallet?.label]),
    [
      [1, '100000', '99970', 'Large bridge sender', false, 'Bridge recipient on Ethereum'],
      [2, '9764', '9761.0708', 'Bridge sender (Pool C)', true, 'Bridge recipient on Ethereum'],
      [3, '20000.473', '19994.472859', 'Bridge sender (Pool C)', true, 'Bridge recipient on Ethereum'],
    ],
  );
  assert.equal(bridged.sentByGroup, '29764.473');
  assert.equal(bridged.arrivedFromGroup, '29755.543659');
  assert.equal(bridged.arrivedFromOthers, '99970');
  // What the recipient passed on is exactly what the three crossings brought it.
  assert.equal(bridged.moves[0].amount, '129725.543659');

  assert.deepEqual(bridged.holders.map((wallet) => [wallet.label, wallet.balance?.usdt]), [['Holding wallet on Ethereum', '129725.543659']]);
  assert.equal(bridged.holders[0].url, `https://etherscan.io/address/${HOLDER}`);
  assert.equal(bridged.heldTotal, '129725.543659');
  assert.equal(bridged.watched, 2);
  assert.equal(totalHeld(view, bridged), '291794.156348', 'TRON and Ethereum together');
  assert.equal(bridged.nameOf('ethereum', BRIDGE_ON_ETHEREUM.toLowerCase()), 'USDT0 bridge on Ethereum', 'however the blockchain and the address are written');
  assert.deepEqual([bridged.discovered, bridged.problems, bridged.staleHolders], [[], [], []]);
});

test('a scammer\'s dust does not put a wallet on the freeze list', () => {
  // The recipient was sent 0.0001 USDT by a look-alike address after it had passed everything on.
  const { bridged } = make();
  const recipient = bridged.wallets.find((wallet) => wallet.address === RECIPIENT)!;
  assert.equal(recipient.balance?.usdt, '0.0001');
  assert.equal(recipient.holding, false);

  const refilled: Snapshot = { ...snapshot, elsewhere: { ...snapshot.elsewhere!, balances: { ...snapshot.elsewhere!.balances, [otherKey('Ethereum', RECIPIENT)]: { usdt: '156142.982564' } } } };
  const later = make(refilled).bridged;
  assert.deepEqual(later.holders.map((wallet) => wallet.label), ['Bridge recipient on Ethereum', 'Holding wallet on Ethereum'], 'largest first');
  assert.equal(later.heldTotal, '285868.526223');
});

test('a wallet whose owner is uncertain is kept out of the total', () => {
  const data = structuredClone(bridge);
  data.wallets[1].uncertain = true;
  const { bridged } = make(snapshot, data);
  assert.deepEqual([bridged.holders.length, bridged.heldTotal, bridged.uncertain.length, bridged.uncertainTotal], [0, '0', 1, '129725.543659']);
});

function reader(chain: { balances: Record<string, bigint>; sent: EthereumTransfer[]; fail?: 'balance' | 'sent' }) {
  const asked: string[] = [];
  const api: EthereumReader = {
    async getUsdtBalance(address) {
      asked.push(`balance ${address}`);
      if (chain.fail === 'balance') throw Object.assign(new Error('The Ethereum explorer is limiting requests (HTTP 429).'), { kind: 'rate-limit' });
      return chain.balances[address] ?? 0n;
    },
    async getUsdtSent(address, query) {
      asked.push(`sent ${address} since ${query?.since ?? 0}`);
      if (chain.fail === 'sent') throw new Error('The Ethereum explorer did not answer in time.');
      return chain.sent.filter((item) => item.from === address && item.timestamp > (query?.since ?? 0));
    },
  };
  return { api, asked };
}

test('the check reads the watched wallets on Ethereum and finds what they sent', async () => {
  const onward: EthereumTransfer = { hash: hash(7), timestamp: Date.parse('2026-12-06T03:10:11Z'), from: HOLDER, to: BRIDGE_ON_ETHEREUM, raw: 129725543659n };
  const known: EthereumTransfer = { hash: FORWARD, timestamp: Date.parse('2026-12-05T13:05:59Z'), from: RECIPIENT, to: HOLDER, raw: 129725543659n };
  const { api, asked } = reader({ balances: { [HOLDER]: 0n, [RECIPIENT]: 100n }, sent: [onward, known] });
  const elsewhere = await refreshBridge(bridge, snapshot, { ethereum: api });

  assert.deepEqual(elsewhere.balances, { [otherKey('Ethereum', RECIPIENT)]: { usdt: '0.0001' }, [otherKey('Ethereum', HOLDER)]: { usdt: '0' } });
  assert.deepEqual(elsewhere.discovered, [{ network: 'Ethereum', hash: hash(7), time: '2026-12-06T03:10:11Z', from: HOLDER, to: BRIDGE_ON_ETHEREUM, amount: '129725.543659', discovered: true }]);
  assert.deepEqual(elsewhere.errors, []);
  // Balances come first. The recipient is only asked for what it sent after the transfer the file already has.
  assert.deepEqual(asked, [`balance ${RECIPIENT}`, `balance ${HOLDER}`, `sent ${RECIPIENT} since ${Date.parse('2026-12-05T13:05:59Z')}`, `sent ${HOLDER} since 0`]);

  // On the page: the wallet has left the freeze list, and the movement is named and waiting for review.
  const { bridged } = make({ ...snapshot, checkedAt: '2026-12-06T03:30:00Z', elsewhere });
  assert.deepEqual([bridged.holders.length, bridged.heldTotal], [0, '0']);
  assert.equal(bridged.discovered.length, 1);
  assert.equal(bridged.nameOf(bridged.discovered[0].network, bridged.discovered[0].to), 'USDT0 bridge on Ethereum');

  // The next check does not find it a second time, and drops it once it is in the file.
  const again = await refreshBridge(bridge, { ...snapshot, elsewhere }, { ethereum: reader({ balances: {}, sent: [onward] }).api });
  assert.equal(again.discovered.length, 1);
  const reviewed: BridgeData = { ...bridge, moves: [...bridge.moves, { network: 'Ethereum', hash: hash(7), time: '2026-12-06T03:10:11Z', from: HOLDER, to: BRIDGE_ON_ETHEREUM, amount: '129725.543659' }] };
  assert.deepEqual((await refreshBridge(reviewed, { ...snapshot, elsewhere }, { ethereum: reader({ balances: {}, sent: [onward] }).api })).discovered, []);
});

test('a balance that could not be read keeps its last figure, marked with when it was read', async () => {
  const limited = await refreshBridge(bridge, snapshot, { ethereum: reader({ balances: {}, sent: [], fail: 'balance' }).api });
  assert.deepEqual(limited.balances[otherKey('Ethereum', HOLDER)], { usdt: '129725.543659', asOf: snapshot.checkedAt });
  assert.deepEqual(
    limited.errors.map((error) => [error.address, error.what, error.kind]),
    [
      [RECIPIENT, 'balance', 'rate-limit'],
      [HOLDER, 'balance', 'rate-limit'],
    ],
  );
  const { bridged } = make({ ...snapshot, checkedAt: '2026-12-06T01:00:00Z', elsewhere: limited });
  assert.deepEqual(bridged.staleHolders.map((wallet) => wallet.label), ['Holding wallet on Ethereum']);
  assert.equal(bridged.heldTotal, '129725.543659', 'a stale figure still counts, and is flagged rather than dropped');

  const slow = await refreshBridge(bridge, snapshot, { ethereum: reader({ balances: { [HOLDER]: 5n }, sent: [], fail: 'sent' }).api });
  assert.deepEqual(slow.balances[otherKey('Ethereum', HOLDER)], { usdt: '0.000005' }, 'the balance was read even though the movements were not');
  assert.deepEqual(slow.errors.map((error) => error.what), ['movements', 'movements']);

  // No reader for the blockchain: said plainly, once per wallet.
  const none = await refreshBridge(bridge, null, {});
  assert.deepEqual(none.errors.map((error) => error.message), ['No reader is set up for Ethereum.', 'No reader is set up for Ethereum.']);
  assert.deepEqual(none.balances, {});
});

test('the explanation covers the bridge and the wallet on the other side', () => {
  const { view, facts, bridged } = make();
  const sections = buildExplanation(facts, view.wallets, { bridge: bridged });
  const text = explanationText(sections, 'Explanation');
  assert.deepEqual(sections.map((section) => section.id), ['brief', 'identifiers', 'path', 'pattern', 'destinations', 'actions', 'limits']);
  assert.match(text, /On 5 Dec 2026, 29,764\.47 USDT from the group's wallets left TRON through a bridge to Ethereum\. At the last check, 1 wallet there held 129,725\.54 USDT\. Tether issues USDT on Ethereum too/);
  assert.match(text, /2 wallets tied to the group held 162,068\.61 USDT/, 'the TRON figure is still given on its own');
  assert.ok(text.includes(`Bridge contract on TRON: ${CONTRACT}`));
  assert.ok(text.includes(`Ethereum address holding bridged USDT: ${HOLDER}`));
  assert.match(text, /Where: Sent through a bridge to Ethereum \| USDT: 29,764\.47 \| When: 5 Dec 2026 \| What that means: 2 payments .* 29,755\.54 USDT arrived after the bridge's fee/);
  assert.match(text, /Where: Held as USDT on Ethereum \| USDT: 129,725\.54 .* The figure includes USDT that reached the same address through the bridge from a wallet this trace does not tie to the drains\./);
  assert.match(text, /Tether, on Ethereum\. Tether issues USDT on Ethereum as well and can freeze it at an address there\./);
  assert.ok(text.includes(`- Wallet: Holding wallet on Ethereum | Blockchain: Ethereum | Address: ${HOLDER} | USDT: 129,725.543659 | Why it is tied to the group:`));
  assert.ok(text.includes('Total in 1 wallet | USDT: 129,725.543659'));
  assert.match(text, /The bridge\. The funds crossed through a smart contract \(TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt on TRON\), not a company/);
  assert.match(text, /The table also lists 1 payment from a wallet this trace does not tie to the group, because it went to the same address\./);
  assert.ok(text.includes(`| Arrived on: Ethereum | Paid to: ${RECIPIENT} | USDT arrived: 9,761.0708 | Transaction there: 0x6bcf96be7702c4fadb3b9a6756a1c3363886e42b6b332c1f47c0846bffbec232`));
  assert.ok(text.includes('Sent by: Large bridge sender, not tied to the group'));
  assert.ok(text.includes(`| From: ${RECIPIENT} | To: ${HOLDER} | Transaction: ${FORWARD}`));
  assert.match(text, /It shows movements recorded on the public TRON blockchain and, for funds that crossed the bridge, on Ethereum\./);
  assert.match(text, /Ethereum addresses and transactions can be looked up on Etherscan\./);
  assert.doesNotMatch(text, /\b[Mm]y\b/, 'written for someone else to read');
  assert.doesNotMatch(text, /undefined|NaN|\[object/);

  // Links go to the explorer of the blockchain the address is on.
  const cells = sections.flatMap((section) => section.blocks).flatMap((block) => (block.kind === 'table' ? block.rows.flat() : []));
  const linkOf = (value: string) => cells.flatMap((cell) => (typeof cell !== 'string' && cell.text === value ? [cell.href] : []))[0];
  assert.equal(linkOf(HOLDER), `https://etherscan.io/address/${HOLDER}`);
  assert.equal(linkOf(FORWARD), `https://etherscan.io/tx/${FORWARD}`);
  assert.equal(linkOf(CONTRACT), `https://tronscan.org/address/${CONTRACT}/transactions`);
});

test('without a bridge the explanation says nothing about one', () => {
  const { view, facts } = make();
  const plain = explanationText(buildExplanation(facts, view.wallets), 'Explanation');
  assert.doesNotMatch(plain, /Ethereum address holding|Sent through a bridge|The bridge\./);
  assert.match(plain, /It shows movements recorded on the public TRON blockchain\. Anyone can check/);
  const empty = buildBridge(view, { contract: '', crossings: [], wallets: [], moves: [] }, snapshot);
  assert.equal(explanationText(buildExplanation(facts, view.wallets, { bridge: empty }), 'Explanation'), plain);
});

test('a movement on Ethereum that nobody has reviewed is mentioned and not counted', () => {
  const found: Snapshot = {
    ...snapshot,
    elsewhere: { ...snapshot.elsewhere!, discovered: [{ network: 'Ethereum', hash: hash(9), time: '2026-12-06T03:10:11Z', from: HOLDER, to: BRIDGE_ON_ETHEREUM, amount: '500', discovered: true }] },
  };
  const { view, facts, bridged } = make(found);
  assert.equal(bridged.moves.length, 1);
  assert.match(explanationText(buildExplanation(facts, view.wallets, { bridge: bridged }), 'Explanation'), /found 1 movement of USDT out of these wallets that is not in the saved trace yet/);
  const data = buildExport(trace, view, facts, undefined, bridged);
  assert.equal(data.bridge?.transfers.length, 1, 'not mixed in with the reviewed transfers');
  assert.deepEqual(data.bridge?.notYetReviewed.map((row) => [row.hash, row.toLabel]), [[hash(9), 'USDT0 bridge on Ethereum']]);
  assert.ok(exportMarkdown(data).includes('Found by the latest check and not yet reviewed:'));
});

test('the raw data file has a part for the bridged funds', () => {
  const { view, facts, bridged } = make();
  const data = buildExport(trace, view, facts, undefined, bridged);
  const part = data.bridge!;
  assert.equal(part.contractOnTron, CONTRACT);
  assert.deepEqual(part.explorers, [{ blockchain: 'Ethereum', name: 'Etherscan', addressPage: 'https://etherscan.io/address/{address}', transactionPage: 'https://etherscan.io/tx/{hash}' }]);
  assert.deepEqual([part.usdtSentByGroupWallets, part.usdtArrivedFromGroupWallets, part.usdtArrivedFromOtherWallets], ['29764.473', '29755.543659', '99970']);
  assert.deepEqual(
    part.crossings.map((row) => [row.n, row.sentTime, row.usdtSent, row.sentFrom, row.senderTiedToGroup, row.paidTo, row.usdtArrived, row.arrivedTime]),
    [
      [1, '2026-12-02T00:39:33Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', false, RECIPIENT, '99970', '2026-12-02T00:41:35Z'],
      [2, '2026-12-05T09:43:09Z', '9764', 'TUfKoEqkFTzdEAxYtspj6acZzeytzJ2hdb', true, RECIPIENT, '9761.0708', '2026-12-05T09:45:11Z'],
      [3, '2026-12-05T09:46:33Z', '20000.473', 'TUfKoEqkFTzdEAxYtspj6acZzeytzJ2hdb', true, RECIPIENT, '19994.472859', '2026-12-05T09:48:35Z'],
    ],
  );
  assert.deepEqual(part.heldNow.wallets.map((wallet) => [wallet.blockchain, wallet.address, wallet.usdt, wallet.balanceReadAt]), [['Ethereum', HOLDER, '129725.543659', snapshot.checkedAt]]);
  assert.equal(part.heldNow.totalUsdt, '129725.543659');
  assert.deepEqual(part.transfers.map((row) => [row.hash, row.fromLabel, row.toLabel, row.usdt]), [[FORWARD, 'Bridge recipient on Ethereum', 'Holding wallet on Ethereum', '129725.543659']]);
  assert.deepEqual(
    [data.summary.figures.usdtBridgedByGroupWallets, data.summary.figures.usdtHeldNowOnOtherBlockchains, data.summary.figures.walletsHoldingUsdtOnOtherBlockchains, data.summary.figures.usdtHeldNowByGroup],
    ['29764.473', '129725.543659', 1, '162068.612689'],
  );
  assert.ok(data.howToRead.some((line) => line.includes('"bridge" is the exception')));

  const markdown = exportMarkdown(data);
  assert.ok(markdown.includes('\n## Funds bridged to another blockchain\n'));
  for (const value of [CONTRACT, RECIPIENT, HOLDER, FORWARD, '0x6bcf96be7702c4fadb3b9a6756a1c3363886e42b6b332c1f47c0846bffbec232', '7ec685e9f839ad101d2dc06162938ae806b6d810c0a063f1f594523554c3ecc3']) {
    assert.ok(markdown.includes(value), value);
  }
  assert.doesNotMatch(markdown, /undefined|NaN|\[object|null/);
  assert.doesNotMatch(markdown, /\b[Mm]y\b/);
  // Every table keeps one cell per column.
  let columns = 0;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('| ')) columns = 0;
    else {
      const cells = line.slice(2, -2).split(/(?<!\\) \| /).length;
      if (columns === 0) columns = cells;
      assert.equal(cells, columns, line.slice(0, 80));
    }
  }
  assert.deepEqual(JSON.parse(exportJson(data)), JSON.parse(JSON.stringify(data)));
  assert.equal(exportJson(buildExport(trace, view, facts, undefined, bridged)), exportJson(data), 'the same data always gives the same file');

  // Without a bridge the file is as it was.
  assert.equal(buildExport(trace, view, facts).bridge, undefined);
  assert.ok(!exportMarkdown(buildExport(trace, view, facts)).includes('Funds bridged'));
});
