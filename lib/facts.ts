/**
 * The figures the Explanation tab and the raw data file state, worked out from the saved
 * trace and the latest check. Nothing is typed in by hand, so they stay right after a check.
 *
 * Only reviewed rows count. Movements a live check found but nobody has reviewed yet are
 * kept apart in `discovered`.
 */
import { sumAmounts, toRaw } from './format';
import type { View, WalletView } from './model';
import type { Takeover, Trace, Transfer } from './types';

/** A top-up followed by a drain or a sweep within this many seconds counts as the group's pattern. */
const PATTERN_WINDOW_S = 120;
/** Roles of wallets the trace does not tie to the group. A payment from one of them is not the group's. */
const THIRD_PARTY = new Set(['service', 'source', 'unlabeled']);

export interface DrainFact {
  drain: Transfer;
  /** The fee-wallet top-up to the drained wallet shortly before, if the trace has one. */
  topUp?: Transfer;
  seconds?: number;
  /** The reporting victim's own wallet. */
  mine: boolean;
  /** The keys of the drained wallet had been replaced by another address by then, so only that key holder could have moved the funds. */
  takenOver: boolean;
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

/** A wallet or a group on the trace whose keys were replaced by another address. */
export interface TakenWallet {
  wallet: WalletView;
  /** One entry per address it stands for, oldest first. */
  takeovers: Takeover[];
}

/** A wallet that sent taken-over wallets the TRX for the fee of the key change. */
export interface TakeoverFeePayer {
  wallet: WalletView;
  /** How many of the takeovers it sent the fee for. */
  paid: number;
  /** Shortest and longest wait between the fee and the key change. */
  seconds: [number, number];
  /** TRX it was sent by wallets the trace ties to the group, one entry per sender, oldest first. */
  fundedBy: { wallet: WalletView; trx: string; first: string; last: string }[];
  fundedTotal: string;
}

export interface TakeoverFacts {
  /** One entry per address whose keys were replaced, oldest first. */
  list: Takeover[];
  /** The wallets and groups on the trace those addresses belong to, in the order they were first taken over. */
  wallets: TakenWallet[];
  /** The addresses that hold the keys now, the one that holds most first. */
  keyHolders: { address: string; wallets: number }[];
  /** Drains out of wallets whose keys had been replaced by then, oldest first. */
  drains: Transfer[];
  /** How many taken-over wallets those drains emptied. */
  drainedWallets: number;
  drainedTotal: string;
  feePayers: TakeoverFeePayer[];
  /** Taken-over wallets whose USDT Tether has frozen. */
  frozen: WalletView[];
  /** The reporting victim's own wallet is one of them. */
  mine: boolean;
}

/** A wallet the reporting victim's funds passed through, with what moved them on to the next one. */
export interface PathStage {
  wallet: WalletView;
  /** The reviewed transfers from this wallet to the next one on the path, oldest first. */
  out: Transfer[];
  /** What those transfers add up to. */
  amount: string;
}

/** A busy third-party wallet that wallets of the group paid USDT into. */
export interface ServiceFact {
  wallet: WalletView;
  /** USDT paid in by wallets the trace ties to the group. */
  total: string;
  /** How many payments that was. A payment through a one-time address counts once. */
  payments: number;
  first: string;
  last: string;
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
  /** Wallets whose keys were replaced by another address, and what was moved out of them after that. */
  takeovers: TakeoverFacts;

  fixedFloat: { wallet?: WalletView; orders: Transfer[]; total: string; groups: OrderGroup[] };
  usdd: { conversions: Transfer[]; total: string; moves: Transfer[]; hubs: WalletView[] };
  /** Busy third-party wallets, other than FixedFloat's, that the group's wallets paid USDT into. Largest first. */
  services: ServiceFact[];

  /** Wallets tied to the group that hold USDT now, largest first. */
  holders: WalletView[];
  holdersTotal: string;
  /** Holders whose figure could not be re-read in the latest check. */
  staleHolders: number;
  uncertain: WalletView[];
  uncertainTotal: string;
  /** Wallets whose USDT Tether has already frozen, largest first. Not among the holders. */
  frozen: WalletView[];
  frozenTotal: string;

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

  // Takeovers. Each names one address, which is a wallet of its own on the trace or a member of a group.
  const standsFor = new Map<string, WalletView>();
  for (const item of view.wallets.values()) {
    if (item.address) standsFor.set(item.address, item);
    for (const member of item.members ?? []) if (!standsFor.has(member)) standsFor.set(member, item);
  }
  const takeovers = [...(trace.takeovers ?? [])].filter((item) => standsFor.has(item.wallet)).sort((a, b) => a.time.localeCompare(b.time) || a.wallet.localeCompare(b.wallet));
  const taken = new Map<string, TakenWallet>();
  for (const item of takeovers) {
    const on = standsFor.get(item.wallet)!;
    const entry = taken.get(on.id) ?? { wallet: on, takeovers: [] };
    entry.takeovers.push(item);
    taken.set(on.id, entry);
  }
  /** Every address the wallet stands for had its keys replaced before that time. */
  const takenOverBy = (id: string, time: string) => {
    const entry = taken.get(id);
    return Boolean(entry && entry.takeovers.length === (entry.wallet.members?.length || 1) && entry.takeovers.every((item) => item.time <= time));
  };

  const drains: DrainFact[] = rows
    .filter((row) => row.tag === 'drain')
    .map((drain) => {
      const before = topUps.filter((topUp) => topUp.to === drain.from && topUp.time <= drain.time);
      const topUp = before[before.length - 1];
      const seconds = topUp ? secondsBetween(topUp.time, drain.time) : undefined;
      const inPattern = seconds !== undefined && seconds <= PATTERN_WINDOW_S;
      return { drain, topUp: inPattern ? topUp : undefined, seconds: inPattern ? seconds : undefined, mine: Boolean(wallet(drain.from)?.mine), takenOver: takenOverBy(drain.from, drain.time) };
    });

  const takenDrains = drains.filter((fact) => fact.takenOver).map((fact) => fact.drain);
  const heldBy = new Map<string, number>();
  for (const item of takeovers) heldBy.set(item.keyHolder, (heldBy.get(item.keyHolder) ?? 0) + 1);
  const paidBy = new Map<string, Takeover[]>();
  for (const item of takeovers) if (item.fee) paidBy.set(item.fee.from, [...(paidBy.get(item.fee.from) ?? []), item]);
  const feePayers: TakeoverFeePayer[] = [...paidBy].flatMap(([id, paid]) => {
    const payer = wallet(id);
    if (!payer) return [];
    // TRX the payer was sent by wallets the trace ties to the group: what links the takeovers to the drains.
    const funded = new Map<string, { wallet: WalletView; into: Transfer[] }>();
    for (const row of rows) {
      const from = wallet(row.from);
      if (row.token !== 'TRX' || row.to !== id || row.from === id || !from || from.uncertain || THIRD_PARTY.has(from.role)) continue;
      const entry = funded.get(from.id) ?? { wallet: from, into: [] };
      entry.into.push(row);
      funded.set(from.id, entry);
    }
    const fundedBy = [...funded.values()].map(({ wallet: from, into }) => ({ wallet: from, trx: total(into), first: into[0].time, last: into[into.length - 1].time }));
    return [{ wallet: payer, paid: paid.length, seconds: range(paid.map((item) => secondsBetween(item.fee!.time, item.time)))!, fundedBy, fundedTotal: sumAmounts(fundedBy.map((item) => item.trx)) }];
  });
  const frozen = [...view.wallets.values()].filter((item) => item.frozen).sort((a, b) => (toRaw(b.frozen!.usdt) > toRaw(a.frozen!.usdt) ? 1 : toRaw(b.frozen!.usdt) < toRaw(a.frozen!.usdt) ? -1 : a.id.localeCompare(b.id)));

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

  // Other busy third-party wallets the funds were paid into. One line per pair of wallets, as the graph draws
  // them, so a payment that went through a one-time address counts at the wallet it was forwarded to.
  const paidIn = new Map<string, { wallet: WalletView; into: Transfer[] }>();
  for (const transfer of [...trace.transfers].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id))) {
    if (transfer.show === 'timeline' || transfer.token !== 'USDT' || transfer.from === transfer.to || transfer.to === hot) continue;
    const to = wallet(transfer.to);
    const from = wallet(transfer.from);
    if (!to || !from || to.role !== 'service' || from.uncertain || THIRD_PARTY.has(from.role)) continue;
    const entry = paidIn.get(to.id) ?? { wallet: to, into: [] };
    entry.into.push(transfer);
    paidIn.set(to.id, entry);
  }
  const services: ServiceFact[] = [...paidIn.values()]
    .map(({ wallet: item, into }) => ({ wallet: item, total: total(into), payments: into.reduce((sum, row) => sum + (row.count ?? 1), 0), first: into[0].time, last: into[into.length - 1].time }))
    .sort((a, b) => (toRaw(b.total) > toRaw(a.total) ? 1 : toRaw(b.total) < toRaw(a.total) ? -1 : a.wallet.id.localeCompare(b.wallet.id)));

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
    takeovers: {
      list: takeovers,
      wallets: [...taken.values()],
      keyHolders: [...heldBy].map(([address, wallets]) => ({ address, wallets })).sort((a, b) => b.wallets - a.wallets || a.address.localeCompare(b.address)),
      drains: takenDrains,
      drainedWallets: takenDrains.reduce((sum, row) => sum + (row.count ?? 1), 0),
      drainedTotal: total(takenDrains),
      feePayers: feePayers.sort((a, b) => b.paid - a.paid || a.wallet.id.localeCompare(b.wallet.id)),
      frozen: frozen.filter((item) => taken.has(item.id)),
      mine: [...taken.values()].some((item) => item.wallet.mine && item.wallet.role === 'victim'),
    },

    fixedFloat: { wallet: hot ? wallet(hot) : undefined, orders, total: total(orders), groups: [...groups.values()].sort((a, b) => a.first.localeCompare(b.first)) },
    usdd: { conversions, total: total(conversions), moves: usddMoves, hubs },
    services,

    holders,
    holdersTotal: view.groupTotal,
    staleHolders: view.staleHolders.filter((item) => !item.uncertain).length,
    uncertain,
    uncertainTotal: view.uncertainTotal,
    frozen,
    frozenTotal: sumAmounts(frozen.map((item) => item.frozen!.usdt)),

    discovered: view.discovered,
  };
}
