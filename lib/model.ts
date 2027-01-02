/**
 * Turns the saved trace plus the latest check into what the three views draw.
 * Pure and browser-safe: the page calls it again whenever a refresh comes back.
 */
import { shortAddress, sumAmounts, toRaw } from './format';
import { layoutGraph } from './layout';
import type { Balance, ProblemKind, Role, Snapshot, Takeover, Token, Trace, Transfer, Wallet } from './types';

export interface WalletView extends Wallet {
  /** Label plus a short address where the label alone would be ambiguous. */
  name: string;
  balance?: Balance;
  /** Holds USDT at the latest check. */
  holding: boolean;
  /** The key changes of the addresses this wallet stands for, oldest first. Only on a wallet or a group that was taken over. */
  takeovers?: Takeover[];
}

export interface GraphNode {
  wallet: WalletView;
  x: number;
  y: number;
  rank: number;
  /** Only linked by TRX sent for fees or to activate a wallet. Drawn when those links are switched on. */
  trxOnly: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  token: Token;
  amount: string;
  /** Number of on-chain transfers summed into this arrow. */
  count: number;
  firstTime: string;
  lastTime: string;
  mine: boolean;
  discovered: boolean;
  /**
   * TRX sent for fees or to activate a wallet. Drawn when those links are switched on.
   * False for USDT and USDD, and for TRX bought with traced USDT, which is money on the move and always drawn.
   */
  fees: boolean;
  transfers: Transfer[];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
  /** Largest USDT or USDD arrow, for scaling line widths. */
  maxAmount: number;
}

/** One wallet the latest check could not read in full. */
export interface WalletProblem {
  wallet: WalletView;
  /** The balance was not read, so the figure shown is from an earlier check. */
  balance: boolean;
  /** New movements were not looked for. False where the search ran and only left some of them out (kind `cap`). */
  movements: boolean;
  messages: string[];
  kinds: ProblemKind[];
}

export interface View {
  wallets: Map<string, WalletView>;
  /** Saved and newly found transfers, oldest first. */
  transfers: Transfer[];
  /** Wallets holding USDT now, largest first. */
  holders: WalletView[];
  groupTotal: string;
  uncertainTotal: string;
  /** Wallets whose USDT Tether has already frozen, largest first. They are not among the holders. */
  frozen: WalletView[];
  frozenTotal: string;
  fixedFloat: { total: string; orders: number };
  stolen: string;
  /** The owner's own drained wallet, for linking to it. */
  myWallet?: WalletView;
  lastTopUp?: Transfer;
  discovered: Transfer[];
  checkedAt: string;
  /** Wallets the latest check could not read in full, one entry per wallet. */
  problems: WalletProblem[];
  /** Holders whose figure comes from an earlier check. */
  staleHolders: WalletView[];
  watched: number;
  usingApiKey: boolean;
  /** False when a key is set but is not shaped like a TronGrid key. */
  keyLooksRight: boolean;
}

const GENERIC_LABELS = new Set(['Collector', 'Drained wallet', 'Sender', 'Service wallet', 'Pass-through', 'One-time address', 'TRX pass-through', 'Holding wallet', 'FixedFloat deposit address']);

function displayName(wallet: Wallet): string {
  if (!wallet.address) return wallet.label;
  return GENERIC_LABELS.has(wallet.label) || wallet.role === 'unlabeled' ? `${wallet.label} ${shortAddress(wallet.address)}` : wallet.label;
}

function isPositive(amount: string | undefined): boolean {
  return amount !== undefined && toRaw(amount) > 0n;
}

export function buildView(trace: Trace, snapshot: Snapshot): View {
  const wallets = new Map<string, WalletView>();
  // A takeover names one address: a wallet of its own, or a member of a group.
  const takenOver = new Map<string, Takeover>();
  for (const takeover of trace.takeovers ?? []) takenOver.set(takeover.wallet, takeover);
  const addWallet = (wallet: Wallet) => {
    const balance = wallet.address ? snapshot.balances[wallet.address] : undefined;
    const takeovers = [...(wallet.address ? [wallet.address] : []), ...(wallet.members ?? [])]
      .flatMap((address) => takenOver.get(address) ?? [])
      .sort((a, b) => a.time.localeCompare(b.time) || a.wallet.localeCompare(b.wallet));
    wallets.set(wallet.id, { ...wallet, name: displayName(wallet), balance, holding: isPositive(balance?.usdt), ...(takeovers.length > 0 ? { takeovers } : {}) });
  };
  trace.wallets.forEach(addWallet);

  const savedIds = new Set(trace.transfers.map((transfer) => transfer.id));
  const discovered = snapshot.discovered.filter((transfer) => !savedIds.has(transfer.id));
  for (const transfer of discovered) {
    for (const id of [transfer.from, transfer.to]) {
      if (!wallets.has(id)) addWallet({ id, address: id, label: 'Not yet labeled', role: 'unlabeled' as Role });
    }
  }
  const transfers = [...trace.transfers, ...discovered].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));

  const holders = [...wallets.values()]
    .filter((wallet) => wallet.holding)
    .sort((a, b) => (toRaw(b.balance!.usdt) > toRaw(a.balance!.usdt) ? 1 : -1));
  const frozen = [...wallets.values()]
    .filter((wallet) => wallet.frozen)
    .sort((a, b) => (toRaw(b.frozen!.usdt) > toRaw(a.frozen!.usdt) ? 1 : toRaw(b.frozen!.usdt) < toRaw(a.frozen!.usdt) ? -1 : a.id.localeCompare(b.id)));
  const orders = trace.transfers.filter((transfer) => transfer.tag === 'deposit' && transfer.show !== 'graph');
  const topUps = transfers.filter((transfer) => transfer.tag === 'fee-topup');

  const problems = new Map<string, WalletProblem>();
  for (const error of snapshot.errors) {
    const wallet = wallets.get(error.address);
    if (!wallet) continue;
    const entry = problems.get(error.address) ?? { wallet, balance: false, movements: false, messages: [], kinds: [] };
    problems.set(error.address, entry);
    // Results saved by an earlier version carry no `what`: treat those as "nothing was read".
    if (error.what !== 'movements') entry.balance = true;
    // A cap is not a failed read. The search ran, and the message says what it left out.
    if (error.what !== 'balance' && error.kind !== 'cap') entry.movements = true;
    if (!entry.messages.includes(error.message)) entry.messages.push(error.message);
    if (error.kind && !entry.kinds.includes(error.kind)) entry.kinds.push(error.kind);
  }

  return {
    wallets,
    transfers,
    holders,
    groupTotal: sumAmounts(holders.filter((wallet) => !wallet.uncertain).map((wallet) => wallet.balance!.usdt)),
    uncertainTotal: sumAmounts(holders.filter((wallet) => wallet.uncertain).map((wallet) => wallet.balance!.usdt)),
    frozen,
    frozenTotal: sumAmounts(frozen.map((wallet) => wallet.frozen!.usdt)),
    fixedFloat: { total: sumAmounts(orders.map((order) => order.amount)), orders: orders.length },
    stolen: sumAmounts(
      trace.transfers.filter((transfer) => transfer.tag === 'drain' && wallets.get(transfer.from)?.mine && transfer.token === 'USDT').map((transfer) => transfer.amount),
    ),
    myWallet: [...wallets.values()].find((wallet) => wallet.mine && wallet.role === 'victim' && wallet.address),
    lastTopUp: topUps[topUps.length - 1],
    discovered,
    checkedAt: snapshot.checkedAt,
    problems: [...problems.values()],
    staleHolders: holders.filter((wallet) => wallet.balance?.asOf && wallet.balance.asOf !== snapshot.checkedAt),
    watched: trace.wallets.filter((wallet) => wallet.watch && wallet.address).length,
    usingApiKey: Boolean(snapshot.usingApiKey),
    keyLooksRight: snapshot.keyLooksRight !== false,
  };
}

export const COLUMN_WIDTH = 208;
export const ROW_HEIGHT = 30;

export function buildGraph(view: View): Graph {
  // One arrow per sender, receiver and token.
  const edges = new Map<string, GraphEdge>();
  for (const transfer of view.transfers) {
    if (transfer.show === 'timeline' || transfer.from === transfer.to) continue;
    if (view.wallets.get(transfer.from)?.hidden || view.wallets.get(transfer.to)?.hidden) continue;
    const id = `${transfer.from}>${transfer.to}>${transfer.token}`;
    const edge = edges.get(id);
    if (edge) {
      edge.amount = sumAmounts([edge.amount, transfer.amount], 18);
      edge.count += transfer.count ?? 1;
      edge.lastTime = transfer.time > edge.lastTime ? transfer.time : edge.lastTime;
      edge.firstTime = transfer.time < edge.firstTime ? transfer.time : edge.firstTime;
      edge.mine ||= transfer.path === 'mine';
      edge.discovered &&= Boolean(transfer.discovered);
      edge.fees &&= !transfer.proceeds;
      edge.transfers.push(transfer);
    } else {
      edges.set(id, {
        id,
        from: transfer.from,
        to: transfer.to,
        token: transfer.token,
        amount: transfer.amount,
        count: transfer.count ?? 1,
        firstTime: transfer.time,
        lastTime: transfer.time,
        mine: transfer.path === 'mine',
        discovered: Boolean(transfer.discovered),
        fees: transfer.token === 'TRX' && !transfer.proceeds,
        transfers: [transfer],
      });
    }
  }
  const all = [...edges.values()];
  const value = all.filter((edge) => !edge.fees);
  const valueIds = [...new Set(value.flatMap((edge) => [edge.from, edge.to]))];

  // Money flows decide the layout, TRX bought with traced USDT among them. Wallets linked only by TRX sent for fees are slotted in afterwards.
  // The path of the owner's funds takes the top row, so it is the first thing in view however large the graph grows.
  const topRow = [...new Set(value.filter((edge) => edge.mine).flatMap((edge) => [edge.from, edge.to]))];
  const layout = layoutGraph(valueIds, value, { columnWidth: COLUMN_WIDTH, rowHeight: ROW_HEIGHT, topRow });
  const top = ROW_HEIGHT * 1.5; // room for the fee wallet above the first column
  const positions = new Map([...layout.nodes].map(([id, node]) => [id, { ...node, y: node.y + top }]));
  const columnBottom = new Map<number, number>();
  for (const node of positions.values()) columnBottom.set(node.rank, Math.max(columnBottom.get(node.rank) ?? 0, node.y));

  const trxOnly = [...new Set(all.filter((edge) => edge.fees).flatMap((edge) => [edge.from, edge.to]))].filter((id) => !positions.has(id));
  const trxOnlyIds = new Set(trxOnly);
  // Place the ones next to already-placed wallets first, so chains of TRX-only wallets resolve.
  let waiting = trxOnly;
  for (let round = 0; round < 4 && waiting.length; round += 1) {
    const next: string[] = [];
    for (const id of waiting) {
      const wallet = view.wallets.get(id);
      if (wallet?.role === 'fee') {
        positions.set(id, { rank: 0, x: 0, y: 0 });
        continue;
      }
      const receivers = all.filter((edge) => edge.from === id && positions.has(edge.to)).map((edge) => positions.get(edge.to)!.rank);
      const senders = all.filter((edge) => edge.to === id && positions.has(edge.from)).map((edge) => positions.get(edge.from)!.rank);
      if (!receivers.length && !senders.length) {
        next.push(id);
        continue;
      }
      const rank = Math.max(0, Math.min(layout.ranks - 1, receivers.length ? Math.min(...receivers) - 1 : Math.max(...senders) + 1));
      const y = (columnBottom.get(rank) ?? top - ROW_HEIGHT) + ROW_HEIGHT;
      columnBottom.set(rank, y);
      positions.set(id, { rank, x: rank * COLUMN_WIDTH, y });
    }
    waiting = next;
  }

  const nodes: GraphNode[] = [];
  for (const [id, position] of positions) {
    const wallet = view.wallets.get(id);
    if (wallet) nodes.push({ wallet, ...position, trxOnly: trxOnlyIds.has(id) && wallet.role !== 'fee' });
  }
  return {
    nodes,
    edges: all.filter((edge) => positions.has(edge.from) && positions.has(edge.to)),
    width: layout.width,
    height: Math.max(0, ...nodes.map((node) => node.y)),
    // TRX is a different unit, so it is left out of the scale.
    maxAmount: Math.max(1, ...all.filter((edge) => edge.token !== 'TRX').map((edge) => Number(edge.amount))),
  };
}
