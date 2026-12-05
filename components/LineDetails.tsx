'use client';

import { exactAmount, isApprox } from '@/lib/flows';
import { formatTime, shortHash, txUrl } from '@/lib/format';
import type { GraphEdge, View } from '@/lib/model';
import styles from './trace.module.css';

/** The table behind one line of the graph: everything its tooltip shows, plus each transfer. */
export default function LineDetails({ edge, view, onClose, onSelect }: { edge: GraphEdge; view: View; onClose: () => void; onSelect: (id: string) => void }) {
  const from = view.wallets.get(edge.from);
  const to = view.wallets.get(edge.to);
  const when = edge.firstTime === edge.lastTime ? `on ${formatTime(edge.firstTime)}` : `from ${formatTime(edge.firstTime)} to ${formatTime(edge.lastTime)}`;
  // A summed line that is drawn only in the graph has its transfers listed one by one under the sender.
  const listedSingly = edge.transfers.some((transfer) => transfer.show === 'graph');

  return (
    <section className={styles.details} aria-label={`Details for the line from ${from?.name} to ${to?.name}`}>
      <div className={styles.detailsHead}>
        <h2 className={styles.h2}>
          {from?.name} → {to?.name}
        </h2>
        <button type="button" className={styles.link} onClick={onClose}>
          Close
        </button>
      </div>
      <p>
        <strong>{exactAmount(edge.amount, edge.token, isApprox(edge))}</strong> in {edge.count} {edge.count === 1 ? 'transfer' : 'transfers'}, {when}.
        {edge.mine && ' On the path of my funds.'}
        {edge.discovered && ' Not in the saved trace.'}
      </p>
      <p>
        For every transfer of a wallet, select{' '}
        <button type="button" className={styles.link} onClick={() => onSelect(edge.from)}>
          {from?.name}
        </button>{' '}
        or{' '}
        <button type="button" className={styles.link} onClick={() => onSelect(edge.to)}>
          {to?.name}
        </button>
        .{listedSingly && ` The ${edge.count} transfers behind this line are listed one by one under ${from?.name}.`}
      </p>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col" className={styles.num}>
                Amount
              </th>
              <th scope="col">Tx</th>
            </tr>
          </thead>
          <tbody>
            {edge.transfers.map((transfer) => (
              <tr key={transfer.id}>
                <td>{formatTime(transfer.time).replace(' UTC', '')}</td>
                <td>{from?.name}</td>
                <td>{to?.name}</td>
                <td className={styles.num}>{exactAmount(transfer.amount, transfer.token, transfer.approx)}</td>
                <td>
                  {transfer.hash ? (
                    <a href={txUrl(transfer.hash)} target="_blank" rel="noreferrer" className={styles.mono}>
                      {shortHash(transfer.hash)}
                    </a>
                  ) : transfer.count ? (
                    `${transfer.count} transfers`
                  ) : (
                    'Not recorded'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
