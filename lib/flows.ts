/**
 * What moved along the lines that meet one wallet in the flow graph. These are the figures
 * the graph shows when a wallet is pointed at or selected, so they have to agree with the
 * table of transfers under the graph.
 *
 * Pure and browser-safe.
 */
import { formatAmount, fromRaw, toRaw } from './format';
import type { Graph, GraphEdge, View } from './model';
import type { Token } from './types';

const TOKENS: Token[] = ['USDT', 'USDD', 'TRX'];
/** Amounts are added and compared at the finest precision any of the tokens uses. */
const PLACES = 18;

/** One line of the graph, seen from the wallet at one of its ends. */
export interface Flow {
  edge: GraphEdge;
  /** The wallet at the other end. */
  other: string;
  /** A transfer behind the line has a rounded or inferred amount. */
  approx: boolean;
}

export interface FlowTotal {
  token: Token;
  amount: string;
  /** On-chain transfers added up. Zero when the number is not known. */
  count: number;
  approx: boolean;
}

export interface WalletFlows {
  /** Lines into the wallet: USDT, then USDD, then TRX, largest first. */
  in: Flow[];
  out: Flow[];
  totalIn: FlowTotal[];
  totalOut: FlowTotal[];
  /**
   * Money the table under the graph lists for this wallet that no line carries: a transfer
   * left out of the graph, such as a return against the direction of the flow.
   */
  notDrawnIn: FlowTotal[];
  notDrawnOut: FlowTotal[];
}

export function isApprox(edge: GraphEdge): boolean {
  return edge.transfers.some((transfer) => transfer.approx);
}

function bySize(a: Flow, b: Flow): number {
  const token = TOKENS.indexOf(a.edge.token) - TOKENS.indexOf(b.edge.token);
  if (token) return token;
  const size = toRaw(b.edge.amount, PLACES) - toRaw(a.edge.amount, PLACES);
  if (size) return size > 0n ? 1 : -1;
  return a.edge.firstTime.localeCompare(b.edge.firstTime) || a.other.localeCompare(b.other);
}

/** Adds lines up by token: USDT, then USDD, then TRX. */
export function flowTotals(flows: Flow[]): FlowTotal[] {
  return TOKENS.flatMap((token) => {
    const ofToken = flows.filter((flow) => flow.edge.token === token);
    if (!ofToken.length) return [];
    return [
      {
        token,
        amount: fromRaw(
          ofToken.reduce((total, flow) => total + toRaw(flow.edge.amount, PLACES), 0n),
          PLACES,
        ),
        count: ofToken.reduce((total, flow) => total + flow.edge.count, 0),
        approx: ofToken.some((flow) => flow.approx),
      },
    ];
  });
}

/** The lines in and out of every wallet in the graph, keyed by wallet id. */
export function buildFlows(view: View, graph: Graph): Map<string, WalletFlows> {
  const flows = new Map<string, WalletFlows>();
  for (const node of graph.nodes) flows.set(node.wallet.id, { in: [], out: [], totalIn: [], totalOut: [], notDrawnIn: [], notDrawnOut: [] });
  for (const edge of graph.edges) {
    const approx = isApprox(edge);
    flows.get(edge.from)?.out.push({ edge, other: edge.to, approx });
    flows.get(edge.to)?.in.push({ edge, other: edge.from, approx });
  }

  // What the table under the graph adds up to, by wallet, direction and token. It lists single
  // transfers where the graph draws one summed line, and transfers the graph leaves out.
  const listed = new Map<string, { amount: bigint; count: number }>();
  const list = (key: string, amount: string, count: number) => {
    const entry = listed.get(key) ?? { amount: 0n, count: 0 };
    listed.set(key, { amount: entry.amount + toRaw(amount, PLACES), count: entry.count + count });
  };
  for (const transfer of view.transfers) {
    if (transfer.show === 'graph' || transfer.from === transfer.to) continue;
    list(`${transfer.from}>out>${transfer.token}`, transfer.amount, transfer.count ?? 1);
    list(`${transfer.to}>in>${transfer.token}`, transfer.amount, transfer.count ?? 1);
  }
  const notDrawn = (id: string, direction: 'in' | 'out', drawn: FlowTotal[]): FlowTotal[] =>
    TOKENS.flatMap((token) => {
      const inTable = listed.get(`${id}>${direction}>${token}`);
      if (!inTable) return [];
      const onLines = drawn.find((total) => total.token === token);
      const extra = inTable.amount - (onLines ? toRaw(onLines.amount, PLACES) : 0n);
      if (extra <= 0n) return [];
      return [{ token, amount: fromRaw(extra, PLACES), count: Math.max(0, inTable.count - (onLines?.count ?? 0)), approx: false }];
    });

  for (const [id, wallet] of flows) {
    wallet.in.sort(bySize);
    wallet.out.sort(bySize);
    wallet.totalIn = flowTotals(wallet.in);
    wallet.totalOut = flowTotals(wallet.out);
    wallet.notDrawnIn = notDrawn(id, 'in', wallet.totalIn);
    wallet.notDrawnOut = notDrawn(id, 'out', wallet.totalOut);
  }
  return flows;
}

/** "about 172,159.21 USDT": every digit the trace has, marked where the trace itself only has a rounded figure. */
export function exactAmount(amount: string, token: Token, approx = false): string {
  return `${approx ? 'about ' : ''}${formatAmount(amount, 'full')} ${token}`;
}
