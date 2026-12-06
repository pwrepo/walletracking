/**
 * The FixedFloat tab: every order from the paying wallet to FixedFloat's hot wallet, and what is
 * known about where FixedFloat sent the funds after that.
 *
 * Up to the hot wallet everything is on the public TRON record. After it, the link between a
 * deposit and its payout exists only in FixedFloat's order records. So each order ends in one of
 * three ways here: confirmed by FixedFloat, a candidate with a stated reason, or not known.
 */
import type { Facts, PathStage } from './facts';
import { formatAmount, shortAddress, sumAmounts } from './format';
import type { WalletView } from './model';
import type { FixedFloatCandidate, FixedFloatData, FixedFloatRecord, FixedFloatSearch, Payout, Transfer } from './types';

export type Outcome = { kind: 'unknown' } | { kind: 'candidate'; candidates: FixedFloatCandidate[] } | { kind: 'record'; record: FixedFloatRecord };

export interface FfOrder {
  /** 1 for the oldest order. The same numbering as the raw data file. */
  n: number;
  /** The deposit: USDT from the paying wallet to the one-time address. */
  deposit: Transfer;
  payer: WalletView;
  depositAddress: string;
  /** The transfer from the one-time address to the hot wallet. */
  forward?: { hash: string; time: string; seconds: number };
  /** Carries the reporting victim's funds. */
  mine: boolean;
  batch: number;
  outcome: Outcome;
}

/** Orders one wallet placed in one run. */
export interface FfBatch {
  index: number;
  day: string;
  payer: WalletView;
  orders: FfOrder[];
  total: string;
  mine: boolean;
  /** Where my funds came from before this wallet paid them in: each wallet on the way, my own first. Empty for other batches. */
  lead: PathStage[];
}

export type TargetKind = 'unknown' | 'candidate' | 'paid' | 'refunded' | 'expired' | 'held';

/** Where one or more orders end on the graph. */
export interface FfTarget {
  id: string;
  kind: TargetKind;
  label: string;
  /** One or two short lines under the label. */
  detail: string[];
  payout?: Payout;
  orders: FfOrder[];
  mine: boolean;
}

export interface FixedFloatView {
  hotWallet?: WalletView;
  orders: FfOrder[];
  batches: FfBatch[];
  targets: FfTarget[];
  total: string;
  /** Orders FixedFloat has reported on. */
  confirmed: number;
  /** Orders with at least one candidate payout and no report. */
  withCandidates: number;
  unknown: number;
  /** Shortest and longest wait between a deposit and its forwarding to the hot wallet. */
  forwardSeconds?: [number, number];
  observations: string[];
  searches: FixedFloatSearch[];
  /** Entries in the data file that match no order. */
  unmatched: string[];
}

export const EMPTY_FIXEDFLOAT: FixedFloatData = { hotWallet: '', forwards: [], observations: [], searches: [], candidates: [], records: [] };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function targetFor(record: FixedFloatRecord): Pick<FfTarget, 'id' | 'kind' | 'label' | 'payout'> {
  const { payout } = record;
  const where = payout?.address ? ` to ${shortAddress(payout.address)}` : '';
  switch (record.status) {
    case 'paid':
      return { id: `paid|${payout?.network ?? ''}|${payout?.address ?? record.deposit}`, kind: 'paid', label: `${payout?.coin ?? 'Paid out'}${where}`, payout };
    case 'refunded':
      return { id: `refunded|${payout?.network ?? ''}|${payout?.address ?? ''}`, kind: 'refunded', label: `Refunded${where}`, payout };
    case 'held':
      return { id: 'held', kind: 'held', label: 'Held by FixedFloat' };
    default:
      return { id: 'expired', kind: 'expired', label: 'Order expired, deposit kept' };
  }
}

export function buildFixedFloat(facts: Facts, data: FixedFloatData = EMPTY_FIXEDFLOAT): FixedFloatView {
  const forwards = new Map(data.forwards.map((forward) => [forward.depositAddress, forward]));
  const groupOf = new Map<string, number>();
  facts.fixedFloat.groups.forEach((group, index) => group.orders.forEach((order) => groupOf.set(order.id, index)));

  const orders: FfOrder[] = facts.fixedFloat.orders.map((deposit, index) => {
    const batch = groupOf.get(deposit.id) ?? 0;
    const forward = forwards.get(deposit.to);
    return {
      n: index + 1,
      deposit,
      payer: facts.fixedFloat.groups[batch].payer,
      depositAddress: deposit.to,
      forward: forward ? { hash: forward.hash, time: forward.time, seconds: Math.round((Date.parse(forward.time) - Date.parse(deposit.time)) / 1000) } : undefined,
      mine: deposit.path === 'mine',
      batch,
      outcome: { kind: 'unknown' },
    };
  });

  // An entry names its order by the deposit transaction or by the one-time address.
  const find = (key: string) => orders.find((order) => order.deposit.hash === key || order.depositAddress === key);
  const unmatched: string[] = [];
  for (const candidate of data.candidates) {
    for (const key of candidate.deposits) {
      const order = find(key);
      if (!order) unmatched.push(`Candidate for ${key}`);
      else if (order.outcome.kind === 'candidate') order.outcome.candidates.push(candidate);
      else if (order.outcome.kind === 'unknown') order.outcome = { kind: 'candidate', candidates: [candidate] };
    }
  }
  // What FixedFloat reports replaces any candidate.
  for (const record of data.records) {
    const order = find(record.deposit);
    if (!order) unmatched.push(`Record for ${record.deposit}`);
    else order.outcome = { kind: 'record', record };
  }

  const batches: FfBatch[] = facts.fixedFloat.groups.map((group, index) => {
    const own = orders.filter((order) => order.batch === index);
    return { index, day: group.day, payer: group.payer, orders: own, total: group.total, mine: group.mine, lead: group.lead };
  });

  const targets = new Map<string, FfTarget>();
  const join = (target: Pick<FfTarget, 'id' | 'kind' | 'label' | 'payout'>, order: FfOrder) => {
    const entry = targets.get(target.id) ?? { ...target, detail: [], orders: [], mine: false };
    if (!entry.orders.includes(order)) entry.orders.push(order);
    entry.mine ||= order.mine;
    targets.set(target.id, entry);
  };
  for (const order of orders) {
    const { outcome } = order;
    if (outcome.kind === 'record') join(targetFor(outcome.record), order);
    else if (outcome.kind === 'candidate') {
      for (const candidate of outcome.candidates) {
        const { payout } = candidate;
        const key = payout.address ?? payout.hash ?? candidate.basis;
        join({ id: `candidate|${payout.network}|${key}`, kind: 'candidate', label: `Possible: ${payout.coin}${payout.address ? ` to ${shortAddress(payout.address)}` : ''}`, payout }, order);
      }
    } else join({ id: `unknown|${order.batch}`, kind: 'unknown', label: 'Payout not known' }, order);
  }
  for (const target of targets.values()) {
    const paidIn = `${plural(target.orders.length, 'order', 'orders')}, ${formatAmount(sumAmounts(target.orders.map((order) => order.deposit.amount)))} USDT in`;
    if (target.kind === 'paid' || target.kind === 'refunded') {
      // Add up what FixedFloat says it sent, where every order gives an amount in the same coin.
      const sent = target.orders.flatMap((order) => (order.outcome.kind === 'record' && order.outcome.record.payout?.amount ? [order.outcome.record.payout] : []));
      const sameCoin = sent.length === target.orders.length && new Set(sent.map((payout) => payout.coin)).size === 1;
      const out = sameCoin ? [`${formatAmount(sumAmounts(sent.map((payout) => payout.amount!), 18), 'full')} ${sent[0].coin} out`] : [];
      target.detail = [`${target.payout?.network ? `${target.payout.network}. ` : ''}${paidIn}`, ...out];
    } else if (target.kind === 'candidate') {
      target.detail = [`${target.payout?.network ?? 'Network not given'}. Not confirmed`, paidIn];
    } else {
      target.detail = [paidIn];
    }
  }

  const waits = orders.flatMap((order) => (order.forward ? [order.forward.seconds] : []));
  const confirmed = orders.filter((order) => order.outcome.kind === 'record').length;
  const withCandidates = orders.filter((order) => order.outcome.kind === 'candidate').length;
  return {
    hotWallet: facts.fixedFloat.wallet,
    orders,
    batches,
    targets: [...targets.values()],
    total: facts.fixedFloat.total,
    confirmed,
    withCandidates,
    unknown: orders.length - confirmed - withCandidates,
    forwardSeconds: waits.length ? [Math.min(...waits), Math.max(...waits)] : undefined,
    observations: data.observations,
    searches: data.searches,
    unmatched,
  };
}

/** The targets an order's line ends at: one, or several where there is more than one candidate. */
export function targetsOf(view: FixedFloatView, order: FfOrder): FfTarget[] {
  return view.targets.filter((target) => target.orders.includes(order));
}

/** What became of an order, in a few words. */
export function outcomeText(order: FfOrder): string {
  const { outcome } = order;
  if (outcome.kind === 'unknown') return 'Not known';
  if (outcome.kind === 'candidate') return plural(outcome.candidates.length, 'candidate, not confirmed', 'candidates, not confirmed');
  const { record } = outcome;
  const { payout } = record;
  switch (record.status) {
    case 'paid':
      return payout ? `Paid ${payout.amount ? `${formatAmount(payout.amount, 'full')} ` : ''}${payout.coin} on ${payout.network}` : 'Paid out';
    case 'refunded':
      return 'Refunded';
    case 'held':
      return 'Held by FixedFloat';
    default:
      return 'Order expired, deposit kept';
  }
}

export interface FfLayout {
  width: number;
  height: number;
  x: { payer: number; deposit: number; bandLeft: number; bandRight: number; target: number };
  /** Order number to its row. Each order runs along one row from its deposit address to the hot wallet. */
  lanes: Map<number, number>;
  /** Each paying wallet, with the rows of the wallets my funds came through stacked above it, my own at the top. */
  payers: { batch: FfBatch; y: number; lead: number[] }[];
  targets: Map<string, number>;
  band: { top: number; bottom: number };
}

const TOP = 44;
const LANE = 24;
const BATCH_GAP = 30;
/** Between two wallets on the way to a paying wallet: room for a name, an amount and a time. */
const LEAD_STEP = 52;
const TARGET_GAP = 48;
const X = { payer: 236, deposit: 400, bandLeft: 690, bandRight: 776, target: 990 };
const LABEL_ROOM = 300;

export function layoutFixedFloat(view: FixedFloatView): FfLayout {
  const lanes = new Map<number, number>();
  const payers: FfLayout['payers'] = [];
  let y = TOP;
  for (const batch of view.batches) {
    // The wallets my funds came through sit above the paying wallet, which is level with the middle
    // of its orders. A batch with too few orders to make that room gets the rest above its first row.
    const above = ((batch.orders.length - 1) * LANE) / 2;
    y += Math.max(0, batch.lead.length * LEAD_STEP - above);
    const first = y;
    for (const order of batch.orders) {
      lanes.set(order.n, y);
      y += LANE;
    }
    const middle = (first + y - LANE) / 2;
    payers.push({ batch, y: middle, lead: batch.lead.map((_, index) => middle - (batch.lead.length - index) * LEAD_STEP) });
    y += BATCH_GAP;
  }
  const lastLane = Math.max(TOP, y - BATCH_GAP - LANE);
  const firstLane = Math.min(lastLane, ...lanes.values());

  // A target sits level with the middle of its orders, pushed down only as far as the one above needs.
  const wanted = view.targets
    .map((target) => ({ id: target.id, y: target.orders.reduce((sum, order) => sum + lanes.get(order.n)!, 0) / Math.max(1, target.orders.length) }))
    .sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));
  const targets = new Map<string, number>();
  let previous = -Infinity;
  for (const item of wanted) {
    previous = Math.max(item.y, previous + TARGET_GAP);
    targets.set(item.id, previous);
  }

  return {
    width: X.target + LABEL_ROOM,
    height: Math.max(lastLane, previous) + 30,
    x: X,
    lanes,
    payers,
    targets,
    band: { top: firstLane - 16, bottom: lastLane + 16 },
  };
}
