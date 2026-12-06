/**
 * The figures the Explanation tab and the raw data file state, worked out from the saved
 * trace and the latest check. Nothing is typed in by hand, so they stay right after a check.
 *
 * Only reviewed rows count. Movements a live check found but nobody has reviewed yet are
 * kept apart in `discovered`.
 */
import { sumAmounts } from './format';
import type { View, WalletView } from './model';
import type { Trace, Transfer } from './types';

/** A top-up followed by a drain or a sweep within this many seconds counts as the group's pattern. */
const PATTERN_WINDOW_S = 120;

export interface DrainFact {
  drain: Transfer;
  /** The fee-wallet top-up to the drained wallet shortly before, if the trace has one. */
  topUp?: Transfer;
  seconds?: number;
  /** The reporting victim's own wallet. */
  mine: boolean;
}

export interface SweepFact {
  topUp: Transfer;
  sweep: Transfer;
  seconds: number;
}

export interface PoolFact {
  wallet: WalletView;
  sweptIn: string;
  /** Collector wallets emptied into it. */
  collectors: number;
  firstSweep: string;
  lastSweep: string;
}

/** A wallet the reporting victim's funds passed through, with what moved them on to the next one. */
export interface PathStage {
  wallet: WalletView;
  /** The reviewed transfers from this wallet to the next one on the path, oldest first. */
  out: Transfer[];
  /** What those transfers add up to. */
  amount: string;
}

/** FixedFloat orders sent by one wallet on one day. */
export interface OrderGroup {
  day: string;
  payer: WalletView;
  orders: Transfer[];
  total: string;
  first: string;
  last: string;
  /** These orders carry the reporting victim's funds. */
  mine: boolean;
  /** For those orders: the wallets the funds came through before the paying wallet, the victim's own wallet first. */
  lead: PathStage[];
}

export interface Facts {
  checkedAt: string;
  tracedTo: string;
  firstMovement: string;
  lastMovement: string;
  usdtContract: string;

  victim?: WalletView;
  /** The transfer that took the USDT out of the reporting victim's wallet. */
  theft?: Transfer;
  theftTopUp?: Transfer;
  theftSeconds?: number;
  stolen: string;
  /** The reporting victim's funds, one row per stage. */
  path: Transfer[];
  /** The FixedFloat orders at the end of that path, one row per order. */
  pathOrders: Transfer[];
  pathOrdersTotal: string;
  pathSweep?: Transfer;
  pathPool?: WalletView;
  /** Other collectors emptied into the same pool within the same two minutes. */
  othersIntoPathPool: { collectors: number; total: string };

  feeWallet?: WalletView;
  topUps: Transfer[];
  drains: DrainFact[];
  drainedTotal: string;
  drainsAfterTopUp: number;
  /** Shortest and longest wait between a top-up and the drain that followed. */
  drainSeconds?: [number, number];
  sweepsAfterTopUp: SweepFact[];
  sweepSeconds?: [number, number];
  pools: PoolFact[];
  sweptTotal: string;

  fixedFloat: { wallet?: WalletView; orders: Transfer[]; total: string; groups: OrderGroup[] };
  usdd: { conversions: Transfer[]; total: string; moves: Transfer[]; hubs: WalletView[] };

  /** Wallets tied to the group that hold USDT now, largest first. */
  holders: WalletView[];
  holdersTotal: string;
  /** Holders whose figure could not be re-read in the latest check. */
  staleHolders: number;
  uncertain: WalletView[];
  uncertainTotal: string;

  discovered: Transfer[];
}

const secondsBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);
const range = (values: number[]): [number, number] | undefined => (values.length ? [Math.min(...values), Math.max(...values)] : undefined);
const total = (rows: Transfer[]) => sumAmounts(rows.map((row) => row.amount));

export function buildFacts(trace: Trace, view: View): Facts {
  // One row per on-chain transfer where the trace has them. Rows marked `graph` only repeat those as a sum.
  const rows = [...trace.transfers].filter((transfer) => transfer.show !== 'graph').sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const wallet = (id: string) => view.wallets.get(id);
  const times = trace.transfers.map((transfer) => transfer.time).sort();

  const topUps = rows.filter((row) => row.tag === 'fee-topup');
  const sweeps = rows.filter((row) => row.tag === 'sweep');

  const drains: DrainFact[] = rows
    .filter((row) => row.tag === 'drain')
    .map((drain) => {
      const before = topUps.filter((topUp) => topUp.to === drain.from && topUp.time <= drain.time);
      const topUp = before[before.length - 1];
      const seconds = topUp ? secondsBetween(topUp.time, drain.time) : undefined;
      const inPattern = seconds !== undefined && seconds <= PATTERN_WINDOW_S;
      return { drain, topUp: inPattern ? topUp : undefined, seconds: inPattern ? seconds : undefined, mine: Boolean(wallet(drain.from)?.mine) };
    });

  const sweepsAfterTopUp: SweepFact[] = [];
  for (const topUp of topUps) {
    if (wallet(topUp.to)?.role !== 'collector') continue;
    const sweep = sweeps.find((row) => row.from === topUp.to && row.time >= topUp.time);
    if (!sweep) continue;
    const seconds = secondsBetween(topUp.time, sweep.time);
    if (seconds <= PATTERN_WINDOW_S) sweepsAfterTopUp.push({ topUp, sweep, seconds });
  }

  const pools: PoolFact[] = [...view.wallets.values()]
    .filter((item) => item.role === 'pool')
    .flatMap((item) => {
      const into = sweeps.filter((row) => row.to === item.id);
      if (into.length === 0) return [];
      return [{ wallet: item, sweptIn: total(into), collectors: into.reduce((sum, row) => sum + (row.count ?? 1), 0), firstSweep: into[0].time, lastSweep: into[into.length - 1].time }];
    })
    .sort((a, b) => a.firstSweep.localeCompare(b.firstSweep));

  // The reporting victim's funds.
  const victim = view.myWallet;
  const theftFact = drains.find((fact) => fact.mine);
  const mine = trace.transfers.filter((transfer) => transfer.path === 'mine').sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const pathOrders = mine.filter((transfer) => transfer.tag === 'deposit' && transfer.show !== 'graph');
  const pathSweep = mine.find((transfer) => transfer.tag === 'sweep');
  const others = pathSweep
    ? sweeps.filter((row) => row.to === pathSweep.to && row.path !== 'mine' && Math.abs(secondsBetween(pathSweep.time, row.time)) <= PATTERN_WINDOW_S)
    : [];

  // FixedFloat.
  const orders = rows.filter((row) => row.tag === 'deposit');
  const hot = trace.transfers.find((transfer) => transfer.tag === 'deposit' && transfer.show === 'graph')?.to;
  const groups = new Map<string, OrderGroup>();
  for (const order of orders) {
    const payer = wallet(order.from);
    if (!payer) continue;
    const day = order.time.slice(0, 10);
    const key = `${day} ${payer.id}`;
    const group = groups.get(key) ?? { day, payer, orders: [], total: '0', first: order.time, last: order.time, mine: false, lead: [] };
    group.orders.push(order);
    group.total = total(group.orders);
    group.last = order.time;
    group.mine ||= order.path === 'mine';
    groups.set(key, group);
  }

  // How the victim's funds reached a paying wallet: walk back from it along the reviewed rows of their path.
  const movedOn = mine.filter((transfer) => transfer.show !== 'timeline' && transfer.token !== 'TRX' && transfer.from !== transfer.to);
  const leadTo = (payerId: string): PathStage[] => {
    const stages: PathStage[] = [];
    const seen = new Set([payerId]);
    let at = payerId;
    for (;;) {
      const into = movedOn.filter((transfer) => transfer.to === at && !seen.has(transfer.from));
      const from = into.length ? wallet(into[into.length - 1].from) : undefined;
      if (!from) break;
      const out = into.filter((transfer) => transfer.from === from.id);
      stages.unshift({ wallet: from, out, amount: total(out) });
      seen.add(from.id);
      at = from.id;
    }
    return stages;
  };
  for (const group of groups.values()) if (group.mine) group.lead = leadTo(group.payer.id);

  // USDD.
  const conversions = rows.filter((row) => row.tag === 'convert');
  const usddMoves = rows.filter((row) => row.token === 'USDD');
  const hubs = [...new Set(usddMoves.map((row) => row.to))].flatMap((id) => {
    const item = wallet(id);
    return item?.role === 'service' ? [item] : [];
  });

  const holders = view.holders.filter((item) => !item.uncertain);
  const uncertain = view.holders.filter((item) => item.uncertain);
  const drainSeconds = drains.flatMap((fact) => (fact.seconds === undefined ? [] : [fact.seconds]));

  return {
    checkedAt: view.checkedAt,
    tracedTo: trace.meta.tracedTo,
    firstMovement: times[0] ?? trace.meta.tracedTo,
    lastMovement: times[times.length - 1] ?? trace.meta.tracedTo,
    usdtContract: trace.meta.token.contract,

    victim,
    theft: theftFact?.drain,
    theftTopUp: theftFact?.topUp,
    theftSeconds: theftFact?.seconds,
    stolen: view.stolen,
    path: mine.filter((transfer) => transfer.show !== 'timeline'),
    pathOrders,
    pathOrdersTotal: total(pathOrders),
    pathSweep,
    pathPool: pathSweep ? wallet(pathSweep.to) : undefined,
    othersIntoPathPool: { collectors: others.reduce((sum, row) => sum + (row.count ?? 1), 0), total: total(others) },

    feeWallet: [...view.wallets.values()].find((item) => item.role === 'fee'),
    topUps,
    drains,
    drainedTotal: total(drains.map((fact) => fact.drain)),
    drainsAfterTopUp: drainSeconds.length,
    drainSeconds: range(drainSeconds),
    sweepsAfterTopUp,
    sweepSeconds: range(sweepsAfterTopUp.map((fact) => fact.seconds)),
    pools,
    sweptTotal: sumAmounts(pools.map((pool) => pool.sweptIn)),

    fixedFloat: { wallet: hot ? wallet(hot) : undefined, orders, total: total(orders), groups: [...groups.values()].sort((a, b) => a.first.localeCompare(b.first)) },
    usdd: { conversions, total: total(conversions), moves: usddMoves, hubs },

    holders,
    holdersTotal: view.groupTotal,
    staleHolders: view.staleHolders.filter((item) => !item.uncertain).length,
    uncertain,
    uncertainTotal: view.uncertainTotal,

    discovered: view.discovered,
  };
}
