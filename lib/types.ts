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
  /** Holds traced funds but may not belong to the group. Left out of freeze totals. */
  uncertain?: boolean;
  /** Kept out of the graph (one-time addresses that only add clutter). */
  hidden?: boolean;
  /** Addresses a group stands for. */
  members?: string[];
  note?: string;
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
}

export interface Balance {
  usdt: string;
  trx: string;
  /** `account`: read from the account record. `transfers`: summed from transfer history. */
  source: 'account' | 'transfers';
  /** When this figure was read, if that was before `checkedAt` (the wallet could not be read in the latest check). */
  asOf?: string;
}

/** Why a read failed. `rate-limit` is the one a TronGrid API key fixes. */
export type ProblemKind = 'rate-limit' | 'out-of-time' | 'http' | 'network';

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
