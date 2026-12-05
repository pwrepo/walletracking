/**
 * The Explanation tab: a plain-language account of the trace for someone who has not seen it
 * before, such as a detective or a compliance analyst. Every figure comes from `buildFacts`.
 *
 * The account is built as sections of simple blocks, so the page, the copied text and the raw
 * data file all say exactly the same thing.
 */
import type { Facts } from './facts';
import type { FixedFloatView } from './fixedfloat';
import { addressUrl, formatAmount, formatTime, fromRaw, shortAddress, shortHash, toRaw, txUrl } from './format';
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
  id: 'brief' | 'identifiers' | 'path' | 'pattern' | 'destinations' | 'actions' | 'limits';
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
}

export function buildExplanation(facts: Facts, wallets: Map<string, WalletView>, options: ExplainOptions = {}): Section[] {
  const sections: Section[] = [];
  const { theft, victim, feeWallet, fixedFloat, usdd } = facts;
  const checked = formatTime(facts.checkedAt, false);
  const local = theft ? localTime(theft.time, options.timeZone) : '';
  const short: Shorten = options.fullAddresses ? (value) => value : shortAddress;
  const orders = options.fixedFloat;
  const reportedOnPath = orders ? orders.orders.filter((order) => order.mine && order.outcome.kind === 'record').length : 0;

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
  brief.push(
    facts.holders.length > 0
      ? `At the last check, ${checked}, ${plural(facts.holders.length, 'wallet', 'wallets')} tied to the group held ${usdt(facts.holdersTotal)} USDT. Tether can freeze USDT at an address when law enforcement asks it to.` +
          `${facts.pathOrders.length > 0 ? " The reporting victim's own USDT is not part of that sum. It had already gone to FixedFloat." : ''}` +
          `${facts.staleHolders > 0 ? ` ${plural(facts.staleHolders, 'of those figures is', 'of those figures are')} from an earlier check.` : ''}`
      : `At the last check, ${checked}, none of the watched wallets held USDT.`,
  );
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
  if (fixedFloat.wallet?.address) identifiers.push(['FixedFloat hot wallet', address(fixedFloat.wallet.address)]);
  if (usdd.conversions.length > 0) {
    identifiers.push(['USDD token contract', address(USDD_CONTRACT)]);
    identifiers.push(['USDD swap contract (PSM)', address(USDD_PSM_CONTRACT)]);
  }
  sections.push({
    id: 'identifiers',
    title: 'Key identifiers',
    blocks: [
      { kind: 'table', head: ['Item', 'Value'], rows: identifiers },
      { kind: 'para', text: 'Each address and transaction can be looked up on tronscan.org. Every other address and transaction on the trace is under Raw data.' },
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

  // 5. Where the funds went.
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
  if (facts.holders.length > 0) {
    destinations.push(['Still held as USDT by the group', num(usdt(facts.holdersTotal)), `At ${checked}`, `${plural(facts.holders.length, 'wallet', 'wallets')}. Tether can freeze these.`]);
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
        { kind: 'para', text: 'These rows are the main exits, not a full set of accounts. They do not add up to the amount swept into the pools, because some wallets also handled funds from elsewhere.' },
      ],
    });
  }

  // 6. What can be done, and who holds the records.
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

  // 7. Limits.
  sections.push({
    id: 'limits',
    title: 'What this trace shows and does not show',
    blocks: [
      {
        kind: 'list',
        items: [
          'It shows movements recorded on the public TRON blockchain. Anyone can check each one by its transaction hash.',
          'It shows that the wallets act together: one wallet pays the fees before the drains, and collector wallets are emptied into pools within seconds of each other.',
          'It does not show who controls the wallets.',
          "It does not show how the reporting victim's wallet was accessed.",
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
