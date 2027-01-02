/**
 * The Raw data tab: the whole trace as one self-describing file, for an analyst at another
 * organization (Tether, FixedFloat, an exchange, an investigator) to read or load into their own
 * tools or AI model.
 *
 * `buildExport` makes one object. JSON is that object as it is. Markdown is the same content laid
 * out as headed tables, which reads better for a person and for a language model.
 *
 * The file is the same for the same data: it carries no "exported at" time, only the times the
 * data itself was read. It holds addresses and transaction hashes and nothing that names a person.
 */
import type { BridgeView, BridgeWalletView } from './bridge';
import { buildExplanation } from './explain';
import { explorerName, payoutAddressUrl, payoutTxUrl } from './explorers';
import type { Facts } from './facts';
import { outcomeText, type FixedFloatView } from './fixedfloat';
import { addressUrl, txUrl } from './format';
import { ROLE_MEANING, ROLE_TEXT, TAG_MEANING, TAG_TEXT, forOthers } from './labels';
import { FIXEDFLOAT_TAG, USDD_CONTRACT, USDD_PSM_CONTRACT } from './known';
import type { View, WalletView } from './model';
import type { BridgeMove, FixedFloatSearch, Payout, Trace, Transfer } from './types';

export interface ExportParty {
  /** Null for a row that sums up several wallets. The label then says which. */
  address: string | null;
  label: string;
}

export interface ExportTransfer {
  n: number;
  time: string;
  type: string;
  token: string;
  amount: string;
  from: string | null;
  fromLabel: string;
  to: string | null;
  toLabel: string;
  hash: string;
  reportingVictimFunds: boolean;
  note?: string;
}

export interface ExportSummedRow {
  id: string;
  time: string;
  type: string;
  token: string;
  amount: string;
  /** The amount or the time is rounded or inferred. */
  approximate: boolean;
  /** How many on-chain transfers the row adds up, where known. */
  transfersSummed: number | null;
  /** True when every transfer in the sum is also listed under `transfers`. Never add such a row to those. */
  alsoListedSingly: boolean;
  from: string | null;
  fromLabel: string;
  to: string | null;
  toLabel: string;
  reportingVictimFunds: boolean;
  note?: string;
}

export interface ExportWallet {
  address: string | null;
  label: string;
  role: string;
  /** On the path of the reporting victim's funds. */
  reportingVictimFunds: boolean;
  /** Read again by every live check. */
  watched: boolean;
  ownerUncertain: boolean;
  usdtHeld?: string;
  trxHeld?: string;
  /** Only when the figure is older than `times.balancesReadAt`. */
  balanceReadAt?: string;
  /** Addresses a summed-up entry stands for, where they are recorded. */
  members?: string[];
  note?: string;
}

export interface ExportHolder {
  address: string;
  label: string;
  usdt: string;
  trx: string;
  balanceReadAt: string;
  whyTiedToTheGroup: string;
}

/** A wallet whose USDT Tether has already frozen. */
export interface ExportFrozen {
  address: string;
  label: string;
  /** When the USDT contract put the address on its blacklist, where that was looked up. */
  frozenSince: string | null;
  freezeHash: string | null;
  /** What it held when the USDT contract was read and reported the address as blacklisted. */
  usdt: string;
  readAt: string;
  note: string;
}

/** Wallets whose keys were replaced by another address, and what was moved out of them after that. */
export interface ExportTakeovers {
  about: string;
  usdtMovedOutAfterwards: string;
  walletsEmptiedAfterwards: number;
  /** One row per wallet that was taken over, oldest first. */
  wallets: {
    n: number;
    keysReplaced: string;
    wallet: string;
    /** The wallet or the group of wallets it is listed under in `wallets`. */
    listedAs: string;
    keyHolder: string;
    keyChangeHash: string;
    /** The wallet that sent the TRX for the fee of the change, where the trace found it. */
    feeSentBy: string | null;
    feeTime: string | null;
    feeHash: string | null;
  }[];
  /** The addresses that hold the new keys. */
  keyHolders: { address: string; wallets: number }[];
  /** The wallets that sent the TRX for the fee, with the TRX each was sent by wallets tied to the group. */
  feeWallets: { address: string | null; label: string; takeoversPaidFor: number; trxFromGroupWallets: string; fundedBy: { address: string | null; label: string; trx: string; first: string; last: string }[]; note: string }[];
  /** USDT moved out of taken-over wallets after their keys were replaced. */
  movedOut: { time: string; usdt: string; from: string | null; fromLabel: string; walletsEmptied: number; to: string | null; toLabel: string; hash: string | null }[];
}

/** A wallet on another blockchain that holds bridged USDT. */
export interface ExportOtherHolder {
  blockchain: string;
  address: string;
  label: string;
  usdt: string;
  balanceReadAt: string;
  whyTiedToTheGroup: string;
}

/** A USDT transfer on another blockchain. */
export interface ExportOtherTransfer {
  time: string;
  blockchain: string;
  usdt: string;
  from: string;
  fromLabel: string;
  to: string;
  toLabel: string;
  hash: string;
  note?: string;
}

/** Funds that left TRON through a bridge, and where they are on the other blockchain. */
export interface ExportBridge {
  about: string;
  contractOnTron: string | null;
  contractLabel: string;
  /** Where to look up an address or a transaction on each blockchain named below. */
  explorers: { blockchain: string; name: string; addressPage: string; transactionPage: string }[];
  usdtSentByGroupWallets: string;
  usdtArrivedFromGroupWallets: string;
  /** What reached the same addresses through the bridge from wallets the trace does not tie to the group. */
  usdtArrivedFromOtherWallets: string;
  crossings: {
    n: number;
    sentTime: string | null;
    usdtSent: string | null;
    sentFrom: string | null;
    sentFromLabel: string;
    senderTiedToGroup: boolean;
    tronHash: string;
    blockchain: string;
    paidTo: string;
    usdtArrived: string;
    arrivedTime: string | null;
    hashThere: string | null;
  }[];
  heldNow: { totalUsdt: string; wallets: ExportOtherHolder[]; ownerUncertain: ExportOtherHolder[] };
  wallets: { blockchain: string; address: string; label: string; watched: boolean; ownerUncertain: boolean; usdtHeld?: string; balanceReadAt?: string; note?: string }[];
  transfers: ExportOtherTransfer[];
  notYetReviewed: ExportOtherTransfer[];
}

export interface TraceExport {
  file: { format: 'walletracking-trace-export'; version: 1; title: string; about: string; privacy: string };
  howToRead: string[];
  times: { balancesReadAt: string; tracedByHandTo: string; firstMovement: string; lastMovement: string };
  chain: { name: string; addressPage: string; transactionPage: string };
  tokens: { symbol: string; contract: string; decimals: number; note: string }[];
  summary: { inBrief: string[]; figures: Record<string, string | number> };
  identifiers: { item: string; value: string }[];
  heldNow: { totalUsdt: string; wallets: ExportHolder[]; ownerUncertain: ExportHolder[]; alreadyFrozenByTether: ExportFrozen[] };
  /** Only there when funds were bridged to another blockchain. */
  bridge?: ExportBridge;
  fixedFloat: {
    hotWallet: string | null;
    hotWalletTagOnTronscan: string;
    totalUsdt: string;
    orders: {
      n: number;
      time: string;
      usdt: string;
      depositAddress: string | null;
      sentFrom: string | null;
      sentFromLabel: string;
      hash: string;
      /** The transfer from the one-time address to the hot wallet. */
      forwardedHash: string | null;
      forwardedTime: string | null;
      reportingVictimFunds: boolean;
      /** "Not known", a count of unconfirmed candidates, or what FixedFloat reported. */
      afterFixedFloat: string;
    }[];
    /** What FixedFloat itself reported, one entry per order it has answered for. */
    reportedByFixedFloat: { order: number; status: string; orderId?: string; payout?: Payout; source: string; note?: string }[];
    /** Possible payouts that nobody has confirmed, each with the reason it is listed. */
    candidatePayouts: { orders: number[]; payout: Payout; basis: string }[];
    /** Where payouts were looked for on the public record, and where they were not. */
    payoutSearches: FixedFloatSearch[];
    observations: string[];
  };
  reportingVictimPath: { step: number; time: string; what: string; hash: string | null }[];
  pattern: {
    feeWallet: string | null;
    drains: {
      n: number;
      drainedWallet: string | null;
      reportingVictim: boolean;
      topUpTime: string | null;
      topUpHash: string | null;
      drainTime: string;
      secondsAfterTopUp: number | null;
      /** The keys of the drained wallet had been replaced by another address before the drain. See `takeovers`. */
      keysReplacedFirst: boolean;
      usdt: string;
      collector: string | null;
      drainHash: string | null;
    }[];
    collectorsEmptiedAfterTopUp: { n: number; collector: string | null; topUpTime: string; topUpHash: string | null; sweepTime: string; secondsAfterTopUp: number; usdt: string; pool: string | null; poolLabel: string; sweepHash: string | null }[];
  };
  /** Only there when the trace lists wallets whose keys were replaced. */
  takeovers?: ExportTakeovers;
  pools: { label: string; address: string | null; firstFilled: string; usdtSweptIn: string; usdtHeldNow: string | null; note: string }[];
  usdd: {
    tokenContract: string;
    swapContract: string;
    totalUsdtSwapped: string;
    swaps: { time: string; wallet: string | null; walletLabel: string; usdt: string; hash: string | null }[];
    movements: { time: string; usdd: string; from: string | null; fromLabel: string; to: string | null; toLabel: string; hash: string | null; approximate: boolean }[];
  };
  wallets: ExportWallet[];
  transfers: ExportTransfer[];
  summedRows: ExportSummedRow[];
  notYetReviewed: Omit<ExportTransfer, 'n'>[];
  limits: string[];
  glossary: { roles: Record<string, string>; movementTypes: Record<string, string> };
}

const READ_COMMON = [
  'All times are UTC, in ISO 8601 form.',
  'Amounts are whole tokens written as decimal strings, never rounded. USDT has 6 decimal places.',
  'Addresses are TRON mainnet addresses in base58 form and start with T. Transaction hashes are 64 hex characters.',
  'To check anything, take the address page or the transaction page given in this file and put the address or hash in place of the part in braces.',
  '"Reporting victim" is the person who made this file. Other drained wallets and senders probably belong to other victims.',
  'Labels and roles were given by the person who made the trace. They describe how a wallet behaves. They are not confirmed identities unless a note says a block explorer tags the address.',
];
const READ_JSON = [
  '"transfers" lists single on-chain transfers, each with its hash. "summedRows" lists rows that add up several transfers and have no hash of their own.',
  'Do not add "summedRows" to "transfers" without looking at "alsoListedSingly": a row marked true repeats transfers that are already listed one by one.',
  'A wallet with no "usdtHeld" was not read by the latest check. That does not mean it is empty.',
];
const READ_MARKDOWN = [
  'The section "All single transfers" lists single on-chain transfers, each with its hash. The section "Summed rows" lists rows that add up several transfers and have no hash of their own.',
  'Do not add the summed rows to the single transfers without looking at the column "Also listed singly": a row marked yes repeats transfers that are already listed one by one.',
  'A wallet with nothing under "USDT held" was not read by the latest check. That does not mean it is empty.',
  'An empty cell means the value is not recorded.',
];

const READ_BRIDGE_JSON = 'The part "bridge" is the exception to the rule on addresses: its addresses and hashes are on another blockchain. Each row names the blockchain, and "explorers" gives the pages to look them up on.';
const READ_BRIDGE_MARKDOWN = 'The section "Funds bridged to another blockchain" is the exception to the rule on addresses: its addresses and hashes are on the blockchain named in each row.';

function exportBridge(bridge: BridgeView, facts: Facts): ExportBridge {
  const holder = (wallet: BridgeWalletView): ExportOtherHolder => ({
    blockchain: wallet.network,
    address: wallet.address,
    label: forOthers(wallet.label),
    usdt: wallet.balance!.usdt,
    balanceReadAt: wallet.balance!.asOf ?? facts.checkedAt,
    whyTiedToTheGroup: forOthers(wallet.note ?? ''),
  });
  const move = (item: BridgeMove): ExportOtherTransfer => ({
    time: item.time,
    blockchain: item.network,
    usdt: item.amount,
    from: item.from,
    fromLabel: bridge.nameOf(item.network, item.from) ?? '',
    to: item.to,
    toLabel: bridge.nameOf(item.network, item.to) ?? '',
    hash: item.hash,
    ...(item.note ? { note: forOthers(item.note) } : {}),
  });
  // The page addresses are built with a stand-in, then given the same braces as the TRON ones.
  const page = (url: string | undefined, part: string) => (url ?? '').replace('STANDIN', part);
  return {
    about:
      'A bridge takes USDT in on TRON and pays USDT out on another blockchain. Both sides are public, so each payment into the bridge is listed here with what arrived, where, and where it went after that. Tether issues USDT on these blockchains as well and can freeze it there.',
    contractOnTron: bridge.contract?.address ?? null,
    contractLabel: forOthers(bridge.contract?.label ?? ''),
    explorers: bridge.networks.map((network) => ({
      blockchain: network,
      name: explorerName(network) ?? '',
      addressPage: page(payoutAddressUrl(network, 'STANDIN'), '{address}'),
      transactionPage: page(payoutTxUrl(network, 'STANDIN'), '{hash}'),
    })),
    usdtSentByGroupWallets: bridge.sentByGroup,
    usdtArrivedFromGroupWallets: bridge.arrivedFromGroup,
    usdtArrivedFromOtherWallets: bridge.arrivedFromOthers,
    crossings: bridge.crossings.map((item) => ({
      n: item.n,
      sentTime: item.deposit?.time ?? null,
      usdtSent: item.deposit?.amount ?? null,
      sentFrom: item.sender?.address ?? null,
      sentFromLabel: forOthers(item.sender?.label ?? ''),
      senderTiedToGroup: item.fromGroup,
      tronHash: item.crossing.deposit,
      blockchain: item.crossing.network,
      paidTo: item.crossing.to,
      usdtArrived: item.crossing.amount,
      arrivedTime: item.crossing.time ?? null,
      hashThere: item.crossing.hash ?? null,
    })),
    heldNow: { totalUsdt: bridge.heldTotal, wallets: bridge.holders.map(holder), ownerUncertain: bridge.uncertain.map(holder) },
    wallets: bridge.wallets.map((wallet) => ({
      blockchain: wallet.network,
      address: wallet.address,
      label: forOthers(wallet.label),
      watched: Boolean(wallet.watch),
      ownerUncertain: Boolean(wallet.uncertain),
      ...(wallet.balance ? { usdtHeld: wallet.balance.usdt, ...(wallet.balance.asOf ? { balanceReadAt: wallet.balance.asOf } : {}) } : {}),
      ...(wallet.note ? { note: forOthers(wallet.note) } : {}),
    })),
    transfers: bridge.moves.map(move),
    notYetReviewed: bridge.discovered.map(move),
  };
}

function exportTakeovers(facts: Facts, party: (id: string) => ExportParty): ExportTakeovers {
  const taken = facts.takeovers;
  const listedAs = new Map(taken.wallets.flatMap((item) => item.takeovers.map((takeover) => [takeover.wallet, forOthers(item.wallet.label)] as const)));
  return {
    about:
      'The keys of a TRON wallet can be replaced by a transaction signed with the key that controls it. After that only the holder of the new key can move what the wallet holds. Each row is one wallet on this trace that this was done to, with the address that holds its key now and the transaction that made the change.',
    usdtMovedOutAfterwards: taken.drainedTotal,
    walletsEmptiedAfterwards: taken.drainedWallets,
    wallets: taken.list.map((takeover, index) => ({
      n: index + 1,
      keysReplaced: takeover.time,
      wallet: takeover.wallet,
      listedAs: listedAs.get(takeover.wallet) ?? '',
      keyHolder: takeover.keyHolder,
      keyChangeHash: takeover.hash,
      feeSentBy: takeover.fee ? party(takeover.fee.from).address : null,
      feeTime: takeover.fee?.time ?? null,
      feeHash: takeover.fee?.hash ?? null,
    })),
    keyHolders: taken.keyHolders,
    feeWallets: taken.feePayers.map((payer) => ({
      address: payer.wallet.address ?? null,
      label: forOthers(payer.wallet.label),
      takeoversPaidFor: payer.paid,
      trxFromGroupWallets: payer.fundedTotal,
      fundedBy: payer.fundedBy.map((item) => ({ address: item.wallet.address ?? null, label: forOthers(item.wallet.label), trx: item.trx, first: item.first, last: item.last })),
      note: forOthers(payer.wallet.note ?? ''),
    })),
    movedOut: taken.drains.map((drain) => {
      const from = party(drain.from);
      const to = party(drain.to);
      return { time: drain.time, usdt: drain.amount, from: from.address, fromLabel: from.label, walletsEmptied: drain.count ?? 1, to: to.address, toLabel: to.label, hash: drain.hash ?? null };
    }),
  };
}

export function buildExport(trace: Trace, view: View, facts: Facts, fixedFloat?: FixedFloatView, bridgeView?: BridgeView): TraceExport {
  const bridge = bridgeView && bridgeView.crossings.length > 0 ? bridgeView : undefined;
  const party = (id: string): ExportParty => {
    const wallet = view.wallets.get(id);
    return { address: wallet?.address ?? null, label: forOthers(wallet?.label ?? id) };
  };
  const note = (text?: string) => (text ? { note: forOthers(text) } : {});
  const byTime = (a: Transfer, b: Transfer) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id);
  const sections = buildExplanation(facts, view.wallets, { fullAddresses: true, fixedFloat, bridge });
  const orderAt = (index: number) => fixedFloat?.orders[index];
  const text = (id: string) =>
    sections
      .filter((section) => section.id === id)
      .flatMap((section) => section.blocks)
      .flatMap((block) => (block.kind === 'para' ? [block.text] : block.kind === 'list' ? block.items : []));
  const identifiers = sections
    .filter((section) => section.id === 'identifiers')
    .flatMap((section) => section.blocks)
    .flatMap((block) => (block.kind === 'table' ? block.rows : []))
    .map(([item, value]) => ({ item: typeof item === 'string' ? item : item.text, value: typeof value === 'string' ? value : value.text }));

  const single = (transfer: Transfer) => {
    const from = party(transfer.from);
    const to = party(transfer.to);
    return {
      time: transfer.time,
      type: TAG_TEXT[transfer.tag],
      token: transfer.token,
      amount: transfer.amount,
      from: from.address,
      fromLabel: from.label,
      to: to.address,
      toLabel: to.label,
      hash: transfer.hash ?? '',
      reportingVictimFunds: transfer.path === 'mine',
      ...note(transfer.note),
    };
  };

  const saved = [...trace.transfers].sort(byTime);
  const holder = (wallet: WalletView): ExportHolder => ({
    address: wallet.address!,
    label: forOthers(wallet.label),
    usdt: wallet.balance!.usdt,
    trx: wallet.balance!.trx,
    balanceReadAt: wallet.balance!.asOf ?? facts.checkedAt,
    whyTiedToTheGroup: forOthers(wallet.note ?? ''),
  });

  const wallets: ExportWallet[] = trace.wallets.map((wallet) => {
    const balance = wallet.address ? view.wallets.get(wallet.id)?.balance : undefined;
    return {
      address: wallet.address ?? null,
      label: forOthers(wallet.label),
      role: ROLE_TEXT[wallet.role],
      reportingVictimFunds: Boolean(wallet.mine),
      watched: Boolean(wallet.watch),
      ownerUncertain: Boolean(wallet.uncertain),
      ...(balance ? { usdtHeld: balance.usdt, trxHeld: balance.trx, ...(balance.asOf ? { balanceReadAt: balance.asOf } : {}) } : {}),
      ...(wallet.members?.length ? { members: wallet.members } : {}),
      ...note(wallet.note),
    };
  });

  return {
    file: {
      format: 'walletracking-trace-export',
      version: 1,
      title: 'USDT theft on TRON: trace data',
      about:
        'Data from the public TRON blockchain about a theft of USDT and the wallets the funds moved through. Prepared by the victim for analysts at Tether, FixedFloat, exchanges and law enforcement, to read or to load into their own tools or AI model.',
      privacy: 'Holds wallet addresses and transaction hashes. Holds no names, contact details or case numbers.',
    },
    howToRead: [...READ_COMMON, ...READ_JSON, ...(bridge ? [READ_BRIDGE_JSON] : [])],
    times: { balancesReadAt: facts.checkedAt, tracedByHandTo: facts.tracedTo, firstMovement: facts.firstMovement, lastMovement: facts.lastMovement },
    chain: { name: 'TRON mainnet', addressPage: addressUrl('{address}'), transactionPage: txUrl('{hash}') },
    tokens: [
      { symbol: trace.meta.token.symbol, contract: trace.meta.token.contract, decimals: trace.meta.token.decimals, note: 'Tether USD, TRC-20. The issuer, Tether, can freeze it at an address.' },
      { symbol: 'USDD', contract: USDD_CONTRACT, decimals: 18, note: `Decentralized USD, TRC-20. Swapped for USDT one to one through the USDD PSM contract ${USDD_PSM_CONTRACT}.` },
      { symbol: 'TRX', contract: '', decimals: 6, note: 'The native coin of TRON. It pays network fees.' },
    ],
    summary: {
      inBrief: text('brief'),
      figures: {
        usdtTakenFromReportingVictim: facts.stolen,
        theftTime: facts.theft?.time ?? '',
        theftTransaction: facts.theft?.hash ?? '',
        usdtHeldNowByGroup: facts.holdersTotal,
        groupWalletsHoldingUsdt: facts.holders.length,
        fixedFloatOrders: facts.fixedFloat.orders.length,
        usdtSentToFixedFloat: facts.fixedFloat.total,
        fixedFloatOrdersWithReportingVictimFunds: facts.pathOrders.length,
        usdtSwappedForUsdd: facts.usdd.total,
        drains: facts.drains.length,
        usdtDrained: facts.drainedTotal,
        feeWalletTopUps: facts.topUps.length,
        pools: facts.pools.length,
        usdtSweptIntoPools: facts.sweptTotal,
        walletsListed: wallets.length,
        singleTransfersListed: saved.filter((transfer) => transfer.hash).length,
        summedRowsListed: saved.filter((transfer) => !transfer.hash).length,
        movementsNotYetReviewed: facts.discovered.length,
        ...(facts.takeovers.list.length > 0
          ? {
              walletsTakenOver: facts.takeovers.list.length,
              usdtMovedOutOfTakenOverWallets: facts.takeovers.drainedTotal,
            }
          : {}),
        ...(bridge
          ? {
              usdtBridgedByGroupWallets: bridge.sentByGroup,
              usdtHeldNowOnOtherBlockchains: bridge.heldTotal,
              walletsHoldingUsdtOnOtherBlockchains: bridge.holders.length,
            }
          : {}),
      },
    },
    identifiers,
    heldNow: {
      totalUsdt: facts.holdersTotal,
      wallets: facts.holders.map(holder),
      ownerUncertain: facts.uncertain.map(holder),
      alreadyFrozenByTether: facts.frozen.map((wallet) => ({
        address: wallet.address!,
        label: forOthers(wallet.label),
        frozenSince: wallet.frozen!.since ?? null,
        freezeHash: wallet.frozen!.hash ?? null,
        usdt: wallet.frozen!.usdt,
        readAt: wallet.frozen!.readAt,
        note: forOthers(wallet.note ?? ''),
      })),
    },
    ...(bridge ? { bridge: exportBridge(bridge, facts) } : {}),
    fixedFloat: {
      hotWallet: facts.fixedFloat.wallet?.address ?? null,
      hotWalletTagOnTronscan: FIXEDFLOAT_TAG,
      totalUsdt: facts.fixedFloat.total,
      orders: facts.fixedFloat.orders.map((order, index) => {
        const from = party(order.from);
        return {
          n: index + 1,
          time: order.time,
          usdt: order.amount,
          depositAddress: party(order.to).address,
          sentFrom: from.address,
          sentFromLabel: from.label,
          hash: order.hash ?? '',
          forwardedHash: orderAt(index)?.forward?.hash ?? null,
          forwardedTime: orderAt(index)?.forward?.time ?? null,
          reportingVictimFunds: order.path === 'mine',
          afterFixedFloat: orderAt(index) ? outcomeText(orderAt(index)!) : 'Not known',
        };
      }),
      reportedByFixedFloat: (fixedFloat?.orders ?? []).flatMap((order) => {
        if (order.outcome.kind !== 'record') return [];
        const { record } = order.outcome;
        return [{ order: order.n, status: record.status, ...(record.orderId ? { orderId: record.orderId } : {}), ...(record.payout ? { payout: record.payout } : {}), source: record.source, ...(record.note ? { note: record.note } : {}) }];
      }),
      candidatePayouts: (fixedFloat?.targets ?? []).flatMap((target) =>
        target.kind === 'candidate' && target.payout
          ? [
              {
                orders: target.orders.map((order) => order.n),
                payout: target.payout,
                basis: [...new Set(target.orders.flatMap((order) => (order.outcome.kind === 'candidate' ? order.outcome.candidates.filter((candidate) => candidate.payout === target.payout).map((candidate) => candidate.basis) : [])))].join(' '),
              },
            ]
          : [],
      ),
      payoutSearches: fixedFloat?.searches ?? [],
      observations: fixedFloat?.observations ?? [],
    },
    reportingVictimPath: sections
      .filter((section) => section.id === 'path')
      .flatMap((section) => section.blocks)
      .flatMap((block) => (block.kind === 'table' ? block.rows : []))
      .map((row, index) => ({ step: index + 1, time: facts.path[index].time, what: typeof row[2] === 'string' ? row[2] : row[2].text, hash: facts.path[index].hash ?? null })),
    pattern: {
      feeWallet: facts.feeWallet?.address ?? null,
      drains: facts.drains.map((fact, index) => ({
        n: index + 1,
        drainedWallet: party(fact.drain.from).address,
        reportingVictim: fact.mine,
        topUpTime: fact.topUp?.time ?? null,
        topUpHash: fact.topUp?.hash ?? null,
        drainTime: fact.drain.time,
        secondsAfterTopUp: fact.seconds ?? null,
        keysReplacedFirst: fact.takenOver,
        usdt: fact.drain.amount,
        collector: party(fact.drain.to).address,
        drainHash: fact.drain.hash ?? null,
      })),
      collectorsEmptiedAfterTopUp: facts.sweepsAfterTopUp.map((fact, index) => {
        const pool = party(fact.sweep.to);
        return {
          n: index + 1,
          collector: party(fact.sweep.from).address,
          topUpTime: fact.topUp.time,
          topUpHash: fact.topUp.hash ?? null,
          sweepTime: fact.sweep.time,
          secondsAfterTopUp: fact.seconds,
          usdt: fact.sweep.amount,
          pool: pool.address,
          poolLabel: pool.label,
          sweepHash: fact.sweep.hash ?? null,
        };
      }),
    },
    ...(facts.takeovers.list.length > 0 ? { takeovers: exportTakeovers(facts, party) } : {}),
    pools: facts.pools.map((pool) => ({
      label: pool.wallet.label,
      address: pool.wallet.address ?? null,
      firstFilled: pool.firstSweep,
      usdtSweptIn: pool.sweptIn,
      usdtHeldNow: pool.wallet.balance?.usdt ?? null,
      note: forOthers(pool.wallet.note ?? ''),
    })),
    usdd: {
      tokenContract: USDD_CONTRACT,
      swapContract: USDD_PSM_CONTRACT,
      totalUsdtSwapped: facts.usdd.total,
      swaps: facts.usdd.conversions.map((swap) => ({ time: swap.time, wallet: party(swap.from).address, walletLabel: party(swap.from).label, usdt: swap.amount, hash: swap.hash ?? null })),
      movements: facts.usdd.moves.map((move) => {
        const from = party(move.from);
        const to = party(move.to);
        return { time: move.time, usdd: move.amount, from: from.address, fromLabel: from.label, to: to.address, toLabel: to.label, hash: move.hash ?? null, approximate: Boolean(move.approx) };
      }),
    },
    wallets,
    transfers: saved.filter((transfer) => transfer.hash).map((transfer, index) => ({ n: index + 1, ...single(transfer) })),
    summedRows: saved
      .filter((transfer) => !transfer.hash)
      .map((transfer) => {
        const from = party(transfer.from);
        const to = party(transfer.to);
        return {
          id: transfer.id,
          time: transfer.time,
          type: TAG_TEXT[transfer.tag],
          token: transfer.token,
          amount: transfer.amount,
          approximate: Boolean(transfer.approx),
          transfersSummed: transfer.count ?? null,
          alsoListedSingly: transfer.show === 'graph',
          from: from.address,
          fromLabel: from.label,
          to: to.address,
          toLabel: to.label,
          reportingVictimFunds: transfer.path === 'mine',
          ...note(transfer.note),
        };
      }),
    notYetReviewed: [...facts.discovered].sort(byTime).map(single),
    limits: text('limits'),
    glossary: {
      roles: Object.fromEntries(Object.entries(ROLE_TEXT).map(([role, name]) => [name, ROLE_MEANING[role as keyof typeof ROLE_MEANING]])),
      movementTypes: Object.fromEntries(Object.entries(TAG_TEXT).map(([tag, name]) => [name, TAG_MEANING[tag as keyof typeof TAG_MEANING]])),
    },
  };
}

export function exportJson(data: TraceExport): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

type Value = string | number | boolean | null | undefined;

/** A cell must stay on one line and must not end the column early. */
function cell(value: Value): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

function table(head: string[], rows: Value[][]): string {
  if (rows.length === 0) return 'None.';
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');
}

/** Turns a JSON key such as `usdtHeldNowByGroup` into "USDT held now by group". */
function words(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return (spaced.charAt(0).toUpperCase() + spaced.slice(1)).replace(/\busdt\b/gi, 'USDT').replace(/\busdd\b/gi, 'USDD').replace(/\bfixed float\b/gi, 'FixedFloat').replace(/\btrx\b/gi, 'TRX').replace(/\btop ups\b/g, 'top-ups');
}

const walletCount = (n: number) => `${n} ${n === 1 ? 'wallet' : 'wallets'}`;

export function exportMarkdown(data: TraceExport): string {
  const out: string[] = [];
  const section = (title: string, ...body: string[]) => out.push(`## ${title}`, '', ...body.flatMap((part) => [part, '']));
  const bullets = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
  const who = (address: string | null, label: string) => (address ? `${address} (${label})` : label);

  out.push(`# ${data.file.title}`, '', data.file.about, '', data.file.privacy, '');
  out.push(
    bullets([
      `Balances read: ${data.times.balancesReadAt}`,
      `Trace followed by hand up to: ${data.times.tracedByHandTo}`,
      `Movements covered: ${data.times.firstMovement} to ${data.times.lastMovement}`,
      `Chain: ${data.chain.name}`,
      `Address page: ${data.chain.addressPage}`,
      `Transaction page: ${data.chain.transactionPage}`,
    ]),
    '',
  );

  section('How to read this file', bullets([...READ_COMMON, ...READ_MARKDOWN, ...(data.bridge ? [READ_BRIDGE_MARKDOWN] : [])]));

  section('Summary', data.summary.inBrief.join('\n\n'), table(['Figure', 'Value'], Object.entries(data.summary.figures).map(([key, value]) => [words(key), value])));
  section('Key identifiers', table(['Item', 'Value'], data.identifiers.map((row) => [row.item, row.value])));
  section('Tokens', table(['Symbol', 'Contract', 'Decimals', 'Note'], data.tokens.map((token) => [token.symbol, token.contract, token.decimals, token.note])));

  const holders = (rows: ExportHolder[]) => table(['#', 'Address', 'USDT', 'TRX', 'Label', 'Balance read', 'Why it is tied to the group'], rows.map((row, index) => [index + 1, row.address, row.usdt, row.trx, row.label, row.balanceReadAt, row.whyTiedToTheGroup]));
  section(
    'USDT held now by wallets tied to the group',
    `For a freeze request to Tether. Total: ${data.heldNow.totalUsdt} USDT in ${walletCount(data.heldNow.wallets.length)}. Balances change, so read them again before acting.`,
    holders(data.heldNow.wallets),
    ...(data.heldNow.ownerUncertain.length ? ['Holding traced funds, but the owner is uncertain. Not in the total:', holders(data.heldNow.ownerUncertain)] : []),
    ...(data.heldNow.alreadyFrozenByTether.length
      ? [
          'Already frozen: the USDT contract reports these addresses as blacklisted, which is how Tether freezes USDT. Not in the total:',
          table(
            ['#', 'Address', 'Frozen since', 'Freeze transaction hash', 'USDT when read', 'Read', 'Label', 'Note'],
            data.heldNow.alreadyFrozenByTether.map((row, index) => [index + 1, row.address, row.frozenSince, row.freezeHash, row.usdt, row.readAt, row.label, row.note]),
          ),
        ]
      : []),
  );

  if (data.bridge) {
    const { bridge } = data;
    const named = (address: string, label: string) => (label ? `${address} (${label})` : address);
    const otherHolders = (rows: ExportOtherHolder[]) =>
      table(['#', 'Blockchain', 'Address', 'USDT', 'Label', 'Balance read', 'Why it is tied to the group'], rows.map((row, index) => [index + 1, row.blockchain, row.address, row.usdt, row.label, row.balanceReadAt, row.whyTiedToTheGroup]));
    const otherTransfers = (rows: ExportOtherTransfer[]) =>
      table(['#', 'Time (UTC)', 'Blockchain', 'USDT', 'From', 'To', 'Transaction hash', 'Note'], rows.map((row, index) => [index + 1, row.time, row.blockchain, row.usdt, named(row.from, row.fromLabel), named(row.to, row.toLabel), row.hash, row.note]));
    section(
      'Funds bridged to another blockchain',
      bridge.about,
      `Bridge contract on TRON: ${bridge.contractOnTron ?? 'not recorded'}${bridge.contractLabel ? ` (${bridge.contractLabel})` : ''}. Wallets tied to the group paid ${bridge.usdtSentByGroupWallets} USDT into it, and ${bridge.usdtArrivedFromGroupWallets} USDT arrived on the other side after the bridge's fee.`,
      table(['Blockchain', 'Explorer', 'Address page', 'Transaction page'], bridge.explorers.map((row) => [row.blockchain, row.name, row.addressPage, row.transactionPage])),
      `USDT held now on other blockchains, for a freeze request to Tether. Total: ${bridge.heldNow.totalUsdt} USDT in ${walletCount(bridge.heldNow.wallets.length)}. Balances change, so read them again before acting.`,
      otherHolders(bridge.heldNow.wallets),
      ...(bridge.heldNow.ownerUncertain.length ? ['Holding bridged funds, but the owner is uncertain. Not in the total:', otherHolders(bridge.heldNow.ownerUncertain)] : []),
      'Crossings, one row per payment into the bridge on TRON:',
      table(
        ['#', 'Sent on TRON (UTC)', 'USDT sent', 'Sent from', 'Sender tied to the group', 'TRON transaction hash', 'Blockchain', 'Paid to', 'USDT arrived', 'Arrived (UTC)', 'Transaction hash there'],
        bridge.crossings.map((row) => [row.n, row.sentTime, row.usdtSent, who(row.sentFrom, row.sentFromLabel), row.senderTiedToGroup, row.tronHash, row.blockchain, row.paidTo, row.usdtArrived, row.arrivedTime, row.hashThere]),
      ),
      'Wallets on other blockchains:',
      table(
        ['#', 'Blockchain', 'Address', 'Label', 'Watched', 'Owner uncertain', 'USDT held', 'Note'],
        bridge.wallets.map((row, index) => [index + 1, row.blockchain, row.address, row.label, row.watched, row.ownerUncertain, row.usdtHeld === undefined ? '' : `${row.usdtHeld}${row.balanceReadAt ? ` (read ${row.balanceReadAt})` : ''}`, row.note]),
      ),
      'USDT transfers out of those wallets:',
      otherTransfers(bridge.transfers),
      ...(bridge.notYetReviewed.length ? ['Found by the latest check and not yet reviewed:', otherTransfers(bridge.notYetReviewed)] : []),
    );
  }

  section(
    'FixedFloat orders',
    `For FixedFloat. ${data.fixedFloat.orders.length} orders, ${data.fixedFloat.totalUsdt} USDT in total. Each row is one USDT transfer to a one-time deposit address that forwarded to ${data.fixedFloat.hotWallet ?? 'the FixedFloat hot wallet'}, which Tronscan tags "${data.fixedFloat.hotWalletTagOnTronscan}". The payout coin and payout address of each order are known only to FixedFloat.`,
    table(
      ['#', 'Time (UTC)', 'USDT', 'Deposit address', 'Sent from', 'Deposit transaction hash', 'Forwarded to the hot wallet (UTC)', 'Forwarding transaction hash', "Reporting victim's funds", 'After FixedFloat'],
      data.fixedFloat.orders.map((order) => [
        order.n,
        order.time,
        order.usdt,
        order.depositAddress,
        who(order.sentFrom, order.sentFromLabel),
        order.hash,
        order.forwardedTime,
        order.forwardedHash,
        order.reportingVictimFunds,
        order.afterFixedFloat,
      ]),
    ),
    ...(data.fixedFloat.reportedByFixedFloat.length
      ? [
          'Reported by FixedFloat, by order number:',
          table(
            ['Order', 'Status', 'Coin', 'Network', 'Amount', 'Paid to', 'Payout transaction', 'Payout time (UTC)', 'FixedFloat order id', 'Source', 'Note'],
            data.fixedFloat.reportedByFixedFloat.map((row) => [row.order, row.status, row.payout?.coin, row.payout?.network, row.payout?.amount, row.payout?.address, row.payout?.hash, row.payout?.time, row.orderId, row.source, row.note]),
          ),
        ]
      : []),
    ...(data.fixedFloat.candidatePayouts.length
      ? [
          'Candidate payouts. These are leads to check. Nobody has confirmed them:',
          table(
            ['Orders', 'Coin', 'Network', 'Amount', 'Paid to', 'Transaction', 'Time (UTC)', 'Why it is listed'],
            data.fixedFloat.candidatePayouts.map((row) => [row.orders.join(', '), row.payout.coin, row.payout.network, row.payout.amount, row.payout.address, row.payout.hash, row.payout.time, row.basis]),
          ),
        ]
      : []),
    ...(data.fixedFloat.payoutSearches.length
      ? [
          'Where payouts were looked for on the public record:',
          table(
            ['Network', 'Looked for', 'Result', 'Checked', 'Detail'],
            data.fixedFloat.payoutSearches.map((row) => [row.network, row.what, row.result.replace(/-/g, ' '), row.checked, row.detail]),
          ),
        ]
      : []),
    ...(data.fixedFloat.observations.length ? [bullets(data.fixedFloat.observations)] : []),
  );

  section("Path of the reporting victim's funds", table(['Step', 'Time (UTC)', 'What happened', 'Transaction hash'], data.reportingVictimPath.map((row) => [row.step, row.time, row.what, row.hash ?? 'several, see FixedFloat orders'])));

  section(
    'What ties the wallets together',
    `The fee wallet is ${data.pattern.feeWallet ?? 'not recorded'}. It sends about 0.6 TRX to a wallet seconds before that wallet's USDT is moved.`,
    'Drains, each with the top-up that came before it:',
    table(
      ['#', 'Drained wallet', 'Reporting victim', 'Top-up time', 'Drain time', 'Seconds between', 'Keys replaced first', 'USDT', 'Collector', 'Top-up hash', 'Drain hash'],
      data.pattern.drains.map((row) => [row.n, row.drainedWallet, row.reportingVictim, row.topUpTime ?? 'no top-up on the trace', row.drainTime, row.secondsAfterTopUp, row.keysReplacedFirst, row.usdt, row.collector, row.topUpHash, row.drainHash]),
    ),
    'Collector wallets emptied into a pool after a top-up:',
    table(
      ['#', 'Collector', 'Top-up time', 'Sweep time', 'Seconds between', 'USDT', 'Pool', 'Top-up hash', 'Sweep hash'],
      data.pattern.collectorsEmptiedAfterTopUp.map((row) => [row.n, row.collector, row.topUpTime, row.sweepTime, row.secondsAfterTopUp, row.usdt, who(row.pool, row.poolLabel), row.topUpHash, row.sweepHash]),
    ),
  );

  if (data.takeovers) {
    const taken = data.takeovers;
    section(
      'Wallets that were taken over',
      taken.about,
      `${taken.wallets.length} ${taken.wallets.length === 1 ? 'wallet' : 'wallets'}. ${taken.usdtMovedOutAfterwards} USDT was moved out of ${taken.walletsEmptiedAfterwards} of them after the change.`,
      table(
        ['#', 'Keys replaced (UTC)', 'Wallet taken over', 'Listed as', 'Key now held by', 'Key-change transaction hash', 'Fee sent by', 'Fee sent (UTC)', 'Fee transaction hash'],
        taken.wallets.map((row) => [row.n, row.keysReplaced, row.wallet, row.listedAs, row.keyHolder, row.keyChangeHash, row.feeSentBy, row.feeTime, row.feeHash]),
      ),
      'The addresses that hold the new keys:',
      table(['Key holder', 'Wallets whose key it holds'], taken.keyHolders.map((row) => [row.address, row.wallets])),
      'The wallets that sent the TRX for the fee of the change, which is 100 TRX on TRON:',
      table(
        ['Address', 'Label', 'Takeovers paid for', 'TRX from wallets tied to the group', 'Sent by', 'Note'],
        taken.feeWallets.map((row) => [row.address, row.label, row.takeoversPaidFor, row.trxFromGroupWallets, row.fundedBy.map((item) => `${who(item.address, item.label)}: ${item.trx} TRX, ${item.first === item.last ? item.first : `${item.first} to ${item.last}`}`).join('; '), row.note]),
      ),
      'USDT moved out of taken-over wallets after their keys were replaced:',
      table(
        ['Time (UTC)', 'USDT', 'Out of', 'Wallets emptied', 'To', 'Transaction hash'],
        taken.movedOut.map((row) => [row.time, row.usdt, who(row.from, row.fromLabel), row.walletsEmptied, who(row.to, row.toLabel), row.hash ?? 'several, summed']),
      ),
    );
  }

  section(
    'Pools',
    table(['Pool', 'Address', 'First filled (UTC)', 'USDT swept in', 'USDT held now', 'Note'], data.pools.map((pool) => [pool.label, pool.address, pool.firstFilled, pool.usdtSweptIn, pool.usdtHeldNow ?? 'not read by the latest check', pool.note])),
  );

  section(
    'USDD',
    `USDT swapped for USDD: ${data.usdd.totalUsdtSwapped}. USDD token contract: ${data.usdd.tokenContract}. Swap contract (PSM): ${data.usdd.swapContract}. The total includes USDT that reached the converting wallets from other busy wallets, which the trace does not tie to the drains.`,
    'Swaps:',
    table(['Time (UTC)', 'Wallet', 'USDT swapped', 'Transaction hash'], data.usdd.swaps.map((row) => [row.time, who(row.wallet, row.walletLabel), row.usdt, row.hash])),
    'USDD movements after the swaps:',
    table(['Time (UTC)', 'USDD', 'From', 'To', 'Transaction hash', 'Approximate'], data.usdd.movements.map((row) => [row.time, row.usdd, who(row.from, row.fromLabel), who(row.to, row.toLabel), row.hash ?? 'not recorded', row.approximate])),
  );

  section(
    'All wallets',
    table(
      ['#', 'Address', 'Label', 'Role', "Reporting victim's funds", 'Watched', 'Owner uncertain', 'USDT held', 'TRX held', 'Note'],
      data.wallets.map((wallet, index) => [
        index + 1,
        wallet.address ?? (wallet.members ? `several: ${wallet.members.join(', ')}` : 'several wallets, summed'),
        wallet.label,
        wallet.role,
        wallet.reportingVictimFunds,
        wallet.watched,
        wallet.ownerUncertain,
        wallet.usdtHeld === undefined ? '' : `${wallet.usdtHeld}${wallet.balanceReadAt ? ` (read ${wallet.balanceReadAt})` : ''}`,
        wallet.trxHeld,
        wallet.note,
      ]),
    ),
  );

  const transfers = (rows: Omit<ExportTransfer, 'n'>[]) =>
    table(
      ['#', 'Time (UTC)', 'Type', 'Amount', 'Token', 'From', 'To', 'Transaction hash', "Reporting victim's funds", 'Note'],
      rows.map((row, index) => [index + 1, row.time, row.type, row.amount, row.token, who(row.from, row.fromLabel), who(row.to, row.toLabel), row.hash, row.reportingVictimFunds, row.note]),
    );
  section('All single transfers', 'One row per on-chain transfer, oldest first.', transfers(data.transfers));

  section(
    'Summed rows',
    'Rows that add up several transfers and have no hash of their own. Where "also listed singly" is yes, the transfers are already in the section above.',
    table(
      ['Time (UTC)', 'Type', 'Amount', 'Token', 'Approximate', 'Transfers summed', 'Also listed singly', 'From', 'To', "Reporting victim's funds", 'Note'],
      data.summedRows.map((row) => [row.time, row.type, row.amount, row.token, row.approximate, row.transfersSummed, row.alsoListedSingly, who(row.from, row.fromLabel), who(row.to, row.toLabel), row.reportingVictimFunds, row.note]),
    ),
  );

  if (data.notYetReviewed.length > 0) {
    section('Movements found by the latest check and not yet reviewed', 'A live check found these after the trace was last followed by hand. Nobody has reviewed them, and they are not counted in the figures above.', transfers(data.notYetReviewed));
  }

  section('What this trace shows and does not show', bullets(data.limits));
  section(
    'Glossary',
    'Wallet roles:',
    table(['Role', 'Meaning'], Object.entries(data.glossary.roles)),
    'Movement types:',
    table(['Type', 'Meaning'], Object.entries(data.glossary.movementTypes)),
  );

  return `${out.join('\n').trim()}\n`;
}
