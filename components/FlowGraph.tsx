'use client';

import { useMemo, useRef, useState } from 'react';
import { buildFlows, exactAmount, flowTotals, isApprox } from '@/lib/flows';
import type { Flow, FlowTotal, WalletFlows } from '@/lib/flows';
import { formatAmount, formatTime, shortHash } from '@/lib/format';
import type { Graph, GraphEdge, GraphNode, View } from '@/lib/model';
import type { Role } from '@/lib/types';
import LineDetails from './LineDetails';
import WalletDetails from './WalletDetails';
import styles from './trace.module.css';

const PAD = { left: 56, top: 26, right: 214, bottom: 26 };
const LABEL_CHARS = 29;

const ROLE_TEXT: Record<Role, string> = {
  victim: 'Drained wallet',
  source: 'Sender, owner unknown',
  collector: 'Collector',
  pool: 'Pool',
  relay: 'Pass-through or holding wallet',
  service: 'Exchange or other service',
  fee: 'Fee wallet',
  unlabeled: 'Found by the last check, not yet labeled',
};

interface Hover {
  kind: 'node' | 'edge';
  id: string;
  left: number;
  /** Set when the tooltip hangs below the pointer. */
  top?: number;
  /** Set when it sits above the pointer, measured from the bottom of the frame. */
  bottom?: number;
  width: number;
}

const TIP_WIDTH = 400;
/** Lines listed per direction in a tooltip. A wallet with more gets the rest added up. */
const TIP_ROWS = 8;

/**
 * Where the tooltip goes: beside the pointer and inside the frame. In the lower part of the
 * window it sits above the pointer, so a long list of lines is not cut off at the bottom.
 */
function tipAt(x: number, y: number, frame: DOMRect): Pick<Hover, 'left' | 'top' | 'bottom' | 'width'> {
  const width = Math.min(TIP_WIDTH, frame.width - 8);
  const left = Math.max(0, Math.min(x + 14, frame.width - width - 4));
  const low = frame.top + y > window.innerHeight * 0.55;
  return low ? { left, width, bottom: frame.height - y + 14 } : { left, width, top: y + 16 };
}

/** The widest an amount under a wallet's name may be before it reaches the next column. */
const MOVED_WIDTH = 184;

/** Narrows an amount that would run into the next column. Fonts differ, so it is measured as drawn. */
function fit(text: SVGTextElement | null) {
  if (!text || text.getComputedTextLength() <= MOVED_WIDTH) return;
  text.setAttribute('textLength', String(MOVED_WIDTH));
  text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
}

function clip(text: string): string {
  return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 1)}…` : text;
}

function edgeWidth(edge: GraphEdge, max: number): number {
  if (edge.token === 'TRX') return 1;
  return 1.25 + 8.75 * Math.sqrt(Number(edge.amount) / max);
}

function edgePath(from: GraphNode, to: GraphNode): string {
  const x1 = from.x + PAD.left;
  const y1 = from.y + PAD.top;
  const x2 = to.x + PAD.left;
  const y2 = to.y + PAD.top;
  if (x2 > x1) {
    const bend = (x2 - x1) / 2;
    return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
  }
  // Same column or pointing left: bow out to the side so the line stays visible.
  const bow = Math.min(PAD.left - 8, 24 + Math.abs(y2 - y1) / 16);
  return `M${x1},${y1} C${x1 - bow},${y1} ${x2 - bow},${y2} ${x2},${y2}`;
}

function edgeTone(edge: GraphEdge): string {
  return edge.token === 'TRX' ? styles.edgeTrx : edge.mine ? styles.edgeMine : edge.token === 'USDD' ? styles.edgeUsdd : styles.edgeFlow;
}

/** A name with a shortened address ("Collector TXKqAy…wpg6") may wrap at its spaces, never inside the address. */
function unbroken(name: string | undefined): string {
  return (name ?? '').replace(/…/g, '…\u2060');
}

function transfersText(count: number): string {
  return `${count} ${count === 1 ? 'transfer' : 'transfers'}`;
}

function NodeMark({ node, mine }: { node: GraphNode; mine: boolean }) {
  const { wallet } = node;
  const className = [styles.mark, wallet.holding ? styles.markHolding : '', mine ? styles.markMine : ''].join(' ');
  if (wallet.role === 'service') return <rect x={-5} y={-5} width={10} height={10} rx={2} className={className} />;
  if (wallet.role === 'fee') return <rect x={-5} y={-5} width={10} height={10} rx={1} transform="rotate(45)" className={className} />;
  return <circle r={wallet.holding ? 7 : 5} className={className} />;
}

/** A colour key in front of a tooltip row, matching the line it stands for. */
function Swatch({ edge }: { edge: GraphEdge }) {
  const tone = edge.token === 'TRX' ? styles.swatchTrx : edge.mine ? styles.swatchMine : edge.token === 'USDD' ? styles.swatchUsdd : styles.swatchFlow;
  return <span className={`${styles.swatch} ${tone}`} aria-hidden="true" />;
}

function totalsText(totals: FlowTotal[]) {
  return totals.map((total) => <span key={total.token}>{exactAmount(total.amount, total.token, total.approx)}</span>);
}

/** One direction of a wallet's tooltip: every line with its exact amount, then what no line shows. */
function TipSection({ title, rows, totals, notDrawn, view }: { title: 'In' | 'Out'; rows: Flow[]; totals: FlowTotal[]; notDrawn: FlowTotal[]; view: View }) {
  if (!rows.length && !notDrawn.length) return null;
  const shown = rows.slice(0, TIP_ROWS);
  const rest = rows.slice(TIP_ROWS);
  return (
    <>
      <div className={`${styles.tipRow} ${styles.tipHead}`}>
        <div>{title}</div>
        <div className={styles.tipAmount}>{totalsText(totals)}</div>
      </div>
      {shown.map((flow) => (
        <div key={flow.edge.id} className={styles.tipRow}>
          <div className={styles.tipName}>
            <Swatch edge={flow.edge} />
            {unbroken(view.wallets.get(flow.other)?.name)}
            {(flow.edge.count > 1 || flow.edge.discovered) && (
              <span>{[flow.edge.count > 1 ? transfersText(flow.edge.count) : '', flow.edge.discovered ? 'new, not in the saved trace' : ''].filter(Boolean).join(' · ')}</span>
            )}
          </div>
          <div className={styles.tipAmount}>{exactAmount(flow.edge.amount, flow.edge.token, flow.approx)}</div>
        </div>
      ))}
      {rest.length > 0 && (
        <div className={styles.tipRow}>
          <div className={styles.tipName}>
            <span>and {rest.length} more</span>
          </div>
          <div className={styles.tipAmount}>{totalsText(flowTotals(rest))}</div>
        </div>
      )}
      {notDrawn.map((extra) => (
        <div key={extra.token} className={styles.tipExtra}>
          Also {title === 'In' ? 'received' : 'sent'} {exactAmount(extra.amount, extra.token)}
          {extra.count > 0 ? ` in ${transfersText(extra.count)}` : ''} not drawn as a line. Select the wallet to see it in the table.
        </div>
      ))}
    </>
  );
}

function WalletTip({ node, flows, view }: { node: GraphNode; flows: WalletFlows | undefined; view: View }) {
  const { wallet } = node;
  const hasFlows = flows && flows.in.length + flows.out.length + flows.notDrawnIn.length + flows.notDrawnOut.length > 0;
  return (
    <>
      <p className={styles.tipLead}>{wallet.name}</p>
      {wallet.balance && (
        <p className={styles.tipValue}>
          <span>Holds </span>
          {formatAmount(wallet.balance.usdt, 'full')} USDT
          <span> · {formatAmount(wallet.balance.trx)} TRX</span>
        </p>
      )}
      <p className={styles.tipMeta}>{ROLE_TEXT[wallet.role]}</p>
      {wallet.address && <p className={styles.tipMono}>{wallet.address}</p>}
      {wallet.note && <p className={styles.tipMeta}>{wallet.note}</p>}
      {hasFlows && (
        <div className={styles.tipFlows}>
          <TipSection title="In" rows={flows.in} totals={flows.totalIn} notDrawn={flows.notDrawnIn} view={view} />
          <TipSection title="Out" rows={flows.out} totals={flows.totalOut} notDrawn={flows.notDrawnOut} view={view} />
        </div>
      )}
    </>
  );
}

function LineTip({ edge, view }: { edge: GraphEdge; view: View }) {
  const rows = edge.transfers.length > 1 ? edge.transfers : [];
  const shown = rows.slice(0, TIP_ROWS);
  const single = edge.transfers[0];
  return (
    <>
      <p className={styles.tipValue}>{exactAmount(edge.amount, edge.token, isApprox(edge))}</p>
      <p className={styles.tipLead}>
        {view.wallets.get(edge.from)?.name} → {view.wallets.get(edge.to)?.name}
      </p>
      <p className={styles.tipMeta}>{edge.firstTime === edge.lastTime ? formatTime(edge.firstTime) : `${formatTime(edge.firstTime)} to ${formatTime(edge.lastTime)}`}</p>
      <p className={styles.tipMeta}>
        {edge.count > 1 ? `${transfersText(edge.count)} added together` : single.hash ? `Tx ${shortHash(single.hash)}` : 'Transaction not recorded'}
        {edge.mine ? ' · path of my funds' : ''}
        {edge.discovered ? ' · not in the saved trace' : ''}
      </p>
      {rows.length > 0 && (
        <div className={styles.tipFlows}>
          {shown.map((transfer) => (
            <div key={transfer.id} className={styles.tipRow}>
              <div className={styles.tipTime}>
                {formatTime(transfer.time).replace(' UTC', '')}
                {transfer.count ? ` · ${transfersText(transfer.count)}` : ''}
              </div>
              <div className={styles.tipAmount}>{exactAmount(transfer.amount, transfer.token, transfer.approx)}</div>
            </div>
          ))}
          {rows.length > shown.length && <div className={styles.tipExtra}>and {rows.length - shown.length} more. Select the line to list them all.</div>}
        </div>
      )}
    </>
  );
}

export default function FlowGraph({
  graph,
  view,
  selected,
  onSelect,
}: {
  graph: Graph;
  view: View;
  /** The id of the selected wallet, or of the selected line. */
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [showTrx, setShowTrx] = useState(false);
  const [hover, setHover] = useState<Hover | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  const nodes = useMemo(() => graph.nodes.filter((node) => showTrx || !node.trxOnly), [graph, showTrx]);
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.wallet.id, node])), [graph]);
  const edgeById = useMemo(() => new Map(graph.edges.map((edge) => [edge.id, edge])), [graph]);
  const flows = useMemo(() => buildFlows(view, graph), [view, graph]);
  const edges = useMemo(
    () =>
      graph.edges
        .filter((edge) => showTrx || !edge.fees)
        // Thin lines over thick ones, and my funds on top, so nothing is buried.
        .sort((a, b) => Number(a.mine) - Number(b.mine) || Number(b.amount) - Number(a.amount)),
    [graph, showTrx],
  );

  const width = graph.width + PAD.left + PAD.right;
  const height = Math.max(...nodes.map((node) => node.y), 0) + PAD.top + PAD.bottom;

  // A line id never equals a wallet id, so one value can hold either selection.
  const chosenEdge = selected ? edgeById.get(selected) : undefined;
  const selectedEdge = chosenEdge && (showTrx || !chosenEdge.fees) ? chosenEdge : undefined;
  const selectedWallet = selected && !chosenEdge ? view.wallets.get(selected) : undefined;

  // What is lit: the wallet under the pointer, else the selected wallet or line.
  const focusId = hover?.kind === 'node' ? hover.id : selectedWallet ? selectedWallet.id : null;
  const focusEdge = hover?.kind === 'node' ? undefined : selectedEdge;
  const focused = Boolean(focusId || focusEdge);
  const lit = (edge: GraphEdge) => (focusId ? edge.from === focusId || edge.to === focusId : focusEdge ? edge.id === focusEdge.id : true);

  const neighbours = useMemo(() => {
    if (focusEdge) return new Set([focusEdge.from, focusEdge.to]);
    if (!focusId) return null;
    const ids = new Set([focusId]);
    for (const edge of edges) {
      if (edge.from === focusId) ids.add(edge.to);
      if (edge.to === focusId) ids.add(edge.from);
    }
    return ids;
  }, [edges, focusId, focusEdge]);

  // The exact amount on every lit line, written under the wallet at its far end:
  // "sent" under a wallet that paid the wallet in focus, "received" under one it paid.
  const moved = useMemo(() => {
    const said = new Map<string, string[]>();
    const add = (id: string, words: string) => said.set(id, [...(said.get(id) ?? []), words]);
    // Largest first, so that is the one shown when two wallets are joined by more than one line.
    for (const edge of [...edges].sort((a, b) => Number(a.token === 'TRX') - Number(b.token === 'TRX') || Number(b.amount) - Number(a.amount))) {
      const amount = exactAmount(edge.amount, edge.token, isApprox(edge));
      if (focusEdge ? edge.id === focusEdge.id : edge.to === focusId) add(edge.from, `sent ${amount}`);
      if (focusEdge ? edge.id === focusEdge.id : edge.from === focusId) add(edge.to, `received ${amount}`);
    }
    return new Map([...said].map(([id, words]) => [id, words.length > 1 ? `${words[0]} + ${words.length - 1} more` : words[0]]));
  }, [edges, focusId, focusEdge]);

  function place(event: React.PointerEvent, kind: Hover['kind'], id: string) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    setHover({ kind, id, ...tipAt(event.clientX - box.left, event.clientY - box.top, box) });
  }

  function placeAtNode(node: GraphNode) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    const scroll = frame.current?.querySelector(`.${styles.scroll}`)?.scrollLeft ?? 0;
    setHover({ kind: 'node', id: node.wallet.id, ...tipAt(node.x + PAD.left - scroll, node.y + PAD.top, box) });
  }

  function toggle(id: string) {
    onSelect(selected === id ? null : id);
  }

  const hoverNode = hover?.kind === 'node' ? byId.get(hover.id) : undefined;
  const hoverEdge = hover?.kind === 'edge' ? edgeById.get(hover.id) : undefined;

  return (
    <div>
      <div className={styles.toolbar}>
        <ul className={styles.legend} aria-label="Legend">
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="6" className={`${styles.mark} ${styles.markHolding}`} />
            </svg>
            Holds USDT now
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="5" className={styles.mark} />
            </svg>
            Wallet
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <rect x="3" y="3" width="10" height="10" rx="2" className={styles.mark} />
            </svg>
            Exchange or service
          </li>
          <li>
            <svg width="22" height="16" aria-hidden="true">
              <line x1="1" y1="8" x2="21" y2="8" className={styles.keyMine} />
            </svg>
            Path of my funds
          </li>
          <li>
            <svg width="22" height="16" aria-hidden="true">
              <line x1="1" y1="8" x2="21" y2="8" className={styles.keyFlow} />
            </svg>
            Other USDT
          </li>
          <li>
            <svg width="22" height="16" aria-hidden="true">
              <line x1="1" y1="8" x2="21" y2="8" className={styles.keyUsdd} />
            </svg>
            USDD
          </li>
          <li>
            <svg width="22" height="16" aria-hidden="true">
              <line x1="1" y1="8" x2="21" y2="8" className={styles.keyTrx} />
            </svg>
            TRX
          </li>
        </ul>
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={showTrx}
            onChange={(event) => {
              setShowTrx(event.target.checked);
              // A selected fee line is no longer drawn once those links are switched off.
              if (!event.target.checked && chosenEdge?.fees) onSelect(null);
            }}
          />
          Show TRX sent for fees (top-ups)
        </label>
      </div>
      <p className={styles.hint}>
        Money moves left to right. Line width shows the amount. Point at a wallet or a line for the exact amounts. Select one to keep them on the graph and list its
        transfers below.
      </p>

      <div className={styles.frame} ref={frame}>
        <div className={styles.scroll}>
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Flow of funds between wallets">
            <g fill="none">
              {edges.map((edge) => {
                const from = byId.get(edge.from)!;
                const to = byId.get(edge.to)!;
                const d = edgePath(from, to);
                const state = lit(edge) ? (focused ? styles.edgeLit : undefined) : styles.edgeDim;
                return (
                  <g key={edge.id} className={[state, selectedEdge?.id === edge.id && styles.edgeSelected].filter(Boolean).join(' ') || undefined}>
                    <path d={d} className={edgeTone(edge)} strokeWidth={edgeWidth(edge, graph.maxAmount)} />
                    <path
                      d={d}
                      className={styles.edgeHit}
                      onPointerMove={(event) => place(event, 'edge', edge.id)}
                      onPointerLeave={() => setHover(null)}
                      onClick={() => toggle(edge.id)}
                    />
                  </g>
                );
              })}
            </g>
            {edges
              .filter((edge) => edge.discovered)
              .map((edge) => {
                const from = byId.get(edge.from)!;
                const to = byId.get(edge.to)!;
                return (
                  <text key={edge.id} x={(from.x + to.x) / 2 + PAD.left} y={(from.y + to.y) / 2 + PAD.top - 6} textAnchor="middle" className={styles.newTag}>
                    new
                  </text>
                );
              })}
            {nodes.map((node) => {
              const { wallet } = node;
              const name = clip(wallet.name);
              const balance = wallet.holding ? `${formatAmount(wallet.balance!.usdt)} USDT` : '';
              const strong = wallet.holding || wallet.mine || wallet.role === 'pool' || wallet.role === 'fee' || wallet.role === 'service';
              const dim = neighbours && !neighbours.has(wallet.id);
              // While another wallet or a line is in focus, the second line says what moved between the two.
              const amount = focused ? moved.get(wallet.id) : undefined;
              const second = amount ?? balance;
              return (
                <g
                  key={wallet.id}
                  transform={`translate(${node.x + PAD.left},${node.y + PAD.top})`}
                  className={[styles.node, dim ? styles.nodeDim : '', selected === wallet.id ? styles.nodeSelected : ''].join(' ')}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === wallet.id}
                  aria-label={`${wallet.name}. ${ROLE_TEXT[wallet.role]}.${balance ? ` Holds ${balance}.` : ''}`}
                  onClick={() => toggle(wallet.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      toggle(wallet.id);
                    }
                  }}
                  onPointerMove={(event) => place(event, 'node', wallet.id)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => placeAtNode(node)}
                  onBlur={() => setHover(null)}
                >
                  <rect x={-12} y={-14} width={198} height={28} rx={6} className={styles.nodeHit} />
                  <NodeMark node={node} mine={Boolean(wallet.mine)} />
                  <text x={13} y={second ? -2 : 4} className={strong ? styles.labelStrong : styles.label}>
                    {name}
                  </text>
                  {second && (
                    <text key={second} ref={amount ? fit : undefined} x={13} y={11} className={amount ? styles.labelMoved : styles.labelValue}>
                      {second}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {hover && (hoverNode || hoverEdge) && (
          <div className={styles.tooltip} style={{ left: hover.left, top: hover.top, bottom: hover.bottom, width: hover.width }} role="tooltip">
            {hoverNode && <WalletTip node={hoverNode} flows={flows.get(hoverNode.wallet.id)} view={view} />}
            {hoverEdge && <LineTip edge={hoverEdge} view={view} />}
          </div>
        )}
      </div>

      {selectedWallet ? (
        <WalletDetails wallet={selectedWallet} view={view} onClose={() => onSelect(null)} />
      ) : selectedEdge ? (
        <LineDetails edge={selectedEdge} view={view} onClose={() => onSelect(null)} onSelect={onSelect} />
      ) : (
        <p className={styles.hint}>
          {nodes.length} wallets and {edges.length} flows shown. One-time FixedFloat deposit addresses are folded into the FixedFloat node. Each order is on the
          FixedFloat graph.
        </p>
      )}
    </div>
  );
}
