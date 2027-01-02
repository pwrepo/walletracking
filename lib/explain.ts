/**
 * The Explanation tab: a plain-language account of the trace for someone who has not seen it
 * before, such as a detective or a compliance analyst. Every figure comes from `buildFacts`.
 *
 * The account is built as sections of simple blocks, so the page, the copied text and the raw
 * data file all say exactly the same thing.
 */
import type { BridgeView } from './bridge';
import { explorerName, payoutAddressUrl, payoutTxUrl } from './explorers';
import type { Facts } from './facts';
import type { FixedFloatView } from './fixedfloat';
import { addressUrl, formatAmount, formatTime, fromRaw, shortAddress, shortHash, sumAmounts, toRaw, txUrl } from './format';
import { FIXEDFLOAT_TAG, USDD_CONTRACT, USDD_PSM_CONTRACT } from './known';
import { TAG_TEXT, forOthers } from './labels';
import type { WalletView } from './model';
import type { Transfer } from './types';

export interface RichCell {
  /** The full value. Copied text always uses this. */
  text: string;
  /** A shorter form for the page, such as the start of a hash. */
  display?: string;
  href?: string;
  mono?: boolean;
  num?: boolean;
  strong?: boolean;
}
export type Cell = string | RichCell;

export type Block =
  | { kind: 'para'; text: string; /** A run-in heading, such as the name of who the paragraph is about. */ lead?: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; head: string[]; rows: Cell[][]; foot?: Cell[] };

export interface Section {
  id: 'brief' | 'identifiers' | 'path' | 'pattern' | 'takeovers' | 'destinations' | 'actions' | 'limits';
  title: string;
  blocks: Block[];
}

const day = (iso: string) => formatTime(iso).split(',')[0];
const clock = (iso: string) => formatTime(iso).split(', ')[1].replace(' UTC', '');
const usdt = (amount: string) => formatAmount(amount);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const address = (value: string): RichCell => ({ text: value, href: addressUrl(value), mono: true });
const hash = (value: string): RichCell => ({ text: value, display: shortHash(value), href: txUrl(value), mono: true });
const num = (text: string, strong = false): RichCell => ({ text, num: true, strong });
/** An address or a transaction on another blockchain, linked to that blockchain's explorer. */
const addressOn = (network: string, value: string): RichCell => ({ text: value, href: payoutAddressUrl(network, value), mono: true });
const hashOn = (network: string, value: string): RichCell => ({ text: value, display: shortHash(value), href: payoutTxUrl(network, value), mono: true });
/** "on 2 Dec 2026", or "between 2 Dec 2026 and 18 Dec 2026". */
const when = (first: string, last: string) => (day(first) === day(last) ? `on ${day(first)}` : `between ${day(first)} and ${day(last)}`);
/** "3 seconds", or "0 to 24 seconds". */
const seconds = ([shortest, longest]: [number, number]) => (shortest === longest ? plural(shortest, 'second', 'seconds') : `${shortest} to ${longest} seconds`);
/** "Ethereum", "Ethereum and Arbitrum", "Ethereum, Arbitrum and TON". */
const listed = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

type Shorten = (address: string) => string;

/** "Pool B" stays as it is. "Collector" becomes "Collector (TJLuq3…Pzyz)" so the reader can tell wallets apart. */
function named(wallet: WalletView | undefined, fallback: string, short: Shorten): string {
  if (!wallet) return fallback;
  const label = forOthers(wallet.label);
  return wallet.address && wallet.name !== wallet.label ? `${label} (${short(wallet.address)})` : label;
}

/** The viewer's own clock, for a report that has to give a local date. Left out when no zone is passed. */
function localTime(iso: string, timeZone?: string): string {
  if (!timeZone || timeZone === 'UTC') return '';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium', timeStyle: 'long' }).format(new Date(iso));
  } catch {
    return '';
  }
}

function stepText(facts: Facts, transfer: Transfer, wallets: Map<string, WalletView>, short: Shorten): string {
  const from = named(wallets.get(transfer.from), transfer.from, short);
  const to = named(wallets.get(transfer.to), transfer.to, short);
  const amount = `${formatAmount(transfer.amount, 'full')} ${transfer.token}`;
  const note = transfer.note ? ` ${forOthers(transfer.note)}` : '';
  switch (transfer.tag) {
    case 'fee-topup':
      return `The fee wallet sent ${amount} to the reporting victim's wallet. TRX pays TRON network fees. The same wallet did this shortly before each drain on this trace.`;
    case 'drain':
      return `${amount} left the reporting victim's wallet for a collector wallet (${short(transfer.to)})${facts.theftSeconds === undefined ? '' : `, ${facts.theftSeconds} seconds after the top-up`}.${note}`;
    case 'sweep': {
      const others = facts.othersIntoPathPool;
      const same = others.collectors > 0 ? ` In the same minute ${plural(others.collectors, 'other collector wallet', 'other collector wallets')} paid ${usdt(others.total)} USDT into the same pool.` : '';
      // A collector can pay in more than it took from this victim, because it also held other funds.
      const extra = transfer.token === 'USDT' && facts.theft ? toRaw(transfer.amount) - toRaw(facts.theft.amount) : 0n;
      const more = extra > 0n ? ` That is ${formatAmount(fromRaw(extra), 'full')} USDT more than was taken from the reporting victim, so the collector also held funds from elsewhere.` : '';
      return `The collector paid ${amount} into ${to}.${more}${same}`;
    }
    case 'deposit':
      return transfer.count
        ? `${from} sent ${amount} to FixedFloat in ${transfer.count} orders, each through a one-time deposit address. The last order was at ${clock(facts.pathOrders[facts.pathOrders.length - 1]?.time ?? transfer.time)} UTC.`
        : `${from} sent ${amount} to a one-time FixedFloat deposit address.`;
    case 'move': {
      const target = wallets.get(transfer.to);
      return `${from} sent ${amount} to ${forOthers(target?.label ?? transfer.to)}${target?.address ? `, ${short(target.address)}` : ''}.${note}`;
    }
    default:
      return `${TAG_TEXT[transfer.tag]}: ${from} sent ${amount} to ${to}.${note}`;
  }
}

export interface ExplainOptions {
  /** An IANA time zone, such as America/Chicago. Adds the local time of the theft next to UTC. */
  timeZone?: string;
  /** Write every address in full inside sentences. For a file that a program or a model will read. */
  fullAddresses?: boolean;
  /** What is known about the FixedFloat orders beyond the deposits: forwarding, searches and FixedFloat's own reports. */
  fixedFloat?: FixedFloatView;
  /** Funds that left TRON through a bridge, and where they are on the other blockchain. */
  bridge?: BridgeView;
}

export function buildExplanation(facts: Facts, wallets: Map<string, WalletView>, options: ExplainOptions = {}): Section[] {
  const sections: Section[] = [];
  const { theft, victim, feeWallet, fixedFloat, usdd } = facts;
  const checked = formatTime(facts.checkedAt, false);
  const local = theft ? localTime(theft.time, options.timeZone) : '';
  const short: Shorten = options.fullAddresses ? (value) => value : shortAddress;
  const orders = options.fixedFloat;
  const reportedOnPath = orders ? orders.orders.filter((order) => order.mine && order.outcome.kind === 'record').length : 0;
  const bridge = options.bridge && options.bridge.crossings.length > 0 ? options.bridge : undefined;
  const elsewhere = bridge ? listed(bridge.networks) : '';
  const bridgedByGroup = bridge?.groupCrossings.filter((item) => item.deposit) ?? [];
  const bridgedFrom = bridgedByGroup[0]?.deposit?.time;
  const bridgedTo = bridgedByGroup[bridgedByGroup.length - 1]?.deposit?.time;
  // Busy third-party wallets the group's funds were paid into. The bridge contract has its own part.
  const services = facts.services.filter((item) => item.wallet.id !== bridge?.contract?.id);
  const servicesTotal = sumAmounts(services.map((item) => item.total));
  const servicePayments = services.reduce((sum, item) => sum + item.payments, 0);
  const serviceWallets = services.reduce((sum, item) => sum + (item.wallet.members?.length || 1), 0);
  const span = (first: string, last: string) => (day(first) === day(last) ? day(first) : `${day(first)} to ${day(last)}`);
  // What the bridge paid back out on TRON: funds that crossed and returned.
  const returned = bridge?.returned ?? [];
  const returnedTotal = bridge?.returnedTotal ?? '0';
  // Wallets whose keys were replaced by another address.
  const taken = facts.takeovers;
  const takenCount = taken.list.length;

  // 1. In brief.
  const brief: string[] = [];
  if (theft) {
    brief.push(
      `On ${day(theft.time)} at ${clock(theft.time)} UTC${local ? ` (${local})` : ''}, ${usdt(facts.stolen)} USDT was moved out of the reporting victim's wallet on the TRON blockchain. ` +
        `The owner reports that the transfer was not authorized. USDT is a US-dollar stablecoin issued by Tether.`,
    );
  }
  if (facts.pathSweep && facts.pathOrders.length > 0) {
    const first = facts.pathOrders[0].time;
    const last = facts.pathOrders[facts.pathOrders.length - 1].time;
    const others = facts.othersIntoPathPool.collectors;
    brief.push(
      `The USDT went to a collector wallet. On ${day(facts.pathSweep.time)} at ${clock(facts.pathSweep.time)} UTC that wallet paid it into a pool` +
        `${others > 0 ? `, in the same minute as ${plural(others, 'other collector wallet', 'other collector wallets')}` : ''}. ` +
        `${day(first) === day(facts.pathSweep.time) ? 'Later the same day' : `On ${day(first)}`}, between ${clock(first)} and ${clock(last)} UTC, ${usdt(facts.pathOrdersTotal)} USDT from that pool was sent to FixedFloat, a coin-swap service, in ${facts.pathOrders.length} orders. ` +
        `The public record of the reporting victim's funds ends there. FixedFloat's own records show which coin it paid out and to which address.`,
    );
  }
  if (feeWallet && facts.topUps.length > 0) {
    const otherDrains = facts.drainsAfterTopUp - (facts.theftTopUp ? 1 : 0);
    brief.push(
      `The wallets on this trace act together. One wallet, called the fee wallet here, sends a small amount of TRX to a wallet seconds before that wallet's USDT is moved. TRX is the coin that pays TRON network fees. ` +
        `${facts.theftTopUp ? `It did this ${facts.theftSeconds} seconds before the theft. ` : ''}` +
        `Between ${day(facts.topUps[0].time)} and ${day(facts.topUps[facts.topUps.length - 1].time)} it did the same before ${plural(otherDrains, facts.theftTopUp ? 'other drain' : 'drain', facts.theftTopUp ? 'other drains' : 'drains')}` +
        ` and before ${plural(facts.sweepsAfterTopUp.length, 'collector wallet was', 'collector wallets were')} emptied.`,
    );
  }
  if (takenCount > 0) {
    brief.push(
      `The group also takes wallets over. The keys of a wallet are replaced by another address, and after that only the holder of the new key can move what the wallet holds. ` +
        `On this trace that was done to ${plural(takenCount, 'wallet', 'wallets')} ${when(taken.list[0].time, taken.list[takenCount - 1].time)}.` +
        (taken.drains.length > 0
          ? ` Afterwards, ${when(taken.drains[0].time, taken.drains[taken.drains.length - 1].time)}, ${usdt(taken.drainedTotal)} USDT was moved out of ${taken.drainedWallets === takenCount ? (takenCount === 1 ? 'it' : 'all of them') : `${taken.drainedWallets} of them`}.`
          : '') +
        (taken.frozen.length > 0 ? ` Tether has frozen the USDT in ${takenCount === 1 ? 'it' : `${taken.frozen.length} of them`}.` : '') +
        (victim ? ` The reporting victim's wallet is ${taken.mine ? 'one of them' : 'not one of them'}.` : ''),
    );
  }
  brief.push(
    facts.holders.length > 0
      ? `At the last check, ${checked}, ${plural(facts.holders.length, 'wallet', 'wallets')} tied to the group held ${usdt(facts.holdersTotal)} USDT. Tether can freeze USDT at an address when law enforcement asks it to.` +
          `${facts.pathOrders.length > 0 ? " The reporting victim's own USDT is not part of that sum. It had already gone to FixedFloat." : ''}` +
          `${facts.staleHolders > 0 ? ` ${plural(facts.staleHolders, 'of those figures is', 'of those figures are')} from an earlier check.` : ''}`
      : `At the last check, ${checked}, none of the watched wallets held USDT.`,
  );
  if (bridge && bridgedFrom && bridgedTo) {
    brief.push(
      `${day(bridgedFrom) === day(bridgedTo) ? `On ${day(bridgedFrom)}` : `Between ${day(bridgedFrom)} and ${day(bridgedTo)}`}, ${usdt(bridge.sentByGroup)} USDT from the group's wallets left TRON through a bridge to ${elsewhere}. ` +
        (bridge.holders.length > 0
          ? `At the last check, ${plural(bridge.holders.length, 'wallet', 'wallets')} there held ${usdt(bridge.heldTotal)} USDT. Tether issues USDT on ${elsewhere} too and can freeze it there in the same way.` +
            `${bridge.staleHolders.length > 0 ? ` ${plural(bridge.staleHolders.length, 'of those figures is', 'of those figures are')} from an earlier check.` : ''}`
          : `At the last check, none of the wallets watched there held USDT.`) +
        (returned.length > 0
          ? ` ${usdt(returnedTotal)} USDT came back to TRON through the same bridge, ${day(returned[0].time) === day(returned[returned.length - 1].time) ? `on ${day(returned[0].time)}` : `between ${day(returned[0].time)} and ${day(returned[returned.length - 1].time)}`}, to wallets on this trace.` +
            `${toRaw(returnedTotal) > toRaw(bridge.sentByGroup) ? " That is more than the group's wallets sent across, because the payments back also carried USDT from senders this trace does not tie to the drains." : ''}`
          : ''),
    );
  }
  if (services.length > 0) {
    const largest = services[0];
    brief.push(
      `${usdt(servicesTotal)} USDT from the group's wallets was paid into ${plural(serviceWallets, 'busy wallet that also handles', 'busy wallets that also handle')} funds from many other senders` +
        `${services.length > 1 && largest.wallet.address ? `, ${usdt(largest.total)} USDT of it into one wallet (${largest.wallet.address})` : ''}. ` +
        `Who runs ${serviceWallets === 1 ? 'it' : 'them'} is not known. If ${serviceWallets === 1 ? 'it' : 'one'} belongs to an exchange or a payment service, its records would show whose account the payments were credited to.`,
    );
  }
  if (facts.discovered.length > 0) {
    brief.push(`The latest check also found ${plural(facts.discovered.length, 'movement that is', 'movements that are')} not in the saved trace yet. ${facts.discovered.length === 1 ? 'It is' : 'They are'} listed in the timeline and left out of the figures here until reviewed.`);
  }
  sections.push({ id: 'brief', title: 'In brief', blocks: brief.map((text) => ({ kind: 'para', text })) });

  // 2. Key identifiers.
  const identifiers: Cell[][] = [
    ['Blockchain', 'TRON mainnet'],
    ['Token taken', 'USDT (TRC-20)'],
    ['USDT contract', address(facts.usdtContract)],
  ];
  if (victim?.address) identifiers.push(["Reporting victim's wallet", address(victim.address)]);
  if (theft) {
    identifiers.push(['Time of the theft', `${formatTime(theft.time)}${local ? ` (${local})` : ''}`]);
    identifiers.push(['Amount taken', `${formatAmount(theft.amount, 'full')} USDT`]);
    if (theft.hash) identifiers.push(['Theft transaction', { text: theft.hash, href: txUrl(theft.hash), mono: true }]);
    identifiers.push(['First receiving wallet (collector)', address(theft.to)]);
  }
  if (facts.pathPool?.address) identifiers.push([`Pool the funds entered (${facts.pathPool.label})`, address(facts.pathPool.address)]);
  if (feeWallet?.address) identifiers.push(['Fee wallet', address(feeWallet.address)]);
  for (const payer of taken.feePayers) if (payer.wallet.address) identifiers.push([forOthers(payer.wallet.label), address(payer.wallet.address)]);
  if (fixedFloat.wallet?.address) identifiers.push(['FixedFloat hot wallet', address(fixedFloat.wallet.address)]);
  if (usdd.conversions.length > 0) {
    identifiers.push(['USDD token contract', address(USDD_CONTRACT)]);
    identifiers.push(['USDD swap contract (PSM)', address(USDD_PSM_CONTRACT)]);
  }
  if (bridge?.contract?.address) identifiers.push(['Bridge contract on TRON', address(bridge.contract.address)]);
  for (const holder of bridge?.holders ?? []) identifiers.push([`${holder.network} address holding bridged USDT`, addressOn(holder.network, holder.address)]);
  const explorers = bridge ? bridge.networks.flatMap((network) => (explorerName(network) ? [`${network} addresses and transactions can be looked up on ${explorerName(network)}.`] : [])) : [];
  sections.push({
    id: 'identifiers',
    title: 'Key identifiers',
    blocks: [
      { kind: 'table', head: ['Item', 'Value'], rows: identifiers },
      { kind: 'para', text: `Each TRON address and transaction can be looked up on tronscan.org.${explorers.length ? ` ${explorers.join(' ')}` : ''} Every other address and transaction on the trace is under Raw data.` },
    ],
  });

  // 3. The reporting victim's funds, step by step.
  if (facts.path.length > 0) {
    sections.push({
      id: 'path',
      title: "What happened to the reporting victim's funds",
      blocks: [
        {
          kind: 'table',
          head: ['Step', 'Time (UTC)', 'What happened', 'Transaction'],
          rows: facts.path.map((transfer, index) => [
            String(index + 1),
            formatTime(transfer.time).replace(' UTC', ''),
            stepText(facts, transfer, wallets, short),
            transfer.hash ? hash(transfer.hash) : transfer.count ? `${transfer.count} transactions, listed under Raw data` : 'Not recorded',
          ]),
        },
        {
          kind: 'para',
          text:
            'FixedFloat takes in one coin and pays out another to an address the customer gives it. The payout is not linked to the deposit on the public record, so the trace of these funds cannot go further without FixedFloat.' +
            (reportedOnPath > 0 ? ` FixedFloat has reported on ${reportedOnPath} of these ${facts.pathOrders.length} orders so far. What it reported is on the FixedFloat graph and under Raw data.` : ''),
        },
      ],
    });
  }

  // 4. What ties the wallets together.
  if (feeWallet?.address) {
    const points: string[] = [];
    if (facts.drainSeconds) {
      points.push(
        `${facts.drainsAfterTopUp} of the ${plural(facts.drains.length, 'drain', 'drains')} on this trace came ${facts.drainSeconds[0]} to ${facts.drainSeconds[1]} seconds after the fee wallet sent TRX to the drained wallet. Together they took ${usdt(facts.drainedTotal)} USDT.`,
      );
    }
    const takenWithoutTopUp = facts.drains.filter((fact) => fact.takenOver && !fact.topUp).length;
    if (takenWithoutTopUp > 0) {
      points.push(
        `${takenWithoutTopUp} of the other ${plural(facts.drains.length - facts.drainsAfterTopUp, 'drain', 'drains')} ${takenWithoutTopUp === 1 ? 'was' : 'were'} out of wallets whose keys had been replaced first. They are described under "Wallets that were taken over".`,
      );
    }
    if (facts.sweepSeconds) {
      points.push(`${plural(facts.sweepsAfterTopUp.length, 'collector wallet was', 'collector wallets were')} emptied into a pool ${facts.sweepSeconds[0]} to ${facts.sweepSeconds[1]} seconds after the fee wallet sent them TRX.`);
    }
    if (facts.pools.length > 0) {
      points.push(`Collector wallets are emptied into a new pool within seconds of each other. ${plural(facts.pools.length, 'pool has', 'pools have')} been used so far, and ${usdt(facts.sweptTotal)} USDT was swept into them.`);
    }
    sections.push({
      id: 'pattern',
      title: 'What ties the wallets together',
      blocks: [
        { kind: 'para', text: `The fee wallet (${feeWallet.address}) made ${plural(facts.topUps.length, 'top-up', 'top-ups')} of about 0.6 TRX on this trace. It pays the network fee for each move, which points to one operator behind the drains, the collectors and the pools.` },
        { kind: 'list', items: points },
        {
          kind: 'table',
          head: ['Pool', 'Address', 'First filled (UTC)', 'USDT swept in', 'USDT held now', 'What happened next'],
          rows: facts.pools.map((pool) => [
            pool.wallet.label,
            address(pool.wallet.address!),
            formatTime(pool.firstSweep).replace(' UTC', ''),
            num(formatAmount(pool.sweptIn)),
            // A watched pool shows what the check read, even when that is nothing. The others were empty when last traced.
            num(pool.wallet.balance ? formatAmount(pool.wallet.balance.usdt) : 'Emptied'),
            forOthers(pool.wallet.note ?? ''),
          ]),
        },
        ...(facts.pools.some((pool) => !pool.wallet.balance)
          ? [{ kind: 'para' as const, text: `Pools shown as emptied were empty when the trace was last followed by hand, ${formatTime(facts.tracedTo, false)}. The live check does not read them again.` }]
          : []),
      ],
    });
  }

  // 5. Wallets that were taken over.
  if (takenCount > 0) {
    // What became of each wallet after the change: the drains out of the wallet or group it belongs to, which the second table lists by the same time.
    const onTrace = new Map(taken.wallets.flatMap((item) => item.takeovers.map((takeover) => [takeover.wallet, item.wallet] as const)));
    const movedOut = (takeover: (typeof taken.list)[number]): string => {
      const on = onTrace.get(takeover.wallet);
      const out = taken.drains.filter((drain) => drain.from === on?.id);
      if (out.length > 0) return out.map((drain) => `${(drain.count ?? 1) > 1 ? 'From ' : ''}${formatTime(drain.time).replace(' UTC', '')}`).join('. ');
      return on?.frozen ? 'None. Frozen by Tether' : 'None on this trace';
    };
    const points: string[] = [];
    if (taken.drains.length > 0) {
      points.push(
        `${usdt(taken.drainedTotal)} USDT was moved out of ${taken.drainedWallets === takenCount ? (takenCount === 1 ? 'it' : 'all of them') : `${taken.drainedWallets} of them`} ${when(taken.drains[0].time, taken.drains[taken.drains.length - 1].time)}, ` +
          `in every case after the keys had been replaced. The second table lists those transfers.`,
      );
    }
    taken.feePayers.forEach((payer, index) => {
      points.push(
        `${index === 0 ? 'Changing the keys of a wallet costs 100 TRX on TRON. ' : ''}` +
          `${forOthers(payer.wallet.label)}${payer.wallet.address ? ` (${payer.wallet.address})` : ''} sent TRX to ${payer.paid === takenCount ? (takenCount === 1 ? 'the wallet' : `all ${takenCount} wallets`) : `${payer.paid} of the ${takenCount} wallets`} ` +
          `${seconds(payer.seconds)} before ${payer.paid === 1 ? 'its keys' : 'their keys'} were replaced.` +
          (payer.fundedBy.length > 0
            ? ` Wallets on this trace sent it TRX in turn: ${listed(payer.fundedBy.map((item) => `${named(item.wallet, item.wallet.id, short)} ${formatAmount(item.trx, 'full')} TRX ${when(item.first, item.last)}`))}. That ties the takeovers to the wallets behind the drains.`
            : ''),
      );
    });
    points.push(`The new keys are held by ${plural(taken.keyHolders.length, 'address', 'addresses')}, listed in the third table. Whoever took the wallets over controls ${taken.keyHolders.length === 1 ? 'it' : 'them'}.`);
    for (const wallet of taken.frozen) {
      const frozen = wallet.frozen!;
      const replaced = taken.wallets.find((item) => item.wallet.id === wallet.id)?.takeovers[0]?.time;
      points.push(
        `The USDT in ${takenCount === 1 ? 'it' : 'one of them'}, ${wallet.address}, is frozen: the USDT contract reports the address as blacklisted, which is how Tether freezes USDT.` +
          `${frozen.since ? ` Tether froze it on ${day(frozen.since)}${replaced ? `, ${frozen.since < replaced ? 'before' : 'after'} its keys were replaced` : ''}.` : ''}` +
          ` It held ${formatAmount(frozen.usdt, 'full')} USDT when that was read, ${formatTime(frozen.readAt, false)}. The holder of its key cannot move that.`,
      );
    }
    if (victim) points.push(`The reporting victim's wallet is ${taken.mine ? 'one of these wallets' : 'not one of these wallets'}.`);
    const blocks: Block[] = [
      {
        kind: 'para',
        text:
          `${plural(takenCount, 'wallet', 'wallets')} on this trace had ${takenCount === 1 ? 'its' : 'their'} keys replaced by another address, ${when(taken.list[0].time, taken.list[takenCount - 1].time)}. ` +
          `On TRON that is done with a transaction signed by the key that controls the wallet at that moment. So each change was signed with the wallet's own key: by someone who had got hold of that key, or by the owner, who can be tricked into signing such a transaction. ` +
          `After the change the old key moves nothing. Only the holder of the new key can move what the wallet holds.`,
      },
      { kind: 'list', items: points },
    ];
    for (const payer of taken.feePayers) {
      if (payer.wallet.note) blocks.push({ kind: 'para', lead: forOthers(payer.wallet.label), text: forOthers(payer.wallet.note) });
    }
    blocks.push(
      { kind: 'para', text: 'Each takeover, oldest first. The last column gives the time of the row in the second table that emptied the wallet. The wallet notes under Raw data say what each wallet received before its keys were replaced.' },
      {
        kind: 'table',
        head: ['#', 'Keys replaced (UTC)', 'Wallet taken over', 'Key now held by', 'Key-change transaction', 'Transaction that sent the fee', 'USDT moved out (UTC)'],
        rows: taken.list.map((takeover, index) => [
          String(index + 1),
          formatTime(takeover.time).replace(' UTC', ''),
          address(takeover.wallet),
          address(takeover.keyHolder),
          hash(takeover.hash),
          takeover.fee ? hash(takeover.fee.hash) : '',
          movedOut(takeover),
        ]),
      },
    );
    if (taken.drains.length > 0) {
      blocks.push(
        { kind: 'para', text: 'USDT moved out of these wallets after their keys were replaced:' },
        {
          kind: 'table',
          head: ['Time (UTC)', 'USDT', 'Out of', 'Sent to', 'Address', 'Transaction'],
          rows: taken.drains.map((drain) => {
            const from = wallets.get(drain.from);
            const to = wallets.get(drain.to);
            return [
              formatTime(drain.time).replace(' UTC', ''),
              num(formatAmount(drain.amount, 'full')),
              from?.address ? address(from.address) : forOthers(from?.label ?? drain.from),
              forOthers(to?.label ?? drain.to),
              to?.address ? address(to.address) : '',
              drain.hash ? hash(drain.hash) : drain.count ? `${drain.count} transactions` : 'Not recorded',
            ];
          }),
          foot: ['Total', num(formatAmount(taken.drainedTotal, 'full'), true), plural(taken.drainedWallets, 'wallet', 'wallets'), '', '', ''],
        },
      );
    }
    blocks.push(
      { kind: 'para', text: 'The addresses that hold the new keys:' },
      {
        kind: 'table',
        head: ['Key holder', 'Wallets whose key it holds'],
        rows: taken.keyHolders.map((holder) => [address(holder.address), num(String(holder.wallets))]),
        foot: [`Total for ${plural(taken.keyHolders.length, 'address', 'addresses')}`, num(String(takenCount), true)],
      },
    );
    sections.push({ id: 'takeovers', title: 'Wallets that were taken over', blocks });
  }

  // 6. Where the funds went.
  const destinations: Cell[][] = [];
  if (fixedFloat.orders.length > 0) {
    destinations.push([
      'FixedFloat, a coin-swap service',
      num(usdt(fixedFloat.total)),
      `${day(fixedFloat.orders[0].time)} to ${day(fixedFloat.orders[fixedFloat.orders.length - 1].time)}`,
      `${fixedFloat.orders.length} orders. FixedFloat paid out another coin to addresses only it knows.`,
    ]);
  }
  if (usdd.conversions.length > 0) {
    destinations.push([
      'Swapped for USDD, another stablecoin',
      num(usdt(usdd.total)),
      `${day(usdd.conversions[0].time)} to ${day(usdd.conversions[usdd.conversions.length - 1].time)}`,
      `${plural(usdd.conversions.length, 'swap', 'swaps')} through a smart contract. The figure includes USDT that reached the converting wallets from other busy wallets, which the trace does not tie to the drains. USDD has no issuer that can freeze it.`,
    ]);
  }
  if (bridge && bridgedFrom && bridgedTo) {
    destinations.push([
      `Sent through a bridge to ${elsewhere}`,
      num(usdt(bridge.sentByGroup)),
      day(bridgedFrom) === day(bridgedTo) ? day(bridgedFrom) : `${day(bridgedFrom)} to ${day(bridgedTo)}`,
      `${plural(bridgedByGroup.length, 'payment', 'payments')} into a smart contract that pays USDT out on another blockchain. ${usdt(bridge.arrivedFromGroup)} USDT arrived after the bridge's fee. Each crossing is on the public record of both blockchains, so the funds can be followed.` +
        `${returned.length > 0 ? ` ${usdt(returnedTotal)} USDT later came back to TRON through the same bridge.` : ''}`,
    ]);
  }
  if (services.length > 0) {
    destinations.push([
      'Paid into other busy wallets',
      num(usdt(servicesTotal)),
      span(services.map((item) => item.first).sort()[0], services.map((item) => item.last).sort().reverse()[0]),
      `${plural(servicePayments, 'payment', 'payments')} into ${plural(serviceWallets, 'wallet that also handles', 'wallets that also handle')} funds from many other senders. ` +
        `Who runs ${serviceWallets === 1 ? 'it' : 'them'} is not known. The trace of these funds stops there.`,
    ]);
  }
  if (facts.holders.length > 0) {
    destinations.push(['Still held as USDT by the group', num(usdt(facts.holdersTotal)), `At ${checked}`, `${plural(facts.holders.length, 'wallet', 'wallets')}${bridge ? ' on TRON' : ''}. Tether can freeze these.`]);
  }
  if (bridge && bridge.holders.length > 0) {
    destinations.push([
      `Held as USDT on ${elsewhere}`,
      num(usdt(bridge.heldTotal)),
      `At ${checked}`,
      `${plural(bridge.holders.length, 'wallet', 'wallets')}. This is where the bridged USDT is now. Tether can freeze it there too.` +
        `${toRaw(bridge.arrivedFromOthers) > 0n ? ` ${usdt(bridge.arrivedFromOthers)} USDT that reached wallets there through the bridge was not sent by wallets this trace ties to the drains, so the figure can include some of that.` : ''}`,
    ]);
  }
  if (facts.uncertain.length > 0) {
    destinations.push(['Held by a wallet whose owner is uncertain', num(usdt(facts.uncertainTotal)), `At ${checked}`, facts.uncertain.map((wallet) => forOthers(wallet.note ?? wallet.label)).join(' ')]);
  }
  if (destinations.length > 0) {
    sections.push({
      id: 'destinations',
      title: "Where the group's funds went",
      blocks: [
        { kind: 'table', head: ['Where', 'USDT', 'When', 'What that means'], rows: destinations },
        {
          kind: 'para',
          text:
            'These rows are the main exits, not a full set of accounts. They do not add up to the amount swept into the pools, because some wallets also handled funds from elsewhere.' +
            `${returned.length > 0 ? ' Funds that came back through the bridge are counted in the bridge row and again in any row for where they went next.' : ''}`,
        },
      ],
    });
  }

  // 7. What can be done, and who holds the records.
  const actions: Block[] = [];
  if (facts.holders.length > 0 || facts.uncertain.length > 0) {
    actions.push({
      kind: 'para',
      lead: 'Tether',
      text: `It issues USDT and can freeze it at an address. These are the wallets tied to the group that held USDT at ${checked}. Balances change, so check again right before sending the list.`,
    });
    actions.push({
      kind: 'table',
      head: ['Wallet', 'Address', 'USDT', 'Why it is tied to the group'],
      rows: facts.holders.map((wallet) => [
        wallet.label,
        address(wallet.address!),
        num(formatAmount(wallet.balance!.usdt, 'full')),
        `${wallet.balance!.asOf ? `Not read in the latest check. Figure from ${formatTime(wallet.balance!.asOf, false)}. ` : ''}${forOthers(wallet.note ?? '')}`,
      ]),
      foot: [`Total in ${plural(facts.holders.length, 'wallet', 'wallets')}`, '', num(formatAmount(facts.holdersTotal, 'full'), true), ''],
    });
    if (facts.uncertain.length > 0) {
      actions.push({
        kind: 'para',
        text: `Left out of that total: ${facts.uncertain.map((wallet) => `${wallet.address} holds ${formatAmount(wallet.balance!.usdt, 'full')} USDT. ${forOthers(wallet.note ?? '')}`).join(' ')}`,
      });
    }
  }
  if (facts.frozen.length > 0) {
    actions.push({
      kind: 'para',
      lead: 'Already frozen',
      text:
        `The USDT contract reports ${plural(facts.frozen.length, 'wallet', 'wallets')} on this trace as blacklisted, which is how Tether freezes USDT. ` +
        `${facts.frozen
          .map(
            (wallet) =>
              `${wallet.address} ${wallet.frozen!.since ? `was put on the blacklist on ${formatTime(wallet.frozen!.since, false)}${wallet.frozen!.hash ? `, in transaction ${wallet.frozen!.hash},` : ''} and ` : ''}` +
              `held ${formatAmount(wallet.frozen!.usdt, 'full')} USDT when it was read on ${formatTime(wallet.frozen!.readAt, false)}. ${forOthers(wallet.note ?? '')}`,
          )
          .join(' ')} ` +
        `Tether's records show why it froze ${facts.frozen.length === 1 ? 'that address' : 'those addresses'} and at whose request.`,
    });
  }
  if (bridge && (bridge.holders.length > 0 || bridge.uncertain.length > 0)) {
    actions.push({
      kind: 'para',
      lead: `Tether, on ${elsewhere}`,
      text: `Tether issues USDT on ${elsewhere} as well and can freeze it at an address there. These are the wallets on ${elsewhere} that held USDT bridged from this trace at ${checked}. Balances change, so check again right before sending the list.`,
    });
    actions.push({
      kind: 'table',
      head: ['Wallet', 'Blockchain', 'Address', 'USDT', 'Why it is tied to the group'],
      rows: bridge.holders.map((wallet) => [
        wallet.label,
        wallet.network,
        addressOn(wallet.network, wallet.address),
        num(formatAmount(wallet.balance!.usdt, 'full')),
        `${wallet.balance!.asOf ? `Not read in the latest check. Figure from ${formatTime(wallet.balance!.asOf, false)}. ` : ''}${forOthers(wallet.note ?? '')}`,
      ]),
      foot: [`Total in ${plural(bridge.holders.length, 'wallet', 'wallets')}`, '', '', num(formatAmount(bridge.heldTotal, 'full'), true), ''],
    });
    if (bridge.uncertain.length > 0) {
      actions.push({
        kind: 'para',
        text: `Left out of that total: ${bridge.uncertain.map((wallet) => `${wallet.address} on ${wallet.network} holds ${formatAmount(wallet.balance!.usdt, 'full')} USDT. ${forOthers(wallet.note ?? '')}`).join(' ')}`,
      });
    }
  }
  if (bridge) {
    const outsiders = bridge.crossings.filter((item) => !item.fromGroup).length;
    actions.push({
      kind: 'para',
      lead: 'The bridge',
      text:
        `The funds crossed through a smart contract${bridge.contract?.address ? ` (${bridge.contract.address} on TRON)` : ''}, not a company, so there are no customer records to ask for at that step. ` +
        `What the contract records, in public, is the blockchain and the address each payment was sent on to.` +
        `${outsiders > 0 ? ` The table also lists ${plural(outsiders, 'payment', 'payments')} from a wallet this trace does not tie to the group, because ${outsiders === 1 ? 'it' : 'they'} went to the same address.` : ''}`,
    });
    actions.push({
      kind: 'table',
      head: ['#', 'Sent on TRON (UTC)', 'USDT sent', 'Sent by', 'TRON transaction', 'Arrived on', 'Paid to', 'USDT arrived', 'Transaction there'],
      rows: bridge.crossings.map((item) => [
        String(item.n),
        item.deposit ? formatTime(item.deposit.time).replace(' UTC', '') : 'Not recorded',
        num(item.deposit ? formatAmount(item.deposit.amount, 'full') : ''),
        `${named(item.sender, item.deposit?.from ?? 'Not recorded', short)}${item.fromGroup ? '' : ', not tied to the group'}`,
        hash(item.crossing.deposit),
        item.crossing.network,
        addressOn(item.crossing.network, item.crossing.to),
        num(formatAmount(item.crossing.amount, 'full')),
        item.crossing.hash ? hashOn(item.crossing.network, item.crossing.hash) : 'Not recorded',
      ]),
    });
    if (bridge.moves.length > 0) {
      actions.push({ kind: 'para', text: `After the bridge, on ${elsewhere}:` });
      actions.push({
        kind: 'table',
        head: ['Time (UTC)', 'Blockchain', 'USDT', 'From', 'To', 'Transaction', 'Note'],
        rows: bridge.moves.map((move) => [
          formatTime(move.time).replace(' UTC', ''),
          move.network,
          num(formatAmount(move.amount, 'full')),
          addressOn(move.network, move.from),
          addressOn(move.network, move.to),
          hashOn(move.network, move.hash),
          [bridge.nameOf(move.network, move.to) ? `To ${bridge.nameOf(move.network, move.to)}.` : '', forOthers(move.note ?? '')].filter(Boolean).join(' '),
        ]),
      });
      if (bridge.paidOn.length > 0) {
        actions.push({
          kind: 'para',
          text:
            `${plural(bridge.paidOn.length, 'transfer', 'transfers')} in that table, ${usdt(bridge.paidOnTotal)} USDT in all, went to ${bridge.paidOn.length === 1 ? 'an address that is not a wallet' : 'addresses that are not wallets'} on this trace.` +
            `${bridge.paidOn.every((move) => move.note) ? ` The note on each says where it went from there.` : ''}`,
        });
      }
    }
    if (returned.length > 0) {
      actions.push({
        kind: 'para',
        text:
          `The bridge was also used in the other direction: USDT paid into it on ${elsewhere} was paid out by its contract on TRON. ` +
          `${returned.length === 1 ? 'This is the payment' : `These are the ${returned.length} payments`} it made to wallets on this trace, ${usdt(returnedTotal)} USDT in all:`,
      });
      actions.push({
        kind: 'table',
        head: ['Time (UTC)', 'USDT', 'Paid to', 'Address', 'TRON transaction', 'Note'],
        rows: returned.map((transfer) => {
          const to = wallets.get(transfer.to);
          return [
            formatTime(transfer.time).replace(' UTC', ''),
            num(formatAmount(transfer.amount, 'full')),
            forOthers(to?.label ?? transfer.to),
            to?.address ? address(to.address) : '',
            transfer.hash ? hash(transfer.hash) : 'Not recorded',
            forOthers(transfer.note ?? ''),
          ];
        }),
        foot: ['Total', num(formatAmount(returnedTotal, 'full'), true), '', '', '', ''],
      });
    }
    if (bridge.discovered.length > 0) {
      actions.push({
        kind: 'para',
        text: `The latest check also found ${plural(bridge.discovered.length, 'movement', 'movements')} of USDT out of these wallets that ${bridge.discovered.length === 1 ? 'is' : 'are'} not in the saved trace yet. ${bridge.discovered.length === 1 ? 'It is' : 'They are'} listed with the freeze list and left out of the figures here until reviewed.`,
      });
    }
  }
  if (services.length > 0) {
    actions.push({
      kind: 'para',
      lead: 'Other busy wallets',
      text:
        `${usdt(servicesTotal)} USDT from the group's wallets was paid into ${plural(serviceWallets, 'busy wallet that also handles', 'busy wallets that also handle')} funds from many other senders. ` +
        `${serviceWallets === 1 ? 'It is' : 'They are'} named for how ${serviceWallets === 1 ? 'it behaves' : 'they behave'}, and who runs ${serviceWallets === 1 ? 'it' : 'them'} is not known. ` +
        `A wallet that collects from many one-time addresses is how an exchange or a payment service takes deposits. If one of these belongs to such a service, its records would show whose account each payment was credited to.`,
    });
    actions.push({
      kind: 'table',
      head: ['Wallet', 'Address', 'USDT paid in', 'Payments', 'When', 'What is known'],
      rows: services.map((item) => [
        item.wallet.label,
        item.wallet.address ? address(item.wallet.address) : (item.wallet.members ?? []).join(', '),
        num(formatAmount(item.total, 'full')),
        num(String(item.payments)),
        span(item.first, item.last),
        forOthers(item.wallet.note ?? ''),
      ]),
      foot: ['Total', '', num(formatAmount(servicesTotal, 'full'), true), num(String(servicePayments), true), '', ''],
    });
  }
  if (fixedFloat.orders.length > 0) {
    actions.push({
      kind: 'para',
      lead: 'FixedFloat',
      text:
        `It received ${usdt(fixedFloat.total)} USDT in ${fixedFloat.orders.length} orders. Each order went through a one-time deposit address that forwarded to one wallet` +
        `${fixedFloat.wallet?.address ? ` (${fixedFloat.wallet.address}), which the Tronscan explorer tags "${FIXEDFLOAT_TAG}"` : ''}. ` +
        `For each order FixedFloat's records should show the coin paid out, the address it was paid to, and the time and internet address the order came from.` +
        `${facts.pathOrders.length > 0 ? ` The ${facts.pathOrders.length} orders marked below carry the reporting victim's funds.` : ''} Every deposit transaction is listed under Raw data.`,
    });
    if (orders) {
      const searched = orders.searches.some((search) => search.network === 'TRON' && search.result === 'none');
      actions.push({
        kind: 'para',
        text:
          `${orders.forwardSeconds ? `Each deposit was forwarded from its one-time address to that wallet ${orders.forwardSeconds[0]} to ${orders.forwardSeconds[1]} seconds after it arrived. ` : ''}` +
          `${searched ? 'The public TRON record was searched for payouts that match these orders and none was found. If the orders were paid out, it was in a coin on another blockchain. ' : ''}` +
          (orders.confirmed > 0
            ? `FixedFloat has reported on ${orders.confirmed} of the ${orders.orders.length} orders so far.`
            : `Nothing from FixedFloat's own records has been added to this trace yet.`),
      });
    }
    actions.push({
      kind: 'table',
      head: ['Date', 'Orders', 'USDT', 'First and last (UTC)', 'Sent by', "Reporting victim's funds"],
      rows: fixedFloat.groups.map((group) => [
        day(group.first),
        num(String(group.orders.length)),
        num(formatAmount(group.total)),
        `${clock(group.first)} to ${clock(group.last)}`,
        address(group.payer.address!),
        group.mine ? 'Yes' : 'No',
      ]),
      foot: ['Total', num(String(fixedFloat.orders.length), true), num(formatAmount(fixedFloat.total), true), '', '', ''],
    });
  }
  if (usdd.conversions.length > 0) {
    actions.push({
      kind: 'para',
      lead: 'USDD',
      text:
        `The swaps into USDD ran through a smart contract, not a company, so there is no one to ask for customer records at that step. ` +
        `${usdd.hubs.length > 0 ? `The USDD then went to ${plural(usdd.hubs.length, 'busy wallet that mixes', 'busy wallets that mix')} funds from many senders (${usdd.hubs.map((hub) => `${hub.label}, ${hub.address}`).join('; ')}). ` : ''}` +
        `The places it can still be stopped are where it is swapped back to USDT or paid into an exchange.`,
    });
  }
  if (actions.length > 0) sections.push({ id: 'actions', title: 'What can be done, and who holds the records', blocks: actions });

  // 8. Limits.
  sections.push({
    id: 'limits',
    title: 'What this trace shows and does not show',
    blocks: [
      {
        kind: 'list',
        items: [
          `It shows movements recorded on the public TRON blockchain${bridge ? ` and, for funds that crossed the bridge, on ${elsewhere}` : ''}. Anyone can check each one by its transaction hash.`,
          'It shows that the wallets act together: one wallet pays the fees before the drains, and collector wallets are emptied into pools within seconds of each other.',
          'It does not show who controls the wallets.',
          "It does not show how the reporting victim's wallet was accessed.",
          ...(takenCount > 0
            ? [`It shows which wallets had their keys replaced, when, and which address holds each key now. It does not show whether a change was signed by someone who had got hold of the wallet's key or by an owner who was tricked into signing it.`]
            : []),
          "Wallets labelled Drained wallet or Sender, other than the reporting victim's, probably belong to other victims. Nothing here suggests they are involved.",
          `Names of services describe how a wallet behaves.${fixedFloat.wallet ? ` The FixedFloat hot wallet carries that tag on Tronscan.` : ''} The hubs and service wallets are not confirmed identities.`,
          `The trace was followed by hand up to ${formatTime(facts.tracedTo, false)}. Balances were last read at ${checked}.`,
        ],
      },
    ],
  });

  return sections;
}

const cellText = (cell: Cell) => (typeof cell === 'string' ? cell : cell.text);

/** Plain text for an email, a report form or a printout. Addresses and hashes are written in full. */
export function explanationText(sections: Section[], title: string): string {
  const out: string[] = [title.toUpperCase(), ''];
  for (const section of sections) {
    out.push(section.title.toUpperCase(), '');
    for (const block of section.blocks) {
      if (block.kind === 'para') out.push(`${block.lead ? `${block.lead}. ` : ''}${block.text}`, '');
      else if (block.kind === 'list') out.push(...block.items.map((item) => `- ${item}`), '');
      else {
        // Two columns read as "Item: value". Wider tables become one line per row, each value with its column name.
        const pairs = (cells: Cell[], from: number) =>
          cells.flatMap((cell, index) => (index < from || cellText(cell) === '' ? [] : [`${block.head[index]}: ${cellText(cell)}`]));
        const line = (cells: Cell[]) => (block.head.length === 2 ? `${cellText(cells[0])}: ${cellText(cells[1])}` : `- ${pairs(cells, 0).join(' | ')}`);
        out.push(...block.rows.map(line));
        if (block.foot) out.push([cellText(block.foot[0]), ...pairs(block.foot, 1)].join(' | '));
        out.push('');
      }
    }
  }
  return `${out.join('\n').trim()}\n`;
}
