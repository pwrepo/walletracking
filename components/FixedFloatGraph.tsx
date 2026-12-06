'use client';

import { useMemo, useRef, useState } from 'react';
import { payoutAddressUrl, payoutTxUrl } from '@/lib/explorers';
import { layoutFixedFloat, outcomeText, targetsOf, type FfOrder, type FfTarget, type FixedFloatView } from '@/lib/fixedfloat';
import { addressUrl, formatAmount, formatTime, shortAddress, shortHash, txUrl } from '@/lib/format';
import type { FixedFloatSearch, Payout } from '@/lib/types';
import styles from './trace.module.css';

const TIP_WIDTH = 300;
/** Room for the address written beside a deposit mark. The line to the hot wallet starts after it. */
const ADDRESS_ROOM = 98;
const RESULT_TEXT: Record<FixedFloatSearch['result'], string> = {
  none: 'Nothing found',
  found: 'Found',
  'not-searched': 'Not searched',
  'not-applicable': 'Does not apply',
};

type Hover = { order?: number; target?: string; x: number; y: number };

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const bend = (x2 - x1) / 2;
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
}

function TargetMark({ target }: { target: FfTarget }) {
  if (target.kind === 'paid' || target.kind === 'refunded') return <circle r={6} className={styles.ffConfirmed} />;
  if (target.kind === 'held' || target.kind === 'expired') return <rect x={-6} y={-6} width={12} height={12} rx={2} className={styles.ffConfirmed} />;
  return (
    <>
      <circle r={9} className={styles.ffOpen} />
      <text y={4} textAnchor="middle" className={styles.ffQuestion}>
        ?
      </text>
    </>
  );
}

/** A payout on whichever blockchain it was made on, with links to that chain's explorer. */
function PayoutLine({ payout }: { payout: Payout }) {
  const address = payout.address && payoutAddressUrl(payout.network, payout.address);
  const tx = payout.hash && payoutTxUrl(payout.network, payout.hash);
  return (
    <>
      {payout.amount ? `${formatAmount(payout.amount, 'full')} ` : ''}
      {payout.coin} on {payout.network}
      {payout.address && (
        <>
          {' to '}
          {address ? (
            <a href={address} target="_blank" rel="noreferrer" className={styles.mono}>
              {payout.address}
            </a>
          ) : (
            <span className={styles.mono}>{payout.address}</span>
          )}
        </>
      )}
      {payout.time && `, ${formatTime(payout.time)}`}
      {payout.hash && (
        <>
          {'. Transaction '}
          {tx ? (
            <a href={tx} target="_blank" rel="noreferrer" className={styles.mono}>
              {payout.hash}
            </a>
          ) : (
            <span className={styles.mono}>{payout.hash}</span>
          )}
        </>
      )}
      .
    </>
  );
}

function After({ order }: { order: FfOrder }) {
  const { outcome } = order;
  if (outcome.kind === 'unknown') return <>Not known. Only FixedFloat&apos;s order record shows the coin it paid out and the address it paid.</>;
  if (outcome.kind === 'candidate') {
    return (
      <>
        Not confirmed.{' '}
        {outcome.candidates.map((candidate, index) => (
          <span key={index}>
            Possible payout: <PayoutLine payout={candidate.payout} /> Why: {candidate.basis}{' '}
          </span>
        ))}
      </>
    );
  }
  const { record } = outcome;
  return (
    <>
      {record.status === 'paid' && record.payout && (
        <>
          Paid out <PayoutLine payout={record.payout} />
        </>
      )}
      {record.status === 'refunded' && (record.payout ? <>Refunded: <PayoutLine payout={record.payout} /></> : 'Refunded.')}
      {record.status === 'held' && 'FixedFloat is holding the funds.'}
      {record.status === 'expired' && 'The order expired and FixedFloat kept the deposit.'}
      {record.orderId && ` FixedFloat order ${record.orderId}.`} Source: {record.source}.{record.note ? ` ${record.note}` : ''}
    </>
  );
}

/** Every FixedFloat order from the paying wallet to the hot wallet, and what is known after that. */
export default function FixedFloatGraph({ view }: { view: FixedFloatView }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [copied, setCopied] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  const layout = useMemo(() => layoutFixedFloat(view), [view]);
  const largest = useMemo(() => Math.max(1, ...view.orders.map((order) => Number(order.deposit.amount))), [view]);
  const { x } = layout;

  // Pointing at an order lights its whole line. Pointing at an end point lights every order that reaches it.
  const focusOrder = hover?.order ?? (hover?.target ? undefined : (selected ?? undefined));
  const focusTarget = hover?.target ? view.targets.find((target) => target.id === hover.target) : undefined;
  const lit = (order: FfOrder) => (focusTarget ? focusTarget.orders.includes(order) : focusOrder === undefined || focusOrder === order.n);
  const strokeOf = (order: FfOrder) => 1.25 + 3.75 * Math.sqrt(Number(order.deposit.amount) / largest);

  function place(event: React.PointerEvent, what: { order?: number; target?: string }) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    setHover({ ...what, x: Math.max(0, Math.min(event.clientX - box.left + 14, box.width - TIP_WIDTH - 16)), y: event.clientY - box.top + 16 });
  }

  function placeAt(px: number, py: number, what: { order?: number; target?: string }) {
    const scroll = frame.current?.querySelector(`.${styles.scroll}`)?.scrollLeft ?? 0;
    const width = frame.current?.clientWidth ?? TIP_WIDTH * 2;
    setHover({ ...what, x: Math.max(0, Math.min(px - scroll + 14, width - TIP_WIDTH - 16)), y: py + 16 });
  }

  const orderText = (order: FfOrder) =>
    [
      `Order ${order.n}`,
      `${formatTime(order.deposit.time)}`,
      `${formatAmount(order.deposit.amount, 'full')} USDT`,
      `deposit address ${order.depositAddress}`,
      `deposit transaction ${order.deposit.hash ?? 'not recorded'}`,
      `forwarded to the hot wallet in transaction ${order.forward?.hash ?? 'not recorded'}`,
    ].join(', ');

  async function copy() {
    const lines = [
      `USDT (TRC-20) deposits to FixedFloat one-time addresses, each forwarded to ${view.hotWallet?.address ?? 'the FixedFloat hot wallet'}. ${view.orders.length} orders, ${formatAmount(view.total, 'full')} USDT.`,
      ...view.orders.map(orderText),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  const hoverOrder = hover?.order !== undefined ? view.orders.find((order) => order.n === hover.order) : undefined;
  const chosen = selected !== null ? view.orders.find((order) => order.n === selected) : undefined;
  const mineOrders = view.orders.filter((order) => order.mine);
  // The first wallet on the way to the orders that carry my funds: my own, where the trace has the whole path.
  const origin = view.batches.find((batch) => batch.lead.length > 0)?.lead[0].wallet;

  if (view.orders.length === 0) return <p>The trace has no FixedFloat orders.</p>;

  return (
    <div>
      <div className={styles.toolbar}>
        <ul className={styles.legend} aria-label="Legend">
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
              <line x1="1" y1="8" x2="21" y2="8" className={`${styles.keyFlow} ${styles.ffDashed}`} />
            </svg>
            Not confirmed
          </li>
          <li>
            <svg width="20" height="20" aria-hidden="true">
              <g transform="translate(10,10)">
                <circle r={8} className={styles.ffOpen} />
              </g>
            </svg>
            Payout not known, or a candidate
          </li>
          <li>
            <svg width="16" height="16" aria-hidden="true">
              <circle cx="8" cy="8" r="6" className={styles.ffConfirmed} />
            </svg>
            Confirmed by FixedFloat
          </li>
        </ul>
        <button type="button" className={`${styles.secondary} ${styles.noPrint}`} onClick={copy}>
          {copied ? 'Copied' : 'Copy the order list'}
        </button>
      </div>
      <p className={styles.hint}>
        {view.orders.length} orders, {formatAmount(view.total)} USDT. {mineOrders.length} carry my funds
        {origin ? `, traced in orange from ${origin.mine && origin.role === 'victim' ? 'my wallet' : origin.name}` : ''}. Up to the hot wallet every step is on the public record. What FixedFloat paid out after that is in its order
        records: confirmed for {view.confirmed} of {view.orders.length} orders, {view.withCandidates} with a candidate, {view.unknown} not known. Select an order for its transactions.
      </p>

      <div className={styles.frame} ref={frame}>
        <div className={styles.scroll}>
          <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label="FixedFloat orders, from the paying wallet to what is known after FixedFloat">
            <text x={x.payer} y={16} textAnchor="end" className={styles.ffHead}>
              Paid from
            </text>
            <text x={x.deposit - 6} y={16} className={styles.ffHead}>
              One-time deposit address
            </text>
            <text x={(x.bandLeft + x.bandRight) / 2} y={16} textAnchor="middle" className={styles.ffHead}>
              FixedFloat hot wallet
            </text>
            <text x={x.target - 10} y={16} className={styles.ffHead}>
              After FixedFloat
            </text>

            {view.hotWallet?.address ? (
              <a href={addressUrl(view.hotWallet.address)} target="_blank" rel="noreferrer" aria-label={`FixedFloat hot wallet ${view.hotWallet.address} on Tronscan`}>
                <rect x={x.bandLeft} y={layout.band.top} width={x.bandRight - x.bandLeft} height={layout.band.bottom - layout.band.top} rx={8} className={styles.ffBand} />
              </a>
            ) : (
              <rect x={x.bandLeft} y={layout.band.top} width={x.bandRight - x.bandLeft} height={layout.band.bottom - layout.band.top} rx={8} className={styles.ffBand} />
            )}

            <g fill="none">
              {view.orders.map((order) => {
                const y = layout.lanes.get(order.n)!;
                const payerY = layout.payers[order.batch].y;
                const tone = order.mine ? styles.edgeMine : styles.edgeFlow;
                const known = order.outcome.kind === 'record';
                const width = strokeOf(order);
                return (
                  <g key={order.n} className={lit(order) ? undefined : styles.ffDim}>
                    <path d={curve(x.payer, payerY, x.deposit, y)} className={tone} strokeWidth={width} />
                    <path d={`M${x.deposit + ADDRESS_ROOM},${y} L${x.bandLeft},${y}`} className={tone} strokeWidth={width} />
                    {targetsOf(view, order).map((target) => (
                      <path
                        key={target.id}
                        d={curve(x.bandRight, y, x.target, layout.targets.get(target.id)!)}
                        className={`${tone} ${known ? '' : styles.ffDashed}`}
                        strokeWidth={known ? width : Math.min(width, 2)}
                      />
                    ))}
                  </g>
                );
              })}
            </g>

            {/* Where my funds came from: each wallet on the way, stacked above the wallet that paid them in. */}
            {layout.payers.map(({ batch, y, lead }) => {
              if (lead.length === 0) return null;
              const rows = [...lead, y];
              return (
                <g
                  key={batch.index}
                  fill="none"
                  className={batch.orders.some(lit) ? undefined : styles.ffDim}
                  role="img"
                  aria-label={`Path of my funds to ${batch.payer.label}: ${batch.lead.map((stage) => stage.wallet.name).join(', then ')}.`}
                >
                  {lead.map((from, index) => {
                    const half = (from + rows[index + 1]) / 2;
                    return (
                      <g key={batch.lead[index].wallet.id}>
                        <path d={`M${x.payer},${from} L${x.payer},${rows[index + 1]}`} className={`${styles.edgeMine} ${styles.ffLead}`} />
                        <path d={`M${x.payer - 4},${half - 3} L${x.payer},${half + 2} L${x.payer + 4},${half - 3}`} className={styles.ffLeadArrow} />
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {layout.payers.flatMap(({ batch, lead }) =>
              lead.map((y, index) => {
                const stage = batch.lead[index];
                const [first] = stage.out;
                const name = (
                  <text x={-12} y={-2} textAnchor="end" className={styles.labelStrong}>
                    {stage.wallet.name}
                  </text>
                );
                const amount = `${stage.out.length > 1 ? `${stage.out.length} transfers, ` : ''}${formatAmount(stage.amount, 'full')} ${first.token}`;
                return (
                  <g key={`${batch.index} ${stage.wallet.id}`} transform={`translate(${x.payer},${y})`}>
                    <circle r={5} className={`${styles.mark} ${styles.markMine}`} />
                    {stage.wallet.address ? (
                      <a href={addressUrl(stage.wallet.address)} target="_blank" rel="noreferrer">
                        {name}
                      </a>
                    ) : (
                      name
                    )}
                    <text x={-12} y={12} textAnchor="end" className={styles.labelValue}>
                      {stage.out.length === 1 && first.hash ? (
                        <a href={txUrl(first.hash)} target="_blank" rel="noreferrer" className={styles.ffQuiet}>
                          {amount}
                        </a>
                      ) : (
                        amount
                      )}
                    </text>
                    <text x={-12} y={26} textAnchor="end" className={styles.labelValue}>
                      {formatTime(first.time, false).replace(' UTC', '')}
                    </text>
                  </g>
                );
              }),
            )}

            {layout.payers.map(({ batch, y }) => (
              <g key={batch.index} transform={`translate(${x.payer},${y})`}>
                <circle r={5} className={`${styles.mark} ${batch.mine ? styles.markMine : ''}`} />
                <a href={addressUrl(batch.payer.address!)} target="_blank" rel="noreferrer">
                  <text x={-12} y={-2} textAnchor="end" className={styles.labelStrong}>
                    {batch.payer.label}
                  </text>
                </a>
                <text x={-12} y={12} textAnchor="end" className={styles.labelValue}>
                  {batch.orders.length} orders, {formatAmount(batch.total)} USDT
                </text>
                <text x={-12} y={26} textAnchor="end" className={styles.labelValue}>
                  {formatTime(batch.orders[0].deposit.time, false).replace(' UTC', '')}
                </text>
              </g>
            ))}

            {view.orders.map((order) => {
              const y = layout.lanes.get(order.n)!;
              const pick = () => setSelected(selected === order.n ? null : order.n);
              return (
                <g
                  key={order.n}
                  transform={`translate(${x.deposit},${y})`}
                  className={[styles.node, lit(order) ? '' : styles.nodeDim, selected === order.n ? styles.nodeSelected : ''].join(' ')}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === order.n}
                  aria-label={`Order ${order.n}. ${formatAmount(order.deposit.amount, 'full')} USDT on ${formatTime(order.deposit.time)}. ${order.mine ? 'Carries my funds. ' : ''}After FixedFloat: ${outcomeText(order)}.`}
                  onClick={pick}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      pick();
                    }
                  }}
                  onPointerMove={(event) => place(event, { order: order.n })}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => placeAt(x.deposit, y, { order: order.n })}
                  onBlur={() => setHover(null)}
                >
                  <rect x={-12} y={-11} width={x.bandRight - x.deposit + 12} height={22} rx={6} className={styles.nodeHit} />
                  <circle r={4.5} className={`${styles.mark} ${order.mine ? styles.markMine : ''}`} />
                  <text x={12} y={4} className={styles.ffAddress}>
                    {shortAddress(order.depositAddress)}
                  </text>
                  {/* The amount sits inside the hot wallet's band: what FixedFloat took in for this order. */}
                  <text x={(x.bandLeft + x.bandRight) / 2 - x.deposit} y={4} textAnchor="middle" className={styles.ffAmount}>
                    {formatAmount(order.deposit.amount)}
                  </text>
                </g>
              );
            })}

            {view.targets.map((target) => {
              const y = layout.targets.get(target.id)!;
              const link = target.payout?.address ? payoutAddressUrl(target.payout.network, target.payout.address) : undefined;
              const label = (
                <text x={16} y={-2} className={styles.labelStrong}>
                  {target.label}
                </text>
              );
              return (
                <g
                  key={target.id}
                  transform={`translate(${x.target},${y})`}
                  className={focusTarget && focusTarget !== target ? styles.nodeDim : undefined}
                  onPointerMove={(event) => place(event, { target: target.id })}
                  onPointerLeave={() => setHover(null)}
                >
                  <TargetMark target={target} />
                  {link ? (
                    <a href={link} target="_blank" rel="noreferrer">
                      {label}
                    </a>
                  ) : (
                    label
                  )}
                  {target.detail.map((line, index) => (
                    <text key={line} x={16} y={12 + index * 14} className={styles.labelValue}>
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}
          </svg>
        </div>

        {hover && (hoverOrder || focusTarget) && (
          <div className={styles.tooltip} style={{ left: hover.x, top: hover.y, width: TIP_WIDTH }} role="tooltip">
            {hoverOrder && (
              <>
                <p className={styles.tipValue}>
                  {formatAmount(hoverOrder.deposit.amount, 'full')} USDT <span>· order {hoverOrder.n}</span>
                </p>
                <p className={styles.tipLead}>
                  {hoverOrder.payer.label} → FixedFloat{hoverOrder.mine ? ' · path of my funds' : ''}
                </p>
                <p className={styles.tipMeta}>{formatTime(hoverOrder.deposit.time)}</p>
                <p className={styles.tipMono}>{hoverOrder.depositAddress}</p>
                <p className={styles.tipMeta}>{hoverOrder.forward ? `Forwarded to the hot wallet ${hoverOrder.forward.seconds} seconds later` : 'Forwarding transaction not recorded'}</p>
                <p className={styles.tipMeta}>After FixedFloat: {outcomeText(hoverOrder)}</p>
              </>
            )}
            {!hoverOrder && focusTarget && (
              <>
                <p className={styles.tipLead}>{focusTarget.label}</p>
                <p className={styles.tipMeta}>{focusTarget.detail.join('. ')}</p>
                {focusTarget.payout?.address && <p className={styles.tipMono}>{focusTarget.payout.address}</p>}
                <p className={styles.tipMeta}>
                  {focusTarget.kind === 'unknown' && 'FixedFloat paid out another coin to an address only it knows.'}
                  {focusTarget.kind === 'candidate' && 'A lead to check, not a finding.'}
                  {(focusTarget.kind === 'paid' || focusTarget.kind === 'refunded') && 'Reported by FixedFloat.'}
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {chosen && (
        <section className={styles.details} aria-label={`Details for order ${chosen.n}`}>
          <div className={styles.detailsHead}>
            <h2 className={styles.h2}>
              Order {chosen.n}: {formatAmount(chosen.deposit.amount, 'full')} USDT
            </h2>
            <button type="button" className={styles.link} onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
          <dl className={styles.ffFacts}>
            <dt>Sent by</dt>
            <dd>
              {chosen.payer.label}{' '}
              <a href={addressUrl(chosen.payer.address!)} target="_blank" rel="noreferrer" className={styles.mono}>
                {chosen.payer.address}
              </a>
              {chosen.mine && ' (path of my funds)'}
            </dd>
            <dt>Deposit</dt>
            <dd>
              {formatTime(chosen.deposit.time)}.{' '}
              {chosen.deposit.hash && (
                <a href={txUrl(chosen.deposit.hash)} target="_blank" rel="noreferrer" className={styles.mono}>
                  {chosen.deposit.hash}
                </a>
              )}
            </dd>
            <dt>Deposit address</dt>
            <dd>
              <a href={addressUrl(chosen.depositAddress)} target="_blank" rel="noreferrer" className={styles.mono}>
                {chosen.depositAddress}
              </a>
            </dd>
            <dt>Forwarded to FixedFloat</dt>
            <dd>
              {chosen.forward ? (
                <>
                  {formatTime(chosen.forward.time)}, {chosen.forward.seconds} seconds after the deposit.{' '}
                  <a href={txUrl(chosen.forward.hash)} target="_blank" rel="noreferrer" className={styles.mono}>
                    {chosen.forward.hash}
                  </a>
                </>
              ) : (
                'Not recorded.'
              )}
            </dd>
            <dt>After FixedFloat</dt>
            <dd>
              <After order={chosen} />
            </dd>
          </dl>
        </section>
      )}

      <h2 className={styles.h2}>Every order</h2>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Time (UTC)</th>
              <th scope="col" className={styles.num}>
                USDT
              </th>
              <th scope="col">Deposit address</th>
              <th scope="col">Deposit</th>
              <th scope="col">Forwarded</th>
              <th scope="col">After FixedFloat</th>
            </tr>
          </thead>
          <tbody>
            {view.orders.map((order) => (
              <tr key={order.n} className={selected === order.n ? styles.ffRowOn : undefined}>
                <td>{order.n}</td>
                <td className={styles.nowrap}>{formatTime(order.deposit.time).replace(' UTC', '')}</td>
                <td className={styles.num}>{formatAmount(order.deposit.amount, 'full')}</td>
                <td className={`${styles.mono} ${styles.nowrap}`}>
                  <a href={addressUrl(order.depositAddress)} target="_blank" rel="noreferrer">
                    {order.depositAddress}
                  </a>
                </td>
                <td className={styles.nowrap}>
                  {order.deposit.hash && (
                    <a href={txUrl(order.deposit.hash)} target="_blank" rel="noreferrer" className={styles.mono} title={order.deposit.hash}>
                      {shortHash(order.deposit.hash)}
                    </a>
                  )}
                </td>
                <td className={styles.nowrap}>
                  {order.forward ? (
                    <>
                      <a href={txUrl(order.forward.hash)} target="_blank" rel="noreferrer" className={styles.mono} title={order.forward.hash}>
                        {shortHash(order.forward.hash)}
                      </a>{' '}
                      after {order.forward.seconds} s
                    </>
                  ) : (
                    'Not recorded'
                  )}
                </td>
                <td className={styles.noteCell}>
                  {order.outcome.kind === 'unknown' ? 'Not known' : <After order={order} />}
                  {order.mine && <span className={styles.badge}>My funds</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className={styles.h2}>What has been looked for after FixedFloat</h2>
      <ul className={styles.ffList}>
        {view.searches.map((search) => (
          <li key={`${search.network} ${search.what}`}>
            <strong>
              {search.network}: {search.what}.
            </strong>{' '}
            {RESULT_TEXT[search.result]}
            {search.checked ? ` (${formatTime(`${search.checked}T00:00:00Z`).split(',')[0]})` : ''}. {search.detail}
          </li>
        ))}
        {view.observations.map((observation) => (
          <li key={observation}>{observation}</li>
        ))}
      </ul>
      <p className={styles.hint}>
        When FixedFloat answers, add what it reports for each order to <code>data/fixedfloat.json</code>. The README has the format. That order&apos;s line then becomes solid and ends at the payout address, with a link
        to the explorer for whichever blockchain it was paid on.
      </p>
      {view.unmatched.length > 0 && (
        <p className={styles.alert} role="alert">
          <strong>{view.unmatched.length} entries in data/fixedfloat.json match no order:</strong> {view.unmatched.join('; ')}. Run <code>npm run check-data</code>.
        </p>
      )}
    </div>
  );
}
