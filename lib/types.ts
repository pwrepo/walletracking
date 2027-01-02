/** Shapes of data/trace.json and data/snapshot.json. */

export type Role =
  | 'victim' // a wallet that was drained
  | 'source' // another sender into the group's wallets, owner unknown
  | 'collector' // first stop for drained funds
  | 'pool' // where collectors are swept together
  | 'relay' // pass-through, payer, converter or holding wallet
  | 'service' // exchange, swap service, hub or other third party
  | 'fee' // the wallet that pays for the drains
  | 'unlabeled'; // found by a refresh, not yet reviewed

export type Token = 'USDT' | 'USDD' | 'TRX';

export type Tag =
  | 'fee-topup'
  | 'drain'
  | 'sweep'
  | 'move'
  | 'payout'
  | 'deposit'
  | 'convert'
  | 'return';

export interface Wallet {
  /** The address, or `group:<name>` for several wallets shown as one. */
  id: string;
  /** Missing for a group. */
  address?: string;
  label: string;
  role: Role;
  /** On the path of the owner's own funds. */
  mine?: boolean;
  /** Checked on every refresh: balance, new outgoing transfers. */
  watch?: boolean;
  /**
   * Lends energy, the TRON resource that pays for token transfers, to other wallets.
   * With `watch`, every refresh reads its new energy delegations and looks for USDT the receiving wallets moved right after.
   */
  lendsEnergy?: boolean;
  /** Holds traced funds but may not belong to the group. Left out of freeze totals. */
  uncertain?: boolean;
  /** Kept out of the graph (one-time addresses that only add clutter). */
  hidden?: boolean;
  /** Addresses a group stands for. */
  members?: string[];
  /**
   * The USDT contract reports the address as blacklisted, which is how Tether freezes USDT: nobody can move the USDT out of it.
   * Kept off the freeze list, so it cannot also be marked `watch`.
   */
  frozen?: {
    /** What it held when the contract was read. */
    usdt: string;
    /** When that was read. ISO 8601, UTC. */
    readAt: string;
    /** When the contract put the address on its blacklist, where that was looked up. ISO 8601, UTC. */
    since?: string;
    /** The transaction that did. */
    hash?: string;
  };
  note?: string;
}

/**
 * A wallet whose owner key was replaced by another address. From then on only the holder of that key can move its funds.
 * On TRON the change is a transaction signed with the wallet's own key: by someone who had that key, or by an owner tricked into signing.
 */
export interface Takeover {
  /** The address that was taken over: a wallet in this file, or a member of a group in it. */
  wallet: string;
  /** The address that holds its owner key since the change. */
  keyHolder: string;
  /** When the keys were replaced. ISO 8601, UTC. */
  time: string;
  /** The transaction that replaced them. */
  hash: string;
  /** The TRX sent to the wallet shortly before, to pay the fee of the change, where the trace found it. */
  fee?: {
    /** The wallet that sent it. It must be a wallet in this file. */
    from: string;
    time: string;
    hash: string;
  };
}

export interface Transfer {
  /** The transaction hash, or a made-up id for a summed-up row. */
  id: string;
  hash?: string;
  /** ISO 8601, UTC. */
  time: string;
  from: string;
  to: string;
  /** Decimal string in whole tokens, never a float. */
  amount: string;
  token: Token;
  tag: Tag;
  path?: 'mine';
  /** How many on-chain transfers this row sums up. */
  count?: number;
  /** Amount or time is rounded or inferred. */
  approx?: boolean;
  /** Where the row appears. Default is both. */
  show?: 'graph' | 'timeline';
  /** TRX that was bought with traced USDT, or that TRX moved on. Money on the move, not a fee: the flow graph always draws it. */
  proceeds?: boolean;
  /** Found by a refresh and not yet in trace.json. */
  discovered?: boolean;
  note?: string;
}

export interface Trace {
  meta: {
    title: string;
    chain: string;
    token: { symbol: string; contract: string; decimals: number };
    /** The trace was followed by hand up to this time. */
    tracedTo: string;
    note?: string;
  };
  wallets: Wallet[];
  transfers: Transfer[];
  /** Wallets on the trace whose keys were replaced by another address, one entry per address. */
  takeovers?: Takeover[];
}

export interface Balance {
  usdt: string;
  trx: string;
  /** `account`: read from the account record. `transfers`: summed from transfer history. */
  source: 'account' | 'transfers';
  /** When this figure was read, if that was before `checkedAt` (the wallet could not be read in the latest check). */
  asOf?: string;
}

/**
 * Why a read failed. `rate-limit` is the one a TronGrid API key fixes.
 * `cap` is not a failure: the check left something unread on purpose, to keep its number of requests small.
 */
export type ProblemKind = 'rate-limit' | 'out-of-time' | 'http' | 'network' | 'cap';

export interface CheckProblem {
  address: string;
  message: string;
  /** Which part of the wallet's check failed. */
  what?: 'balance' | 'movements';
  kind?: ProblemKind;
}

export interface Snapshot {
  checkedAt: string;
  balances: Record<string, Balance>;
  /** Transfers seen on-chain that are not in trace.json. */
  discovered: Transfer[];
  errors: CheckProblem[];
  /** Whether the check sent a TronGrid API key. Decides what advice to give when requests are limited. */
  usingApiKey?: boolean;
  /** False when a key is set but is not shaped like a TronGrid key. The key itself is never stored. */
  keyLooksRight?: boolean;
  /** What the live check did. Only on a live check, for working out why one was limited. */
  stats?: CheckStats;
  /** What the check read on other blockchains, for the wallets listed in bridge.json. */
  elsewhere?: Elsewhere;
  /** For each watched wallet marked `lendsEnergy`, by address: how far the checks have read the energy it delegated. */
  energy?: Record<string, EnergyRead>;
}

/** How far the checks have read the energy one wallet delegated. The next check carries on from here. */
export interface EnergyRead {
  /** Delegations made up to this time have been dealt with. The next check reads the ones after it. ISO 8601, UTC. */
  readTo: string;
  /**
   * Checks left delegations unread, the latest of them made at this time. ISO 8601, UTC.
   * Kept until the trace has been followed by hand past it, which is when `meta.tracedTo` in trace.json reaches it.
   */
  unreadTo?: string;
}

/** A balance on another blockchain. */
export interface OtherBalance {
  /** Decimal string in whole USDT. */
  usdt: string;
  /** When this figure was read, if that was before `checkedAt` (the wallet could not be read in the latest check). */
  asOf?: string;
}

/** A read on another blockchain that failed. */
export interface OtherProblem {
  network: string;
  address: string;
  message: string;
  what?: 'balance' | 'movements';
  kind?: ProblemKind;
}

/** The part of a check that covers other blockchains. */
export interface Elsewhere {
  /** Keyed by network and address in lower case, joined by a colon: "ethereum:0x…". */
  balances: Record<string, OtherBalance>;
  /** Outgoing USDT seen on another blockchain that is not in bridge.json. */
  discovered: BridgeMove[];
  errors: OtherProblem[];
}

export interface CheckStats {
  /** Requests sent to TronGrid. */
  requests: number;
  answered: number;
  /** "Slow down" answers. */
  limited: number;
  /** Requests not sent because TronGrid was still limiting. */
  notSent: number;
  /** Time spent pausing after "slow down" answers. */
  waitedMs: number;
  /** The pause between requests at the end of the check. */
  intervalMs: number;
  tookMs: number;
}

/** A payment FixedFloat made, or may have made, for an order. It is in another coin and often on another blockchain. */
export interface Payout {
  /** The coin paid out, such as BTC. */
  coin: string;
  /** The blockchain it was paid on, such as Bitcoin. Decides which block explorer the links go to. */
  network: string;
  /** Decimal string in whole coins. */
  amount?: string;
  address?: string;
  /** The payout transaction. */
  hash?: string;
  /** ISO 8601, UTC. */
  time?: string;
}

/** What became of an order, as FixedFloat reports it. */
export type OrderStatus =
  | 'paid' // FixedFloat paid out the other coin
  | 'refunded' // the deposit was sent back
  | 'expired' // the order ran out and FixedFloat still has the deposit
  | 'held'; // FixedFloat is holding the funds, for example for a compliance check

/** What FixedFloat itself says about one order. */
export interface FixedFloatRecord {
  /** Which order: its deposit transaction hash or its one-time deposit address. */
  deposit: string;
  /** FixedFloat's own order number. */
  orderId?: string;
  status: OrderStatus;
  /** Where the funds went. Needed for `paid`, and for `refunded` when the refund address is known. */
  payout?: Payout;
  /** Where this came from, such as "FixedFloat reply of 12 Dec 2026". */
  source: string;
  note?: string;
}

/** A payout that may answer one or more orders. A lead to check, not a finding. */
export interface FixedFloatCandidate {
  /** The orders it may answer: deposit transaction hashes or deposit addresses. */
  deposits: string[];
  payout: Payout;
  /** Why it is a candidate, in plain words. */
  basis: string;
}

/** A place that was, or was not, searched for payouts. */
export interface FixedFloatSearch {
  network: string;
  what: string;
  result: 'none' | 'found' | 'not-searched' | 'not-applicable';
  /** The day it was searched, YYYY-MM-DD. */
  checked?: string;
  detail: string;
}

/** data/fixedfloat.json: what is known about the FixedFloat orders beyond the deposits in trace.json. */
export interface FixedFloatData {
  note?: string;
  hotWallet: string;
  /** The transaction that moved each deposit from its one-time address to the hot wallet. */
  forwards: { depositAddress: string; hash: string; time: string }[];
  /** Other things seen on the public record, in plain words. */
  observations: string[];
  searches: FixedFloatSearch[];
  candidates: FixedFloatCandidate[];
  records: FixedFloatRecord[];
}

/** A payment into the bridge on TRON and what arrived on the other blockchain. */
export interface BridgeCrossing {
  /** The TRON transaction that paid into the bridge. It must be a transfer to the bridge in trace.json. */
  deposit: string;
  /** The blockchain the funds went to, such as Ethereum. */
  network: string;
  /** The address there that the bridge paid. */
  to: string;
  /** What arrived, in whole USDT, after the bridge's fee. */
  amount: string;
  /** The transaction on the other blockchain that paid it out. */
  hash?: string;
  /** ISO 8601, UTC. */
  time?: string;
}

/** An address on another blockchain that received bridged funds, or that they were passed on to. */
export interface BridgeWallet {
  network: string;
  address: string;
  label: string;
  /** Read on every check: its USDT balance and its new outgoing USDT. Only for blockchains the check can read. */
  watch?: boolean;
  /** Holds traced funds but may not belong to the group. Left out of the totals. */
  uncertain?: boolean;
  note?: string;
}

/** A USDT transfer on another blockchain, out of a listed wallet. */
export interface BridgeMove {
  network: string;
  hash: string;
  /** ISO 8601, UTC. */
  time: string;
  from: string;
  to: string;
  /** Decimal string in whole USDT. */
  amount: string;
  note?: string;
  /** Found by a check and not yet in bridge.json. */
  discovered?: boolean;
}

/** data/bridge.json: funds that left TRON through a bridge, and where they are on the other blockchain. */
export interface BridgeData {
  note?: string;
  /** The bridge's contract on TRON. It must be a wallet in trace.json. Empty when nothing has been bridged. */
  contract: string;
  crossings: BridgeCrossing[];
  wallets: BridgeWallet[];
  moves: BridgeMove[];
  /** Other addresses worth naming where they appear, such as the bridge's contract on the other blockchain. */
  known?: { network: string; address: string; label: string }[];
}
