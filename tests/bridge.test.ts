import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildBridge, otherKey, totalHeld } from '../lib/bridge';
import type { EthereumReader, EthereumTransfer } from '../lib/ethereum';
import { buildExplanation, explanationText } from '../lib/explain';
import { buildExport, exportJson, exportMarkdown } from '../lib/export';
import { buildFacts } from '../lib/facts';
import { sumAmounts } from '../lib/format';
import { freezeListText } from '../lib/freeze';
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
const RECIPIENT_2 = '0xF319a39059A1394A47b68Bd192d9d1fa27C1e3ea';
const HOLDER_2 = '0x7e0359bd91ACb8b53D5A2Ef596bEE6750776e27F';
const BRIDGE_ON_ETHEREUM = '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0';
const FORWARD = '0xf25573fc50477f4fdee6ea635f274255d1138be2b51182e7e7f901f0f1ea5a1b';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

function make(from: Snapshot = snapshot, data: BridgeData = bridge, of: Trace = trace) {
  const view = buildView(of, from);
  const facts = buildFacts(of, view);
  return { view, facts, bridged: buildBridge(view, data, from) };
}

/**
 * The saved trace with the large bridge sender counted as a third party, as it was until 17 Dec.
 * Every sender of a crossing in the saved trace is tied to the group, so a test of payments from outside uses this.
 */
const OUTSIDE: Trace = { ...trace, wallets: trace.wallets.map((wallet) => (wallet.id === 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3' ? { ...wallet, role: 'service' as const } : wallet)) };

/**
 * The saved check with other figures for wallets on Ethereum. In the saved check everything that
 * crossed has moved on, so a test that needs USDT held there says which wallet holds how much.
 */
function holding(usdt: Record<string, string>, from: Snapshot = snapshot): Snapshot {
  const elsewhere = from.elsewhere!;
  const balances = { ...elsewhere.balances };
  for (const [address, amount] of Object.entries(usdt)) balances[otherKey('Ethereum', address)] = { usdt: amount };
  return { ...from, elsewhere: { ...elsewhere, balances } };
}
/** As it stood on 5 Dec, before the holding wallet paid everything back into the bridge. */
const HELD = holding({ [HOLDER]: '129725.543659' });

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
      [1, '15057.62', '15053.102714', 'Bridge sender (1 Dec)', true, 'Bridge recipient on Ethereum 14'],
      [2, '40000', '39988', 'Bridge sender (1 Dec)', true, 'Bridge recipient on Ethereum 14'],
      [3, '100000', '99970', 'Bridge sender (1 Dec)', true, 'Bridge recipient on Ethereum 14'],
      [4, '10000', '9997', 'Large bridge sender', true, 'Bridge recipient on Ethereum 8'],
      [5, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum 8'],
      [6, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum 9'],
      [7, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum 10'],
      [8, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum 11'],
      [9, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum 12'],
      [10, '100000', '99970', 'Large bridge sender', true, 'Bridge recipient on Ethereum'],
      [11, '78122.517986', '78099.081231', 'Large bridge sender', true, 'Bridge recipient on Ethereum 13'],
      [12, '9764', '9761.0708', 'Bridge sender (Pool C)', true, 'Bridge recipient on Ethereum'],
      [13, '20000.473', '19994.472859', 'Bridge sender (Pool C)', true, 'Bridge recipient on Ethereum'],
      [14, '70189.839516', '70168.782565', 'Bridge staging wallet', true, 'Payout wallet on Ethereum 1'],
      [15, '100000', '99970', 'Bridge staging wallet', true, 'Payout wallet on Ethereum 2'],
      [16, '92000', '91972.4', 'Bridge sender (other funds)', true, 'Bridge recipient on Ethereum 2'],
      [17, '61577.32065', '61558.847454', 'Bridge sender (Pool M)', true, 'Bridge recipient on Ethereum 2'],
      [18, '43674.578129', '43661.475756', 'Bridge sender (consolidation 3)', true, 'Bridge recipient on Ethereum 3'],
      [19, '91034.830705', '91007.520256', 'Bridge sender (15 Dec)', true, 'Bridge recipient on Ethereum 4'],
      [20, '95064', '95035.4808', 'Bridge sender 1 (Pool S)', true, 'Bridge recipient on Ethereum 5'],
      [21, '98572', '98542.4284', 'Bridge sender 2 (Pool S)', true, 'Bridge recipient on Ethereum 6'],
      [22, '43589.87', '43576.793039', 'Bridge sender 3 (Pool S)', true, 'Bridge recipient on Ethereum 7'],
      [23, '86822.876368', '86796.829506', 'Bridge sender (18 Dec)', true, 'Bridge recipient on Ethereum 15'],
      [24, '57126.97', '57109.831909', 'Bridge sender (19 Dec)', true, 'Bridge recipient on Ethereum 16'],
      [25, '60000', '59982', 'Bridge sender (19 Dec)', true, 'Bridge recipient on Ethereum 16'],
      [26, '17914.235177', '17908.860907', 'Bridge sender (22 Dec)', true, 'Bridge recipient on Ethereum 17'],
      [27, '100000', '99970', 'Bridge sender (22 Dec)', true, 'Bridge recipient on Ethereum 17'],
      [28, '150000', '149955', 'Bridge sender (22 Dec)', true, 'Bridge recipient on Ethereum 18'],
      [29, '5476.005396', '5474.362595', 'Payout wallet 17', true, 'Bridge recipient on Ethereum 19'],
      [30, '70000', '69979', 'Payout wallet 17', true, 'Bridge recipient on Ethereum 19'],
      [31, '84641.335247', '84615.942847', 'Bridge sender (25 Dec)', true, 'Bridge recipient on Ethereum 20'],
    ],
  );
  assert.equal(bridged.sentByGroup, '2200628.472174');
  assert.equal(bridged.arrivedFromGroup, '2199968.283638');
  assert.equal(bridged.arrivedFromOthers, '0');
  // A payment by a wallet the trace does not tie to the group is listed and kept out of the group's figures.
  const outside = make(snapshot, bridge, OUTSIDE).bridged;
  assert.deepEqual(outside.crossings.filter((item) => !item.fromGroup).map((item) => item.n), [4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual([outside.groupCrossings.length, outside.sentByGroup, outside.arrivedFromGroup, outside.arrivedFromOthers], [23, '1512505.954188', '1512052.202407', '687916.081231']);
  // What each recipient passed on is exactly what its crossings brought it.
  assert.equal(bridged.moves.find((move) => move.hash === FORWARD)?.amount, sumAmounts(['99970', '9761.0708', '19994.472859']));
  assert.equal(bridged.moves.find((move) => move.from === RECIPIENT_2)?.amount, sumAmounts(['91972.4', '61558.847454']));

  // In the saved check nothing is held on Ethereum: all of it was sent back or paid on.
  assert.deepEqual([bridged.holders, bridged.heldTotal], [[], '0']);
  assert.equal(bridged.watched, 4);
  assert.equal(totalHeld(view, bridged), '37402.624726', 'so the total is what is held on TRON');
  assert.equal(bridged.nameOf('ethereum', BRIDGE_ON_ETHEREUM.toLowerCase()), 'USDT0 bridge on Ethereum', 'however the blockchain and the address are written');
  assert.deepEqual([bridged.discovered, bridged.problems, bridged.staleHolders], [[], [], []]);

  // A wallet that holds USDT there is listed and counted.
  const held = make(HELD);
  assert.deepEqual(held.bridged.holders.map((wallet) => [wallet.label, wallet.balance?.usdt]), [['Holding wallet on Ethereum', '129725.543659']]);
  assert.equal(held.bridged.holders[0].url, `https://etherscan.io/address/${HOLDER}`);
  assert.equal(held.bridged.heldTotal, '129725.543659');
  assert.equal(totalHeld(held.view, held.bridged), '167128.168385', 'TRON and Ethereum together');
});

test('the view follows the funds back through the bridge', () => {
  const { view, bridged } = make();
  // What the bridge's contract paid out on TRON is what was paid into the bridge on Ethereum, less its fee.
  assert.equal(bridged.returned.length, 34);
  assert.equal(bridged.returnedTotal, '2112787.65712');
  for (const transfer of bridged.returned) {
    assert.deepEqual([transfer.from, transfer.token], [CONTRACT, 'USDT']);
    assert.match(transfer.note ?? '', /^Came back from Ethereum\. 0x[0-9a-fA-F]{40} paid [\d,.]+ USDT into the bridge there at \d\d:\d\d:\d\d in Ethereum transaction 0x[0-9a-f]{64}\./);
    assert.ok(view.wallets.has(transfer.to), transfer.to);
  }
  assert.deepEqual(bridged.returned.map((transfer) => transfer.time), bridged.returned.map((transfer) => transfer.time).sort(), 'oldest first');

  // Twenty-two of the 34 were paid in by wallets listed on Ethereum. Each names the TRON transaction that paid it out.
  // The other twelve, of 11, 13, 14, 17 and 25 Dec, were paid in by addresses that are not otherwise on the trace, and their notes say so.
  assert.equal(bridged.returned.filter((transfer) => transfer.note?.includes('That address is not otherwise on this trace.')).length, 12);
  const sentBack = bridged.moves.filter((move) => move.to === BRIDGE_ON_ETHEREUM);
  assert.deepEqual([sentBack.length, sumAmounts(sentBack.map((move) => move.amount))], [22, '1500665.263892']);
  for (const move of sentBack) {
    const paidOut = /in TRON transaction ([0-9a-f]{64})\./.exec(move.note ?? '')?.[1];
    const back = bridged.returned.find((transfer) => transfer.hash === paidOut);
    assert.ok(back?.note?.includes(move.hash), `the row on TRON for ${move.hash} names that transaction on Ethereum`);
  }

  // The rest left the listed wallets, most of it in pieces, to addresses the file has no name for.
  assert.deepEqual([bridged.paidOn.length, bridged.paidOnTotal], [186, '781141.542347']);
  const viaHub = bridged.paidOn.filter((move) => move.note?.includes('forwarded it to the deposit hub 0x0361897d757D13A4afaD64a2E1Bc561b96a8c7cF'));
  assert.deepEqual([viaHub.length, sumAmounts(viaHub.map((move) => move.amount))], [160, '544103.97']);
  // The other 26 went elsewhere, most of them to two busy wallets, or have not moved, and each note says which.
  assert.ok(bridged.paidOn.every((move) => move.note && move.note.length > 20));
  assert.equal(bridged.paidOn.filter((move) => move.note?.includes('had not passed it on')).length, 4);
  // So everything that arrived is accounted for. More left the listed wallets than the bridge had paid them, by 81,838.52 USDT:
  // three of them also took in USDT from addresses on Ethereum that are not on the trace (21,305.824373, 25,099.310267
  // and 35,433.363395 USDT, the last of which one of them had itself sent out the day before), and the rest is dust.
  const arrived = sumAmounts(bridged.crossings.map((item) => item.crossing.amount));
  assert.equal(arrived, '2199968.283638');
  assert.equal(sumAmounts(['1500665.263892', bridged.paidOnTotal]), '2281806.806239');

  // A payment the latest check found is left out until it has been reviewed, and without a bridge there is nothing to follow.
  const found: Snapshot = {
    ...snapshot,
    discovered: [{ id: 'f'.repeat(64), hash: 'f'.repeat(64), time: '2026-12-18T02:10:14Z', from: CONTRACT, to: bridged.returned[0].to, amount: '100', token: 'USDT', tag: 'move', discovered: true }],
  };
  assert.equal(make(found).bridged.returnedTotal, '2112787.65712');
  assert.deepEqual([make(snapshot, { contract: '', crossings: [], wallets: [], moves: [] }).bridged.returned, make(snapshot, { contract: '', crossings: [], wallets: [], moves: [] }).bridged.returnedTotal], [[], '0']);
});

test('a scammer\'s dust does not put a wallet on the freeze list', () => {
  // Look-alike addresses have sent both recipients fractions of a cent since they passed everything on.
  const { bridged } = make();
  const recipient = bridged.wallets.find((wallet) => wallet.address === RECIPIENT)!;
  assert.equal(recipient.balance?.usdt, '0.000329');
  assert.equal(recipient.holding, false);
  assert.deepEqual(
    bridged.wallets.filter((wallet) => wallet.balance).map((wallet) => [wallet.address, wallet.balance?.usdt, wallet.holding]),
    [
      [RECIPIENT, '0.000329', false],
      [HOLDER, '0', false],
      [RECIPIENT_2, '0.000353', false],
      [HOLDER_2, '0', false],
    ],
  );
  assert.deepEqual(bridged.holders, []);

  const later = make(holding({ [RECIPIENT]: '156142.982564', [HOLDER]: '129725.543659' })).bridged;
  assert.deepEqual(later.holders.map((wallet) => wallet.label), ['Bridge recipient on Ethereum', 'Holding wallet on Ethereum'], 'largest first');
  assert.equal(later.heldTotal, '285868.526223');
});

test('a wallet whose owner is uncertain is kept out of the total', () => {
  const data = structuredClone(bridge);
  assert.equal(data.wallets[1].address, HOLDER);
  data.wallets[1].uncertain = true;
  const { bridged } = make(HELD, data);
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
  // After the saved trace, the second holding wallet held 40,000 USDT at one check and had paid it into the bridge by the next.
  const before = holding({ [HOLDER_2]: '40000' });
  const onward: EthereumTransfer = { hash: hash(7), timestamp: Date.parse('2026-12-14T03:10:11Z'), from: HOLDER_2, to: BRIDGE_ON_ETHEREUM, raw: 40000000000n };
  const known: EthereumTransfer = { hash: FORWARD, timestamp: Date.parse('2026-12-05T13:05:59Z'), from: RECIPIENT, to: HOLDER, raw: 129725543659n };
  const { api, asked } = reader({ balances: { [HOLDER_2]: 0n, [RECIPIENT]: 329n }, sent: [onward, known] });
  const elsewhere = await refreshBridge(bridge, before, { ethereum: api });

  assert.deepEqual(elsewhere.balances, {
    [otherKey('Ethereum', RECIPIENT)]: { usdt: '0.000329' },
    [otherKey('Ethereum', HOLDER)]: { usdt: '0' },
    [otherKey('Ethereum', RECIPIENT_2)]: { usdt: '0' },
    [otherKey('Ethereum', HOLDER_2)]: { usdt: '0' },
  });
  assert.deepEqual(elsewhere.discovered, [{ network: 'Ethereum', hash: hash(7), time: '2026-12-14T03:10:11Z', from: HOLDER_2, to: BRIDGE_ON_ETHEREUM, amount: '40000', discovered: true }]);
  assert.deepEqual(elsewhere.errors, []);
  // Balances come first. Each wallet is only asked for what it sent after the latest transfer the file has for it.
  assert.deepEqual(asked, [
    `balance ${RECIPIENT}`,
    `balance ${HOLDER}`,
    `balance ${RECIPIENT_2}`,
    `balance ${HOLDER_2}`,
    `sent ${RECIPIENT} since ${Date.parse('2026-12-05T13:05:59Z')}`,
    `sent ${HOLDER} since ${Date.parse('2026-12-06T01:47:47Z')}`,
    `sent ${RECIPIENT_2} since ${Date.parse('2026-12-11T02:33:23Z')}`,
    `sent ${HOLDER_2} since ${Date.parse('2026-12-11T15:48:59Z')}`,
  ]);
  // A watched wallet the file has no transfer from is asked for everything it sent.
  const fresh = reader({ balances: {}, sent: [] });
  await refreshBridge({ ...bridge, moves: bridge.moves.filter((move) => move.from !== HOLDER_2) }, snapshot, { ethereum: fresh.api });
  assert.ok(fresh.asked.includes(`sent ${HOLDER_2} since 0`));

  // On the page: the wallet has left the freeze list, and the movement is named and waiting for review.
  assert.deepEqual(make(before).bridged.holders.map((wallet) => [wallet.label, wallet.balance?.usdt]), [['Holding wallet on Ethereum 2', '40000']]);
  const { bridged } = make({ ...before, checkedAt: '2026-12-14T03:30:00Z', elsewhere });
  assert.deepEqual([bridged.holders.length, bridged.heldTotal], [0, '0']);
  assert.equal(bridged.discovered.length, 1);
  assert.equal(bridged.nameOf(bridged.discovered[0].network, bridged.discovered[0].to), 'USDT0 bridge on Ethereum');

  // The next check does not find it a second time, and drops it once it is in the file.
  const again = await refreshBridge(bridge, { ...snapshot, elsewhere }, { ethereum: reader({ balances: {}, sent: [onward] }).api });
  assert.equal(again.discovered.length, 1);
  const reviewed: BridgeData = { ...bridge, moves: [...bridge.moves, { network: 'Ethereum', hash: hash(7), time: '2026-12-14T03:10:11Z', from: HOLDER_2, to: BRIDGE_ON_ETHEREUM, amount: '40000' }] };
  assert.deepEqual((await refreshBridge(reviewed, { ...snapshot, elsewhere }, { ethereum: reader({ balances: {}, sent: [onward] }).api })).discovered, []);
});

test('a balance that could not be read keeps its last figure, marked with when it was read', async () => {
  const limited = await refreshBridge(bridge, HELD, { ethereum: reader({ balances: {}, sent: [], fail: 'balance' }).api });
  assert.deepEqual(limited.balances[otherKey('Ethereum', HOLDER)], { usdt: '129725.543659', asOf: snapshot.checkedAt });
  assert.deepEqual(
    limited.errors.map((error) => [error.address, error.what, error.kind]),
    [
      [RECIPIENT, 'balance', 'rate-limit'],
      [HOLDER, 'balance', 'rate-limit'],
      [RECIPIENT_2, 'balance', 'rate-limit'],
      [HOLDER_2, 'balance', 'rate-limit'],
    ],
  );
  const { bridged } = make({ ...HELD, checkedAt: '2026-12-14T01:00:00Z', elsewhere: limited });
  assert.deepEqual(bridged.staleHolders.map((wallet) => wallet.label), ['Holding wallet on Ethereum']);
  assert.equal(bridged.heldTotal, '129725.543659', 'a stale figure still counts, and is flagged rather than dropped');

  const slow = await refreshBridge(bridge, snapshot, { ethereum: reader({ balances: { [HOLDER]: 5n }, sent: [], fail: 'sent' }).api });
  assert.deepEqual(slow.balances[otherKey('Ethereum', HOLDER)], { usdt: '0.000005' }, 'the balance was read even though the movements were not');
  assert.deepEqual(slow.errors.map((error) => error.what), ['movements', 'movements', 'movements', 'movements']);

  // No reader for the blockchain: said plainly, once per wallet.
  const none = await refreshBridge(bridge, null, {});
  assert.deepEqual(none.errors.map((error) => [error.address, error.message]), [RECIPIENT, HOLDER, RECIPIENT_2, HOLDER_2].map((address) => [address, 'No reader is set up for Ethereum.']));
  assert.deepEqual(none.balances, {});
});

test('the explanation covers the bridge, the other side and the way back', () => {
  const { view, facts, bridged } = make();
  const sections = buildExplanation(facts, view.wallets, { bridge: bridged });
  const text = explanationText(sections, 'Explanation');
  assert.deepEqual(sections.map((section) => section.id), ['brief', 'identifiers', 'path', 'pattern', 'takeovers', 'destinations', 'actions', 'limits']);
  assert.match(
    text,
    /Between 1 Dec 2026 and 25 Dec 2026, 2,200,628\.47 USDT from the group's wallets left TRON through a bridge to Ethereum\. At the last check, none of the wallets watched there held USDT\. 2,112,787\.66 USDT came back to TRON through the same bridge, between 2 Dec 2026 and 25 Dec 2026, to wallets on this trace\./,
  );
  // Less came back than went across, so nothing is said about funds from elsewhere in the payments back.
  assert.doesNotMatch(text, /That is more than the group's wallets sent across/);
  assert.match(text, /7 wallets tied to the group held 37,402\.62 USDT/, 'the TRON figure is still given on its own');
  assert.ok(text.includes(`Bridge contract on TRON: ${CONTRACT}`));
  assert.match(
    text,
    /Where: Sent through a bridge to Ethereum \| USDT: 2,200,628\.47 \| When: 1 Dec 2026 to 25 Dec 2026 \| What that means: 31 payments .* 2,199,968\.28 USDT arrived after the bridge's fee\. .* 2,112,787\.66 USDT later came back to TRON through the same bridge\./,
  );
  assert.ok(text.includes('Funds that came back through the bridge are counted in the bridge row and again in any row for where they went next.'));
  // Nothing is held on Ethereum in the saved check, so there is no address there to name and no freeze list for it.
  assert.doesNotMatch(text, /Ethereum address holding bridged USDT|Held as USDT on Ethereum|Tether, on Ethereum/);
  assert.match(text, /The bridge\. The funds crossed through a smart contract \(TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt on TRON\), not a company/);
  // Every payment into the bridge on the saved trace came from a wallet tied to the group. One from outside is listed and marked.
  assert.doesNotMatch(text, /The table also lists|not tied to the group/);
  const outside = make(snapshot, bridge, OUTSIDE);
  const outsideText = explanationText(buildExplanation(outside.facts, outside.view.wallets, { bridge: outside.bridged }), 'Explanation');
  assert.match(outsideText, /The table also lists 8 payments from a wallet this trace does not tie to the group, because they went to the same address\./);
  assert.ok(outsideText.includes('Sent by: Large bridge sender, not tied to the group'));
  assert.match(outsideText, /Between 1 Dec 2026 and 25 Dec 2026, 1,512,505\.95 USDT from the group's wallets left TRON through a bridge to Ethereum\./);
  // There, more came back than the group's wallets sent across, and the text says why that can be.
  assert.match(outsideText, /That is more than the group's wallets sent across, because the payments back also carried USDT from senders this trace does not tie to the drains\./);
  assert.ok(text.includes(`| Arrived on: Ethereum | Paid to: ${RECIPIENT} | USDT arrived: 9,761.0708 | Transaction there: 0x6bcf96be7702c4fadb3b9a6756a1c3363886e42b6b332c1f47c0846bffbec232`));
  assert.ok(text.includes('Sent by: Large bridge sender |'));
  assert.ok(text.includes(`| From: ${RECIPIENT} | To: ${HOLDER} | Transaction: ${FORWARD}`));
  // Where the funds went from the wallets on Ethereum: on in pieces, or back to TRON.
  assert.ok(text.includes('186 transfers in that table, 781,141.54 USDT in all, went to addresses that are not wallets on this trace. The note on each says where it went from there.'));
  assert.ok(text.includes('The bridge was also used in the other direction: USDT paid into it on Ethereum was paid out by its contract on TRON. These are the 34 payments it made to wallets on this trace, 2,112,787.66 USDT in all:'));
  assert.ok(
    text.includes(
      '- Time (UTC): 6 Dec 2026, 01:45:24 | USDT: 29,716.625996 | Paid to: Payout wallet 2 | Address: TZ78E7WHzkHJ7UBW1nEkht2iTTHHa2KGHG | TRON transaction: e13d91c8b5f59abd440eae126eeb5ef62e5812583154bcc4dd065488d05fb376 | Note: Came back from Ethereum.',
    ),
  );
  assert.ok(text.includes('Total | USDT: 2,112,787.65712'));
  // The bridge has its own part, so its contract is not listed again with the busy wallets the funds ended in.
  assert.ok(text.includes('- Wallet: Deposit hub | Address: TMXawuHt4RoYUQ9pynNsyzqpTxxxLKZHsY | USDT paid in: 1,749,026.3 | Payments: 851 |'));
  assert.ok(!text.includes('- Wallet: USDT0 bridge |'));
  assert.match(text, /Where: Paid into other busy wallets \| USDT: 2,346,402\.49 \| When: 2 Dec 2026 to 31 Dec 2026 \| What that means: 892 payments into 19 wallets/);
  assert.match(text, /It shows movements recorded on the public TRON blockchain and, for funds that crossed the bridge, on Ethereum\./);
  assert.match(text, /Ethereum addresses and transactions can be looked up on Etherscan\./);
  assert.doesNotMatch(text, /\b[Mm]y\b/, 'written for someone else to read');
  assert.doesNotMatch(text, /undefined|NaN|\[object/);

  // While a wallet on Ethereum holds USDT, it is named, counted and given a freeze list of its own.
  const held = make(HELD);
  // The freeze list as text then has a part for Ethereum and a total for everything, before what Tether has already frozen.
  const freezeLines = freezeListText(held.view, held.bridged).split('\n');
  assert.deepEqual(freezeLines.slice(9, 15), [
    '',
    'USDT on Ethereum in wallets that hold funds bridged from those wallets. Checked 1 Jan 2027, 21:51 UTC.',
    freezeLines[11],
    'Total on Ethereum: 129,725.543659 USDT in 1 wallet.',
    '',
    'All together: 167,128.168385 USDT in 8 wallets.',
  ]);
  assert.match(freezeLines[11], /^0x[0-9a-fA-F]{40} \(Ethereum\) - 129,725\.543659 USDT \(/);
  assert.equal(freezeLines[16], 'Already frozen by Tether, and in no total above: the USDT contract reports this address as blacklisted.');
  assert.equal(freezeListText(make().view, make().bridged).split('\n').length, 12, 'no part for Ethereum while nothing is held there');
  const heldText = explanationText(buildExplanation(held.facts, held.view.wallets, { bridge: held.bridged }), 'Explanation');
  assert.match(heldText, /left TRON through a bridge to Ethereum\. At the last check, 1 wallet there held 129,725\.54 USDT\. Tether issues USDT on Ethereum too and can freeze it there in the same way\. 2,112,787\.66 USDT came back/);
  assert.ok(heldText.includes(`Ethereum address holding bridged USDT: ${HOLDER}`));
  assert.match(heldText, /Where: Held as USDT on Ethereum \| USDT: 129,725\.54 .* Tether can freeze it there too\.\n/);
  // Where some of what reached those wallets came from outside the group, the figure is qualified.
  const heldOutside = make(HELD, bridge, OUTSIDE);
  assert.match(
    explanationText(buildExplanation(heldOutside.facts, heldOutside.view.wallets, { bridge: heldOutside.bridged }), 'Explanation'),
    /Where: Held as USDT on Ethereum \| USDT: 129,725\.54 .* 687,916\.08 USDT that reached wallets there through the bridge was not sent by wallets this trace ties to the drains, so the figure can include some of that\./,
  );
  assert.match(heldText, /Tether, on Ethereum\. Tether issues USDT on Ethereum as well and can freeze it at an address there\./);
  assert.ok(heldText.includes(`- Wallet: Holding wallet on Ethereum | Blockchain: Ethereum | Address: ${HOLDER} | USDT: 129,725.543659 | Why it is tied to the group:`));
  assert.ok(heldText.includes('Total in 1 wallet | USDT: 129,725.543659'));
  assert.doesNotMatch(heldText, /undefined|NaN|\[object/);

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
    elsewhere: { ...snapshot.elsewhere!, discovered: [{ network: 'Ethereum', hash: hash(9), time: '2026-12-14T03:10:11Z', from: HOLDER_2, to: BRIDGE_ON_ETHEREUM, amount: '500', discovered: true }] },
  };
  const { view, facts, bridged } = make(found);
  assert.equal(bridged.moves.length, 232);
  assert.match(explanationText(buildExplanation(facts, view.wallets, { bridge: bridged }), 'Explanation'), /found 1 movement of USDT out of these wallets that is not in the saved trace yet/);
  const data = buildExport(trace, view, facts, undefined, bridged);
  assert.equal(data.bridge?.transfers.length, 232, 'not mixed in with the reviewed transfers');
  assert.deepEqual(data.bridge?.notYetReviewed.map((row) => [row.hash, row.toLabel]), [[hash(9), 'USDT0 bridge on Ethereum']]);
  assert.ok(exportMarkdown(data).includes('Found by the latest check and not yet reviewed:'));
});

test('the raw data file has a part for the bridged funds', () => {
  const { view, facts, bridged } = make();
  const data = buildExport(trace, view, facts, undefined, bridged);
  const part = data.bridge!;
  assert.equal(part.contractOnTron, CONTRACT);
  assert.deepEqual(part.explorers, [{ blockchain: 'Ethereum', name: 'Etherscan', addressPage: 'https://etherscan.io/address/{address}', transactionPage: 'https://etherscan.io/tx/{hash}' }]);
  assert.deepEqual([part.usdtSentByGroupWallets, part.usdtArrivedFromGroupWallets, part.usdtArrivedFromOtherWallets], ['2200628.472174', '2199968.283638', '0']);
  assert.deepEqual(
    part.crossings.map((row) => [row.n, row.sentTime, row.usdtSent, row.sentFrom, row.senderTiedToGroup, row.paidTo, row.usdtArrived, row.arrivedTime]),
    [
      [1, '2026-12-01T16:29:51Z', '15057.62', 'TPp2hKS56UaF5M7yQNdimWZtkHsWePBxU6', true, '0xf66Ae4559B8b1Ec77b2F71e778FdeCc7761cD3dF', '15053.102714', '2026-12-01T16:31:59Z'],
      [2, '2026-12-01T16:35:42Z', '40000', 'TPp2hKS56UaF5M7yQNdimWZtkHsWePBxU6', true, '0xf66Ae4559B8b1Ec77b2F71e778FdeCc7761cD3dF', '39988', '2026-12-01T16:37:47Z'],
      [3, '2026-12-01T16:56:24Z', '100000', 'TPp2hKS56UaF5M7yQNdimWZtkHsWePBxU6', true, '0xf66Ae4559B8b1Ec77b2F71e778FdeCc7761cD3dF', '99970', '2026-12-01T16:58:23Z'],
      [4, '2026-12-02T00:19:51Z', '10000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x34B0014BE30E7EA9d4064445a804e4FEf7b7e682', '9997', '2026-12-02T00:21:47Z'],
      [5, '2026-12-02T00:22:48Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x34B0014BE30E7EA9d4064445a804e4FEf7b7e682', '99970', '2026-12-02T00:24:47Z'],
      [6, '2026-12-02T00:26:00Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x855B17532D76C301eAC0DB235b7A7742966c7efc', '99970', '2026-12-02T00:28:11Z'],
      [7, '2026-12-02T00:28:57Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x7bfd29D6cABb059bDde357cE9c0E71e1e14FD971', '99970', '2026-12-02T00:30:59Z'],
      [8, '2026-12-02T00:31:24Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x4d0fa97bDA229EfBCe1D598C20759C7385d7CaF5', '99970', '2026-12-02T00:33:47Z'],
      [9, '2026-12-02T00:35:00Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0xCcBCFfDFd1f55D8D4b3E2DdFBBdA2c1d1973C9C5', '99970', '2026-12-02T00:36:59Z'],
      [10, '2026-12-02T00:39:33Z', '100000', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, RECIPIENT, '99970', '2026-12-02T00:41:35Z'],
      [11, '2026-12-02T00:50:24Z', '78122.517986', 'TKn2bePpBamxZPDTGxYnDLbWrzd5MS6oV3', true, '0x2350FAa5aB7950d4dFb576D2779922D9C7789A14', '78099.081231', '2026-12-02T00:52:23Z'],
      [12, '2026-12-05T09:43:09Z', '9764', 'TUfKoEqkFTzdEAxYtspj6acZzeytzJ2hdb', true, RECIPIENT, '9761.0708', '2026-12-05T09:45:11Z'],
      [13, '2026-12-05T09:46:33Z', '20000.473', 'TUfKoEqkFTzdEAxYtspj6acZzeytzJ2hdb', true, RECIPIENT, '19994.472859', '2026-12-05T09:48:35Z'],
      [14, '2026-12-06T03:43:45Z', '70189.839516', 'TE2Vv7ZPN1Ka5jKvgLkvV3TfSKVb7dBH6P', true, '0x98F4496faF69a33056d1c94A9E2CEdeE7B15F8e1', '70168.782565', '2026-12-06T03:45:47Z'],
      [15, '2026-12-06T05:51:06Z', '100000', 'TE2Vv7ZPN1Ka5jKvgLkvV3TfSKVb7dBH6P', true, '0xD7257FB5dC4a20325b031B3E25acAE0BaDF14F30', '99970', '2026-12-06T05:53:11Z'],
      [16, '2026-12-11T02:11:03Z', '92000', 'TJT4DWUTbWabJUXY8VP3JpagvzcRomYg6e', true, RECIPIENT_2, '91972.4', '2026-12-11T02:12:59Z'],
      [17, '2026-12-11T02:28:42Z', '61577.32065', 'TYCpA8JXc9qmZACPrxw9avaDJoBzwssvGq', true, RECIPIENT_2, '61558.847454', '2026-12-11T02:30:59Z'],
      [18, '2026-12-14T03:17:45Z', '43674.578129', 'TNj3FQCx2ySngcGcKnmJ44pfWLjZzC2Si5', true, '0x0f77208196dD0bb27053a3F49FfCe4e9628612EF', '43661.475756', '2026-12-14T03:19:59Z'],
      [19, '2026-12-15T05:34:15Z', '91034.830705', 'T9zHz6wseoYLMAMNm7GabwfqYzQPQ2KuYC', true, '0xdd7Eb0E4aA33dB7e9DbAC2d1B408d909aa05DcB3', '91007.520256', '2026-12-15T05:36:11Z'],
      [20, '2026-12-16T17:30:39Z', '95064', 'TCKbPacoQRWWNJc1SuAxZZJWP7gZzgVvd4', true, '0x6A967A3F9A3065F70545eD52596f89C7Ce37d27c', '95035.4808', '2026-12-16T17:32:47Z'],
      [21, '2026-12-16T17:46:06Z', '98572', 'TGVMgJa6rYsRu9ypNfdmrfyy2kVv7cEEWH', true, '0x68e8e233a05A1307b38cbe5D804212EB9251275c', '98542.4284', '2026-12-16T17:48:11Z'],
      [22, '2026-12-16T17:57:45Z', '43589.87', 'TUthNotRRV1PviQFpMNm1oS3phtzzk3n9t', true, '0xf2f50Ff00106c5Ee6952d07f2e3A0628491EF7c6', '43576.793039', '2026-12-16T18:03:47Z'],
      [23, '2026-12-18T05:47:45Z', '86822.876368', 'TQJwVE24enJSznTLsbQJdZNwTwpzSzdz9E', true, '0x4eFF300161FF294842e711bDB76E80BAA243a303', '86796.829506', '2026-12-18T05:50:23Z'],
      [24, '2026-12-19T06:53:42Z', '57126.97', 'TFnvFfKjphEdReXJ5F4FU9789DjrkV962g', true, '0x2CE8FAfaD7227347bcab8Ad540be3f4cf26740Dc', '57109.831909', '2026-12-19T06:55:47Z'],
      [25, '2026-12-19T07:02:09Z', '60000', 'TFnvFfKjphEdReXJ5F4FU9789DjrkV962g', true, '0x2CE8FAfaD7227347bcab8Ad540be3f4cf26740Dc', '59982', '2026-12-19T07:04:11Z'],
      [26, '2026-12-22T02:16:24Z', '17914.235177', 'THvs72FK95e7SZNCi7yRegPP942Z9JQcur', true, '0x0EbE71Bb3eca1F42bB54eC410e6fEC2fb0d4AdC2', '17908.860907', '2026-12-22T02:18:23Z'],
      [27, '2026-12-22T02:19:03Z', '100000', 'THvs72FK95e7SZNCi7yRegPP942Z9JQcur', true, '0x0EbE71Bb3eca1F42bB54eC410e6fEC2fb0d4AdC2', '99970', '2026-12-22T02:21:11Z'],
      [28, '2026-12-22T02:21:54Z', '150000', 'THvs72FK95e7SZNCi7yRegPP942Z9JQcur', true, '0x4c2bc608B70b3B055B07C5c595AEdc9B26138Ac9', '149955', '2026-12-22T02:23:59Z'],
      [29, '2026-12-22T09:31:54Z', '5476.005396', 'THftmwH4zbbN1RZWDBMMWX1oo6dPE6JAvx', true, '0x99958F88E90B8A3006BC3764d2c86103503AE01D', '5474.362595', '2026-12-22T09:35:11Z'],
      [30, '2026-12-22T09:36:18Z', '70000', 'THftmwH4zbbN1RZWDBMMWX1oo6dPE6JAvx', true, '0x99958F88E90B8A3006BC3764d2c86103503AE01D', '69979', '2026-12-22T09:38:23Z'],
      [31, '2026-12-25T13:14:09Z', '84641.335247', 'TKBtgmskvxknCfEfX8C6nG6zGcNbcZUeLP', true, '0xc2d767b9a7c47b77Fd0C1Bd57d3bEd2A4c03c094', '84615.942847', '2026-12-25T13:16:23Z'],
    ],
  );
  // Nothing is held on Ethereum in the saved check, and the file says so rather than leaving the part out.
  assert.deepEqual(part.heldNow, { totalUsdt: '0', wallets: [], ownerUncertain: [] });
  assert.equal(part.transfers.length, 232);
  // The first four from 5 Dec at 13:00, after the transfers of the large bridge sender's funds.
  assert.deepEqual(
    part.transfers.filter((row) => row.time >= '2026-12-05T13:00:00Z').slice(0, 4).map((row) => [row.hash, row.fromLabel, row.toLabel, row.usdt]),
    [
      [FORWARD, 'Bridge recipient on Ethereum', 'Holding wallet on Ethereum', '129725.543659'],
      ['0x9bfc99776aa4677f79fe5b46b4809c2e59c163e98bf1981cde0bfaaca73951f6', 'Holding wallet on Ethereum', 'USDT0 bridge on Ethereum', '29725.543659'],
      ['0xaabc7460e4f88166c71aeeb870e3f5f7234a508fd4612987f7e2cb01676455d0', 'Holding wallet on Ethereum', 'USDT0 bridge on Ethereum', '100000'],
      ['0x46170453647e9e2600239caf6cf115ba0b56a333e6b31fff53dcfdb96761e9aa', 'Payout wallet on Ethereum 1', '', '1000'],
    ],
  );
  assert.deepEqual(
    [data.summary.figures.usdtBridgedByGroupWallets, data.summary.figures.usdtHeldNowOnOtherBlockchains, data.summary.figures.walletsHoldingUsdtOnOtherBlockchains, data.summary.figures.usdtHeldNowByGroup],
    ['2200628.472174', '0', 0, '37402.624726'],
  );
  // A wallet that holds USDT there is listed for the freeze request, with when its balance was read.
  const held = make(HELD);
  const heldData = buildExport(trace, held.view, held.facts, undefined, held.bridged);
  assert.deepEqual(heldData.bridge!.heldNow.wallets.map((wallet) => [wallet.blockchain, wallet.address, wallet.usdt, wallet.balanceReadAt]), [['Ethereum', HOLDER, '129725.543659', snapshot.checkedAt]]);
  assert.equal(heldData.bridge!.heldNow.totalUsdt, '129725.543659');
  // The figure for TRON stays on its own next to it.
  assert.deepEqual([heldData.summary.figures.usdtHeldNowOnOtherBlockchains, heldData.summary.figures.walletsHoldingUsdtOnOtherBlockchains, heldData.summary.figures.usdtHeldNowByGroup], ['129725.543659', 1, '37402.624726']);
  assert.ok(data.howToRead.some((line) => line.includes('"bridge" is the exception')));

  const markdown = exportMarkdown(data);
  assert.ok(markdown.includes('\n## Funds bridged to another blockchain\n'));
  for (const value of [CONTRACT, RECIPIENT, HOLDER, FORWARD, '0x6bcf96be7702c4fadb3b9a6756a1c3363886e42b6b332c1f47c0846bffbec232', '7ec685e9f839ad101d2dc06162938ae806b6d810c0a063f1f594523554c3ecc3']) {
    assert.ok(markdown.includes(value), value);
  }
  // Whole words only: a base58 address can hold these letters by chance.
  assert.doesNotMatch(markdown, /\bundefined\b|\bNaN\b|\[object|\bnull\b/);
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
