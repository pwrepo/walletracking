/** Checks data/trace.json and data/fixedfloat.json before they are trusted. Server-side only. */
import { isTronAddress } from './address';
import { toRaw } from './format';
import type { FixedFloatData, Payout, Trace } from './types';

export function validateTrace(trace: Trace): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();

  for (const wallet of trace.wallets) {
    if (ids.has(wallet.id)) problems.push(`Wallet listed twice: ${wallet.id}`);
    ids.add(wallet.id);
    if (wallet.address) {
      if (wallet.id !== wallet.address) problems.push(`Wallet id and address differ: ${wallet.id}`);
      if (!isTronAddress(wallet.address)) problems.push(`Bad address checksum: ${wallet.address}`);
    } else if (!wallet.id.startsWith('group:')) {
      problems.push(`Wallet without an address must have a group: id: ${wallet.id}`);
    }
    for (const member of wallet.members ?? []) {
      if (!isTronAddress(member)) problems.push(`Bad member address in ${wallet.id}: ${member}`);
    }
  }

  const transferIds = new Set<string>();
  for (const transfer of trace.transfers) {
    if (transferIds.has(transfer.id)) problems.push(`Transfer listed twice: ${transfer.id}`);
    transferIds.add(transfer.id);
    if (!ids.has(transfer.from)) problems.push(`Transfer ${transfer.id} is from an unlisted wallet: ${transfer.from}`);
    if (!ids.has(transfer.to)) problems.push(`Transfer ${transfer.id} is to an unlisted wallet: ${transfer.to}`);
    if (transfer.hash && !/^[0-9a-f]{64}$/.test(transfer.hash)) problems.push(`Bad transaction hash: ${transfer.hash}`);
    if (Number.isNaN(Date.parse(transfer.time))) problems.push(`Bad time on ${transfer.id}: ${transfer.time}`);
    try {
      if (toRaw(transfer.amount, 18) <= 0n) problems.push(`Amount must be above zero on ${transfer.id}`);
    } catch {
      problems.push(`Bad amount on ${transfer.id}: ${transfer.amount}`);
    }
  }
  if (Number.isNaN(Date.parse(trace.meta.tracedTo))) problems.push(`Bad meta.tracedTo: ${trace.meta.tracedTo}`);
  return problems;
}

const STATUSES = ['paid', 'refunded', 'expired', 'held'];
const RESULTS = ['none', 'found', 'not-searched', 'not-applicable'];
/** What an address or hash on any blockchain may be made of. Keeps anything else out of a link. */
const PLAIN = /^[A-Za-z0-9:_-]{6,128}$/;

function payoutProblems(payout: Payout, where: string): string[] {
  const problems: string[] = [];
  if (!payout.coin?.trim()) problems.push(`${where}: the payout needs a coin, such as BTC`);
  if (!payout.network?.trim()) problems.push(`${where}: the payout needs a network, such as Bitcoin`);
  if (payout.address !== undefined && !PLAIN.test(payout.address)) problems.push(`${where}: the payout address has characters an address cannot have`);
  if (payout.hash !== undefined && !PLAIN.test(payout.hash)) problems.push(`${where}: the payout transaction has characters a hash cannot have`);
  if (payout.time !== undefined && Number.isNaN(Date.parse(payout.time))) problems.push(`${where}: bad payout time ${payout.time}`);
  if (payout.amount !== undefined) {
    try {
      if (toRaw(payout.amount, 18) <= 0n) problems.push(`${where}: the payout amount must be above zero`);
    } catch {
      problems.push(`${where}: bad payout amount ${payout.amount}. Write it as a plain decimal, such as 0.105`);
    }
  }
  return problems;
}

/** Checks the FixedFloat file against the orders in the trace. */
export function validateFixedFloat(data: FixedFloatData, trace: Trace): string[] {
  const problems: string[] = [];
  const orders = trace.transfers.filter((transfer) => transfer.tag === 'deposit' && transfer.show !== 'graph');
  const byAddress = new Map(orders.map((order) => [order.to, order]));
  const byHash = new Map(orders.flatMap((order) => (order.hash ? [[order.hash, order] as const] : [])));
  const orderOf = (key: string) => byHash.get(key) ?? byAddress.get(key);

  if (!isTronAddress(data.hotWallet)) problems.push(`Bad hot wallet address: ${data.hotWallet}`);
  else if (!trace.wallets.some((wallet) => wallet.address === data.hotWallet)) problems.push(`The hot wallet is not a wallet in trace.json: ${data.hotWallet}`);

  const hashes = new Set(trace.transfers.flatMap((transfer) => (transfer.hash ? [transfer.hash] : [])));
  const forwarded = new Set<string>();
  for (const forward of data.forwards) {
    const order = byAddress.get(forward.depositAddress);
    if (!order) problems.push(`A forward names an address that is not a deposit address in trace.json: ${forward.depositAddress}`);
    if (forwarded.has(forward.depositAddress)) problems.push(`Two forwards for one deposit address: ${forward.depositAddress}`);
    forwarded.add(forward.depositAddress);
    if (!/^[0-9a-f]{64}$/.test(forward.hash)) problems.push(`Bad transaction hash on a forward: ${forward.hash}`);
    else if (hashes.has(forward.hash)) problems.push(`A forward repeats a transaction already listed: ${forward.hash}`);
    hashes.add(forward.hash);
    if (Number.isNaN(Date.parse(forward.time))) problems.push(`Bad time on the forward from ${forward.depositAddress}: ${forward.time}`);
    else if (order && Date.parse(forward.time) < Date.parse(order.time)) problems.push(`The forward from ${forward.depositAddress} is dated before its deposit`);
  }

  for (const search of data.searches) {
    if (!RESULTS.includes(search.result)) problems.push(`Unknown search result "${search.result}". Use one of: ${RESULTS.join(', ')}`);
    if (!search.network?.trim() || !search.what?.trim() || !search.detail?.trim()) problems.push('A search needs a network, what was looked for and a detail');
  }

  const reported = new Set<string>();
  data.records.forEach((record, index) => {
    const where = `Record ${index + 1}`;
    const order = orderOf(record.deposit);
    if (!order) problems.push(`${where}: "${record.deposit}" is not the deposit transaction or deposit address of any order`);
    else if (reported.has(order.id)) problems.push(`${where}: a second record for the order with deposit ${order.id}`);
    else reported.add(order.id);
    if (!STATUSES.includes(record.status)) problems.push(`${where}: unknown status "${record.status}". Use one of: ${STATUSES.join(', ')}`);
    if (!record.source?.trim()) problems.push(`${where}: say where this came from in "source"`);
    if (record.status === 'paid' && !record.payout) problems.push(`${where}: a paid order needs a payout`);
    if (record.payout) problems.push(...payoutProblems(record.payout, where));
  });

  data.candidates.forEach((candidate, index) => {
    const where = `Candidate ${index + 1}`;
    if (!candidate.deposits?.length) problems.push(`${where}: name at least one order in "deposits"`);
    for (const key of candidate.deposits ?? []) {
      if (!orderOf(key)) problems.push(`${where}: "${key}" is not the deposit transaction or deposit address of any order`);
    }
    if (!candidate.basis?.trim()) problems.push(`${where}: say why it is a candidate in "basis"`);
    if (!candidate.payout) problems.push(`${where}: a candidate needs a payout`);
    else problems.push(...payoutProblems(candidate.payout, where));
  });

  return problems;
}
