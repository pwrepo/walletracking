'use client';

import { useMemo, useRef, useState } from 'react';
import { formatAmount, formatTime, shortHash } from '@/lib/format';
import type { Graph, GraphEdge, GraphNode, View } from '@/lib/model';
import type { Role } from '@/lib/types';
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

type Hover = { kind: 'node'; id: string; x: number; y: number } | { kind: 'edge'; id: string; x: number; y: number };

const TIP_WIDTH = 280;

/** Where the tooltip goes: just below and right of the pointer, kept inside the frame. */
function tipAt(x: number, y: number, frameWidth: number): { x: number; y: number } {
  return { x: Math.max(0, Math.min(x + 14, frameWidth - TIP_WIDTH - 16)), y: y + 16 };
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

function NodeMark({ node, mine }: { node: GraphNode; mine: boolean }) {
  const { wallet } = node;
  const className = [styles.mark, wallet.holding ? styles.markHolding : '', mine ? styles.markMine : ''].join(' ');
  if (wallet.role === 'service') return <rect x={-5} y={-5} width={10} height={10} rx={2} className={className} />;
  if (wallet.role === 'fee') return <rect x={-5} y={-5} width={10} height={10} rx={1} transform="rotate(45)" className={className} />;
  return <circle r={wallet.holding ? 7 : 5} className={className} />;
}

export default function FlowGraph({
  graph,
  view,
  selected,
  onSelect,
}: {
  graph: Graph;
  view: View;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [showTrx, setShowTrx] = useState(false);
  const [hover, setHover] = useState<Hover | null>(null);
  const frame = useRef<HTMLDivElement>(null);

  const nodes = useMemo(() => graph.nodes.filter((node) => showTrx || !node.trxOnly), [graph, showTrx]);
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.wallet.id, node])), [graph]);
  const edges = useMemo(
    () =>
      graph.edges
        .filter((edge) => showTrx || edge.token !== 'TRX')
        // Thin lines over thick ones, and my funds on top, so nothing is buried.
        .sort((a, b) => Number(a.mine) - Number(b.mine) || Number(b.amount) - Number(a.amount)),
    [graph, showTrx],
  );

  const width = graph.width + PAD.left + PAD.right;
  const height = Math.max(...nodes.map((node) => node.y), 0) + PAD.top + PAD.bottom;
  const focusId = hover?.kind === 'node' ? hover.id : selected;
  const lit = (edge: GraphEdge) => !focusId || edge.from === focusId || edge.to === focusId;
  const neighbours = useMemo(() => {
    if (!focusId) return null;
    const ids = new Set([focusId]);
    for (const edge of edges) {
      if (edge.from === focusId) ids.add(edge.to);
      if (edge.to === focusId) ids.add(edge.from);
    }
    return ids;
  }, [edges, focusId]);

  function place(event: React.PointerEvent, kind: Hover['kind'], id: string) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    setHover({ kind, id, ...tipAt(event.clientX - box.left, event.clientY - box.top, box.width) });
  }

  function placeAtNode(node: GraphNode) {
    const scroll = frame.current?.querySelector(`.${styles.scroll}`)?.scrollLeft ?? 0;
    const width = frame.current?.clientWidth ?? TIP_WIDTH * 2;
    setHover({ kind: 'node', id: node.wallet.id, ...tipAt(node.x + PAD.left - scroll, node.y + PAD.top, width) });
  }

  const hoverNode = hover?.kind === 'node' ? byId.get(hover.id) : undefined;
  const hoverEdge = hover?.kind === 'edge' ? graph.edges.find((edge) => edge.id === hover.id) : undefined;
  const selectedWallet = selected ? view.wallets.get(selected) : undefined;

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
        </ul>
        <label className={styles.toggle}>
          <input type="checkbox" checked={showTrx} onChange={(event) => setShowTrx(event.target.checked)} />
          Show TRX links (fee top-ups)
        </label>
      </div>
      <p className={styles.hint}>Money moves left to right. Line width shows the amount. Select a wallet for its transfers.</p>

      <div className={styles.frame} ref={frame}>
        <div className={styles.scroll}>
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Flow of funds between wallets">
            <g fill="none">
              {edges.map((edge) => {
                const from = byId.get(edge.from)!;
                const to = byId.get(edge.to)!;
                const d = edgePath(from, to);
                const tone = edge.token === 'TRX' ? styles.edgeTrx : edge.mine ? styles.edgeMine : edge.token === 'USDD' ? styles.edgeUsdd : styles.edgeFlow;
                return (
                  <g key={edge.id} className={lit(edge) ? (focusId ? styles.edgeLit : undefined) : styles.edgeDim}>
                    <path d={d} className={tone} strokeWidth={edgeWidth(edge, graph.maxAmount)} />
                    <path
                      d={d}
                      className={styles.edgeHit}
                      onPointerMove={(event) => place(event, 'edge', edge.id)}
                      onPointerLeave={() => setHover(null)}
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
              return (
                <g
                  key={wallet.id}
                  transform={`translate(${node.x + PAD.left},${node.y + PAD.top})`}
                  className={[styles.node, dim ? styles.nodeDim : '', selected === wallet.id ? styles.nodeSelected : ''].join(' ')}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === wallet.id}
                  aria-label={`${wallet.name}. ${ROLE_TEXT[wallet.role]}.${balance ? ` Holds ${balance}.` : ''}`}
                  onClick={() => onSelect(selected === wallet.id ? null : wallet.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(selected === wallet.id ? null : wallet.id);
                    }
                  }}
                  onPointerMove={(event) => place(event, 'node', wallet.id)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => placeAtNode(node)}
                  onBlur={() => setHover(null)}
                >
                  <rect x={-12} y={-14} width={198} height={28} rx={6} className={styles.nodeHit} />
                  <NodeMark node={node} mine={Boolean(wallet.mine)} />
                  <text x={13} y={balance ? -2 : 4} className={strong ? styles.labelStrong : styles.label}>
                    {name}
                  </text>
                  {balance && (
                    <text x={13} y={11} className={styles.labelValue}>
                      {balance}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {hover && (hoverNode || hoverEdge) && (
          <div className={styles.tooltip} style={{ left: hover.x, top: hover.y, width: TIP_WIDTH }} role="tooltip">
            {hoverNode && (
              <>
                <p className={styles.tipLead}>{hoverNode.wallet.name}</p>
                {hoverNode.wallet.balance && (
                  <p className={styles.tipValue}>
                    {formatAmount(hoverNode.wallet.balance.usdt, 'full')} USDT
                    <span> · {formatAmount(hoverNode.wallet.balance.trx)} TRX</span>
                  </p>
                )}
                <p className={styles.tipMeta}>{ROLE_TEXT[hoverNode.wallet.role]}</p>
                {hoverNode.wallet.address && <p className={styles.tipMono}>{hoverNode.wallet.address}</p>}
                {hoverNode.wallet.note && <p className={styles.tipMeta}>{hoverNode.wallet.note}</p>}
              </>
            )}
            {hoverEdge && (
              <>
                <p className={styles.tipValue}>
                  {formatAmount(hoverEdge.amount, hoverEdge.token === 'TRX' ? 'full' : 2)} {hoverEdge.token}
                </p>
                <p className={styles.tipLead}>
                  {view.wallets.get(hoverEdge.from)?.name} → {view.wallets.get(hoverEdge.to)?.name}
                </p>
                <p className={styles.tipMeta}>
                  {hoverEdge.firstTime === hoverEdge.lastTime
                    ? formatTime(hoverEdge.firstTime)
                    : `${formatTime(hoverEdge.firstTime)} to ${formatTime(hoverEdge.lastTime)}`}
                </p>
                <p className={styles.tipMeta}>
                  {hoverEdge.count > 1 ? `${hoverEdge.count} transfers` : hoverEdge.transfers[0].hash ? `Tx ${shortHash(hoverEdge.transfers[0].hash)}` : 'Transaction not recorded'}
                  {hoverEdge.mine ? ' · path of my funds' : ''}
                  {hoverEdge.discovered ? ' · not in the saved trace' : ''}
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {selectedWallet ? (
        <WalletDetails wallet={selectedWallet} view={view} onClose={() => onSelect(null)} />
      ) : (
        <p className={styles.hint}>
          {nodes.length} wallets and {edges.length} flows shown. One-time FixedFloat deposit addresses are folded into the FixedFloat node. Each order is on the
          FixedFloat graph.
        </p>
      )}
    </div>
  );
}
