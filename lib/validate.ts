/** Checks data/trace.json and data/fixedfloat.json before they are trusted. Server-side only. */
import { isTronAddress } from './address';
import { canRead, otherKey } from './bridge';
import { isChecksumAddress } from './evm';
import { isEvmNetwork, isPublicChain } from './explorers';
import { toRaw } from './format';
import type { BridgeData, FixedFloatData, Payout, Trace } from './types';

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
    if (wallet.lendsEnergy) {
      // The check reads the delegations of one address, and only for a wallet it reads at all.
      if (!wallet.address) problems.push(`Only a wallet with an address can be marked "lendsEnergy": ${wallet.id}`);
      else if (!wallet.watch) problems.push(`${wallet.id} is marked "lendsEnergy" but not "watch", so no check reads the energy it delegates. Add "watch": true or remove "lendsEnergy"`);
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
    if (transfer.proceeds && (transfer.token !== 'TRX' || transfer.tag === 'fee-topup')) {
      problems.push(`Transfer ${transfer.id} is marked "proceeds", which is for TRX bought with traced USDT. USDT and USDD are always drawn and a fee top-up is not money on the move, so remove the mark`);
    }
    try {
      if (toRaw(transfer.amount, 18) <= 0n) problems.push(`Amount must be above zero on ${transfer.id}`);
    } catch {
      problems.push(`Bad amount on ${transfer.id}: ${transfer.amount}`);
    }
  }
  if (Number.isNaN(Date.parse(trace.meta.tracedTo))) problems.push(`Bad meta.tracedTo: ${trace.meta.tracedTo}`);

  for (const wallet of trace.wallets) {
    if (!wallet.frozen) continue;
    if (!wallet.address) problems.push(`Only a wallet with an address can be marked "frozen": ${wallet.id}`);
    // A watched wallet that holds USDT goes on the freeze list and into its total. This one is frozen already.
    if (wallet.watch) problems.push(`${wallet.id} is marked "frozen" and "watch". A watched wallet that holds USDT is listed for a freeze request, and this one is frozen already, so remove "watch"`);
    if (Number.isNaN(Date.parse(wallet.frozen.readAt))) problems.push(`Bad "frozen.readAt" on ${wallet.id}: ${wallet.frozen.readAt}`);
    if (wallet.frozen.since !== undefined && Number.isNaN(Date.parse(wallet.frozen.since))) problems.push(`Bad "frozen.since" on ${wallet.id}: ${wallet.frozen.since}`);
    if (wallet.frozen.hash !== undefined && !/^[0-9a-f]{64}$/.test(wallet.frozen.hash)) problems.push(`Bad transaction hash in "frozen" on ${wallet.id}: ${wallet.frozen.hash}`);
    try {
      if (toRaw(wallet.frozen.usdt) < 0n) problems.push(`"frozen.usdt" on ${wallet.id} cannot be below zero`);
    } catch {
      problems.push(`Bad "frozen.usdt" on ${wallet.id}: ${wallet.frozen.usdt}. Write it as a plain decimal with at most 6 places`);
    }
  }

  // Takeovers: each names one address on the trace, who holds its key now and the transaction that changed it.
  const standsFor = new Map<string, string>();
  for (const wallet of trace.wallets) {
    if (wallet.address) standsFor.set(wallet.address, wallet.id);
    for (const member of wallet.members ?? []) if (!standsFor.has(member)) standsFor.set(member, wallet.id);
  }
  const takenOver = new Set<string>();
  const transfersByHash = new Map(trace.transfers.flatMap((transfer) => (transfer.hash ? [[transfer.hash, transfer] as const] : [])));
  (trace.takeovers ?? []).forEach((takeover, index) => {
    const where = `Takeover ${index + 1}`;
    if (!isTronAddress(takeover.wallet)) problems.push(`${where}: bad wallet address ${takeover.wallet}`);
    else if (!standsFor.has(takeover.wallet)) problems.push(`${where}: ${takeover.wallet} is not a wallet in trace.json or a member of a group in it`);
    if (takenOver.has(takeover.wallet)) problems.push(`${where}: a second entry for ${takeover.wallet}. Keep the one for the key holder it has now`);
    takenOver.add(takeover.wallet);
    if (!isTronAddress(takeover.keyHolder)) problems.push(`${where}: bad key holder address ${takeover.keyHolder}`);
    else if (takeover.keyHolder === takeover.wallet) problems.push(`${where}: ${takeover.wallet} holds its own key, so it was not taken over`);
    if (!/^[0-9a-f]{64}$/.test(takeover.hash ?? '')) problems.push(`${where}: give the transaction that replaced the keys in "hash" (64 hex characters, lower case)`);
    if (Number.isNaN(Date.parse(takeover.time))) problems.push(`${where}: bad time ${takeover.time}`);
    if (takeover.fee) {
      if (!ids.has(takeover.fee.from)) problems.push(`${where}: the fee was sent by ${takeover.fee.from}, which is not a wallet in trace.json. Add it, so that it has a name`);
      if (!/^[0-9a-f]{64}$/.test(takeover.fee.hash ?? '')) problems.push(`${where}: bad transaction hash on the fee: ${takeover.fee.hash}`);
      if (Number.isNaN(Date.parse(takeover.fee.time))) problems.push(`${where}: bad time on the fee: ${takeover.fee.time}`);
      else if (Date.parse(takeover.fee.time) > Date.parse(takeover.time)) problems.push(`${where}: the fee is dated after the keys were replaced, so it did not pay for the change`);
      // Where the payment is also a row of the trace, the two must say the same.
      const row = transfersByHash.get(takeover.fee.hash);
      if (row && (row.from !== takeover.fee.from || row.to !== standsFor.get(takeover.wallet))) problems.push(`${where}: transaction ${takeover.fee.hash} is in trace.json as a transfer between other wallets`);
    }
  });
  // The figures count a drain out of a group as out of taken-over wallets only when every member was taken over.
  for (const wallet of trace.wallets) {
    const members = wallet.members ?? [];
    const taken = members.filter((member) => takenOver.has(member)).length;
    if (taken > 0 && taken < members.length) problems.push(`${wallet.id} mixes ${taken} taken-over ${taken === 1 ? 'wallet' : 'wallets'} with ${members.length - taken} that ${members.length - taken === 1 ? 'was' : 'were'} not. Split it into two groups`);
  }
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

const EVM_HASH = /^0x[0-9a-f]{64}$/;

/** What is wrong with an address on another blockchain, if anything. */
function otherAddressProblem(network: string, address: string): string | undefined {
  if (isEvmNetwork(network)) {
    if (isChecksumAddress(address)) return undefined;
    return /^0x[0-9a-fA-F]{40}$/.test(address)
      ? `${address} does not match its checksum. Copy it from the block explorer, capitals included, so that a mistyped character is caught`
      : `${address} is not a ${network} address`;
  }
  return PLAIN.test(address) ? undefined : `${address} has characters an address cannot have`;
}

function otherHashProblem(network: string, hash: string): string | undefined {
  if (isEvmNetwork(network)) return EVM_HASH.test(hash) ? undefined : `${hash} is not a ${network} transaction hash (0x and 64 hex characters, lower case)`;
  return PLAIN.test(hash) ? undefined : `${hash} has characters a transaction hash cannot have`;
}

/** Checks the bridge file against the trace. */
export function validateBridge(data: BridgeData, trace: Trace): string[] {
  const problems: string[] = [];
  const empty = data.crossings.length === 0 && data.wallets.length === 0 && data.moves.length === 0;
  if (!data.contract) return empty ? [] : ['Name the bridge contract on TRON in "contract"'];
  if (!isTronAddress(data.contract)) problems.push(`Bad bridge contract address: ${data.contract}`);
  else if (!trace.wallets.some((wallet) => wallet.address === data.contract)) problems.push(`The bridge contract is not a wallet in trace.json: ${data.contract}`);

  const network = (name: string, where: string): boolean => {
    if (name?.trim() && isPublicChain(name)) return true;
    problems.push(`${where}: "${name ?? ''}" is not a blockchain this app knows. Write it as in the README, such as Ethereum`);
    return false;
  };
  const amount = (value: string, where: string): bigint | undefined => {
    try {
      const raw = toRaw(value);
      if (raw > 0n) return raw;
      problems.push(`${where}: the amount must be above zero`);
    } catch {
      problems.push(`${where}: bad amount ${value}. Write it as a plain decimal with at most 6 places, such as 9761.0708`);
    }
    return undefined;
  };

  const listed = new Set<string>();
  data.wallets.forEach((wallet, index) => {
    const where = `Wallet ${index + 1}`;
    if (!network(wallet.network, where)) return;
    const wrong = otherAddressProblem(wallet.network, wallet.address);
    if (wrong) problems.push(`${where}: ${wrong}`);
    const key = otherKey(wallet.network, wallet.address);
    if (listed.has(key)) problems.push(`${where}: ${wallet.address} is listed twice`);
    listed.add(key);
    if (!wallet.label?.trim()) problems.push(`${where}: give ${wallet.address} a label`);
    if (wallet.watch && !canRead(wallet.network)) problems.push(`${where}: the check cannot read ${wallet.network}, so "watch" has no effect there. Remove it`);
  });
  (data.known ?? []).forEach((item, index) => {
    const where = `Known address ${index + 1}`;
    if (!network(item.network, where)) return;
    const wrong = otherAddressProblem(item.network, item.address);
    if (wrong) problems.push(`${where}: ${wrong}`);
    if (!item.label?.trim()) problems.push(`${where}: give ${item.address} a label`);
  });

  const deposits = new Map(trace.transfers.flatMap((transfer) => (transfer.hash ? [[transfer.hash, transfer] as const] : [])));
  const hashes = new Set<string>();
  const seen = new Set<string>();
  data.crossings.forEach((crossing, index) => {
    const where = `Crossing ${index + 1}`;
    const deposit = deposits.get(crossing.deposit);
    if (!deposit) problems.push(`${where}: "${crossing.deposit}" is not a transaction in trace.json`);
    else if (deposit.to !== data.contract) problems.push(`${where}: transaction ${crossing.deposit} does not pay into the bridge contract`);
    if (seen.has(crossing.deposit)) problems.push(`${where}: a second crossing for transaction ${crossing.deposit}`);
    seen.add(crossing.deposit);
    if (!network(crossing.network, where)) return;
    const wrong = otherAddressProblem(crossing.network, crossing.to);
    if (wrong) problems.push(`${where}: ${wrong}`);
    else if (!listed.has(otherKey(crossing.network, crossing.to))) problems.push(`${where}: ${crossing.to} received bridged funds but is not listed under "wallets"`);
    const arrived = amount(crossing.amount, where);
    // A bridge pays out what it took in, less a fee. More coming out than went in means two figures were swapped.
    if (arrived !== undefined && deposit?.token === 'USDT' && arrived > toRaw(deposit.amount)) problems.push(`${where}: ${crossing.amount} USDT arrived but only ${deposit.amount} was sent`);
    if (crossing.hash !== undefined) {
      const bad = otherHashProblem(crossing.network, crossing.hash);
      if (bad) problems.push(`${where}: ${bad}`);
      else if (hashes.has(crossing.hash)) problems.push(`${where}: transaction ${crossing.hash} is listed twice`);
      hashes.add(crossing.hash);
    }
    if (crossing.time !== undefined && Number.isNaN(Date.parse(crossing.time))) problems.push(`${where}: bad time ${crossing.time}`);
    else if (crossing.time !== undefined && deposit && Date.parse(crossing.time) < Date.parse(deposit.time)) problems.push(`${where}: the funds are dated as arriving before they were sent`);
  });

  data.moves.forEach((move, index) => {
    const where = `Move ${index + 1}`;
    if (!network(move.network, where)) return;
    for (const address of [move.from, move.to]) {
      const wrong = otherAddressProblem(move.network, address);
      if (wrong) problems.push(`${where}: ${wrong}`);
    }
    if (!listed.has(otherKey(move.network, move.from))) problems.push(`${where}: the sender ${move.from} is not listed under "wallets"`);
    const bad = otherHashProblem(move.network, move.hash);
    if (bad) problems.push(`${where}: ${bad}`);
    else if (hashes.has(move.hash)) problems.push(`${where}: transaction ${move.hash} is listed twice`);
    hashes.add(move.hash);
    amount(move.amount, where);
    if (Number.isNaN(Date.parse(move.time))) problems.push(`${where}: bad time ${move.time}`);
  });

  return problems;
}
