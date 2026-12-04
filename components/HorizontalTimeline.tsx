'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addressUrl, formatAmount, formatTime, txUrl } from '@/lib/format';
import { TAG_TEXT } from '@/lib/labels';
import type { View } from '@/lib/model';
import { AXIS_HEIGHT, clusterMarks, fitScale, layoutTimeline, type TimelineMark } from '@/lib/timeline';
import type { Transfer } from '@/lib/types';
import styles from './trace.module.css';

/** Zoom steps, as multiples of the scale at which the whole trace fits the screen. */
const ZOOMS = [
  { label: 'Whole trace', factor: 1 },
  { label: '2×', factor: 2 },
  { label: '4×', factor: 4 },
  { label: '8×', factor: 8 },
  { label: '16×', factor: 16 },
  { label: '32×', factor: 32 },
];
/** Used until the real width has been measured. */
const FIRST_WIDTH = 1200;

const HIGHLIGHTS: { id: string; label: string; keep: (transfer: Transfer) => boolean }[] = [
  { id: 'all', label: 'Everything', keep: () => true },
  { id: 'mine', label: 'Path of my funds', keep: (t) => t.path === 'mine' },
  { id: 'new', label: 'Not in the saved trace', keep: (t) => Boolean(t.discovered) },
];

const TIP_WIDTH = 280;
/** Space under the rows for the "Last check" label. */
const FOOT = 20;
/** How close the pointer has to be to a mark to pick it. */
const REACH = 18;
const TONE_CLASS = { mine: styles.tlMine, usdd: styles.tlUsdd, usdt: styles.tlUsdt, trx: styles.tlTrx };

interface Tip {
  id: string;
  left: number;
  top: number;
}

export default function HorizontalTimeline({ view }: { view: View }) {
  const [zoom, setZoom] = useState(0);
  const [highlight, setHighlight] = useState('all');
  const [tip, setTip] = useState<Tip | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** The time at the middle of the visible part, so zooming keeps it in place. */
  const centreTime = useRef<number | null>(null);

  const [available, setAvailable] = useState(0);

  // Follow the width of the scrolling area, so "Whole trace" always fits it.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(() => view.transfers.filter((transfer) => transfer.show !== 'graph'), [view]);
  const layout = useMemo(() => {
    const whole = fitScale(rows, available || FIRST_WIDTH, view.checkedAt);
    return layoutTimeline(rows, { pxPerDay: whole * ZOOMS[zoom].factor, until: view.checkedAt });
  }, [rows, zoom, available, view.checkedAt]);
  const byId = useMemo(() => new Map(layout.marks.map((mark) => [mark.transfer.id, mark])), [layout]);
  const keep = HIGHLIGHTS.find((item) => item.id === highlight)!.keep;
  const name = (id: string) => view.wallets.get(id)?.name ?? id;

  // One short label per burst where a single name says what happened.
  const labels = useMemo(() => {
    const found: { x: number; y: number; text: string }[] = [];
    for (const row of layout.rows) {
      let lastEnd = -Infinity;
      let lastText = '';
      for (const cluster of clusterMarks(layout.marks.filter((mark) => mark.row === row.id))) {
        let text = '';
        if (row.id === 'sweeps') {
          const pools = new Set(cluster.map((mark) => view.wallets.get(mark.transfer.to)?.label));
          text = pools.size === 1 ? ([...pools][0] ?? '') : '';
        } else if (row.id === 'fixedfloat') {
          text = cluster.length === 1 ? '1 order' : `${cluster.length} orders`;
        } else if (row.id === 'drains' && cluster.some((mark) => view.wallets.get(mark.transfer.from)?.mine)) {
          text = 'My wallet';
        }
        if (!text || text === lastText) continue;
        const x = (Math.min(...cluster.map((mark) => mark.x)) + Math.max(...cluster.map((mark) => mark.x))) / 2;
        const half = text.length * 3.3 + 4;
        if (x - half < lastEnd) continue; // would run into the label before it
        found.push({ x: Math.max(half, Math.min(layout.width - half, x)), y: Math.min(...cluster.map((mark) => mark.y - mark.r)) - 6, text });
        lastEnd = x + half;
        lastText = text;
      }
    }
    return found;
  }, [layout, view]);

  // After a zoom, scroll so the same moment stays in the middle.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || centreTime.current === null || layout.end === layout.start) return;
    const x = ((centreTime.current - layout.start) / (layout.end - layout.start)) * layout.width;
    box.scrollLeft = Math.max(0, x - box.clientWidth / 2);
  }, [layout.width, layout.start, layout.end]);

  function rememberCentre() {
    const box = scroller.current;
    if (!box || layout.width === 0) return;
    centreTime.current = layout.start + ((box.scrollLeft + box.clientWidth / 2) / layout.width) * (layout.end - layout.start);
  }

  /** Tooltip position for a mark, in the frame's coordinates and kept inside it. */
  function tipFor(mark: TimelineMark): Tip | null {
    const outer = frame.current?.getBoundingClientRect();
    const inner = scroller.current?.getBoundingClientRect();
    if (!outer || !inner || !scroller.current) return null;
    const x = inner.left - outer.left + mark.x - scroller.current.scrollLeft;
    return { id: mark.transfer.id, left: Math.max(0, Math.min(x + 14, outer.width - TIP_WIDTH - 8)), top: mark.y + mark.r + 10 };
  }

  /** The pointer only has to be near a mark, not exactly on it. */
  function nearest(event: React.PointerEvent | React.MouseEvent): TimelineMark | null {
    const box = scroller.current;
    if (!box) return null;
    const rect = box.getBoundingClientRect();
    const x = event.clientX - rect.left + box.scrollLeft;
    const y = event.clientY - rect.top;
    let best: TimelineMark | null = null;
    let bestDistance = REACH;
    for (const mark of layout.marks) {
      const distance = Math.hypot(mark.x - x, mark.y - y) - mark.r;
      if (distance < bestDistance) {
        best = mark;
        bestDistance = distance;
      }
    }
    return best;
  }

  const tipMark = tip ? byId.get(tip.id) : undefined;
  const chosen = selected ? byId.get(selected)?.transfer : undefined;
  const checkedX = layout.end > layout.start ? ((Date.parse(view.checkedAt) - layout.start) / (layout.end - layout.start)) * layout.width : 0;

  if (rows.length === 0) return <p>No movements recorded yet.</p>;

  return (
    <div>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <label>
            Highlight{' '}
            <select value={highlight} onChange={(event) => setHighlight(event.target.value)}>
              {HIGHLIGHTS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Zoom{' '}
            <select value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
              {ZOOMS.map((item, i) => (
                <option key={item.label} value={i}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ul className={styles.legend} aria-label="Legend">
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="5" className={styles.tlMine} />
            </svg>
            My funds
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="5" className={styles.tlUsdt} />
            </svg>
            Other USDT
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="5" className={styles.tlUsdd} />
            </svg>
            USDD
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="4" className={styles.tlTrx} />
            </svg>
            TRX
          </li>
          {view.discovered.length > 0 && (
            <li>
              <svg width="16" height="16" aria-hidden="true">
                <circle cx="8" cy="8" r="5" className={`${styles.tlUsdt} ${styles.tlNew}`} />
              </svg>
              Not in the saved trace
            </li>
          )}
        </ul>
      </div>
      <p className={styles.hint}>
        Time runs left to right, in UTC. Each dot is one movement and a larger dot is a larger amount. Movements seconds apart fan out above and below their row.
        Select a dot for its details.
      </p>

      <div className={styles.tlFrame} ref={frame}>
        <div className={styles.tlRowLabels} style={{ height: layout.height + FOOT }} aria-hidden="true">
          {layout.rows.map((row) => (
            <div key={row.id} className={styles.tlRowLabel} style={{ top: row.top, height: row.height }}>
              {row.label}
              <span>
                {row.count} {row.count === 1 ? 'movement' : 'movements'}
              </span>
            </div>
          ))}
        </div>
        <div className={styles.tlScroll} ref={scroller} onScroll={rememberCentre}>
          <svg
            width={layout.width}
            height={layout.height + FOOT}
            role="group"
            aria-label="Movements in time order, left to right"
            onPointerMove={(event) => {
              const mark = nearest(event);
              setTip(mark ? tipFor(mark) : null);
            }}
            onPointerLeave={() => setTip(null)}
            onClick={(event) => {
              const mark = nearest(event);
              setSelected(mark && mark.transfer.id !== selected ? mark.transfer.id : null);
            }}
          >
            {layout.ticks.map((tick) => (
              <g key={`${tick.x}-${tick.label}`}>
                <line x1={tick.x} x2={tick.x} y1={tick.day ? 0 : AXIS_HEIGHT - 6} y2={layout.height} className={tick.day ? styles.tlDayLine : styles.tlHourLine} />
                {tick.x < layout.width - 8 && (
                  <text x={tick.x + 6} y={AXIS_HEIGHT - 10} className={tick.day ? styles.tlDayText : styles.tlHourText}>
                    {tick.label}
                  </text>
                )}
              </g>
            ))}
            {layout.rows.map((row) => (
              <line key={row.id} x1={0} x2={layout.width} y1={row.top} y2={row.top} className={styles.tlRowLine} />
            ))}
            <line x1={checkedX} x2={checkedX} y1={AXIS_HEIGHT} y2={layout.height + FOOT} className={styles.tlChecked} />
            <line x1={0} x2={layout.width} y1={layout.height} y2={layout.height} className={styles.tlRowLine} />
            <text x={Math.max(60, checkedX)} y={layout.height + 14} textAnchor="end" className={styles.tlHourText}>
              Last check
            </text>

            {labels.map((label) => (
              <text key={`${label.x}-${label.y}-${label.text}`} x={label.x} y={label.y} textAnchor="middle" className={styles.tlLabel}>
                {label.text}
              </text>
            ))}

            {layout.marks.map((mark) => {
              const { transfer } = mark;
              const active = tip?.id === transfer.id || selected === transfer.id;
              return (
                <circle
                  key={transfer.id}
                  cx={mark.x}
                  cy={mark.y}
                  r={mark.r}
                  className={[TONE_CLASS[mark.tone], styles.tlMark, keep(transfer) ? '' : styles.tlDim, active ? styles.tlActive : '', transfer.discovered ? styles.tlNew : ''].join(' ')}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === transfer.id}
                  aria-label={`${formatTime(transfer.time)}. ${TAG_TEXT[transfer.tag]}. ${formatAmount(transfer.amount, 'full')} ${transfer.token} from ${name(transfer.from)} to ${name(transfer.to)}.`}
                  onFocus={() => setTip(tipFor(mark))}
                  onBlur={() => setTip(null)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(selected === transfer.id ? null : transfer.id);
                    }
                  }}
                />
              );
            })}
          </svg>
        </div>

        {tip && tipMark && (
          <div className={styles.tooltip} style={{ left: tip.left, top: tip.top, width: TIP_WIDTH }} role="tooltip">
            <p className={styles.tipValue}>
              {tipMark.transfer.approx ? 'about ' : ''}
              {formatAmount(tipMark.transfer.amount, tipMark.transfer.token === 'TRX' ? 'full' : 2)} {tipMark.transfer.token}
            </p>
            <p className={styles.tipLead}>
              {tipMark.transfer.from === tipMark.transfer.to ? `${name(tipMark.transfer.from)} → USDD PSM` : `${name(tipMark.transfer.from)} → ${name(tipMark.transfer.to)}`}
            </p>
            <p className={styles.tipMeta}>{formatTime(tipMark.transfer.time)}</p>
            <p className={styles.tipMeta}>
              {TAG_TEXT[tipMark.transfer.tag]}
              {tipMark.transfer.path === 'mine' ? ' · path of my funds' : ''}
              {tipMark.transfer.discovered ? ' · not in the saved trace' : ''}
            </p>
          </div>
        )}
      </div>

      {chosen ? (
        <section className={styles.details} aria-label="Details of the selected movement">
          <div className={styles.detailsHead}>
            <h2 className={styles.h2}>
              {TAG_TEXT[chosen.tag]}: {chosen.approx ? 'about ' : ''}
              {formatAmount(chosen.amount, 'full')} {chosen.token}
            </h2>
            <button type="button" className={styles.link} onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
          <p>{formatTime(chosen.time)}</p>
          <p>
            From <Party id={chosen.from} view={view} />
            {chosen.from === chosen.to ? ', converted through the USDD PSM' : null}
            {chosen.from !== chosen.to && (
              <>
                {' '}
                to <Party id={chosen.to} view={view} />
              </>
            )}
          </p>
          <p>
            {chosen.hash ? (
              <>
                Transaction{' '}
                <a href={txUrl(chosen.hash)} target="_blank" rel="noreferrer" className={styles.mono}>
                  {chosen.hash}
                </a>
              </>
            ) : chosen.count ? (
              `Sums up ${chosen.count} transfers.`
            ) : (
              'Transaction not recorded.'
            )}
          </p>
          {chosen.note && <p>{chosen.note}</p>}
        </section>
      ) : (
        <p className={styles.hint}>
          {layout.marks.length} movements from {formatTime(new Date(layout.start).toISOString(), false).split(',')[0]} to{' '}
          {formatTime(view.checkedAt, false)}. The Timeline tab lists the same movements as a table.
        </p>
      )}
    </div>
  );
}

function Party({ id, view }: { id: string; view: View }) {
  const wallet = view.wallets.get(id);
  if (!wallet) return <>{id}</>;
  if (!wallet.address) return <>{wallet.name}</>;
  return (
    <a href={addressUrl(wallet.address)} target="_blank" rel="noreferrer">
      {wallet.name}
    </a>
  );
}
