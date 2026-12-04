'use client';

import { useMemo, useState } from 'react';
import { addressUrl, formatAmount, formatTime, shortHash, txUrl } from '@/lib/format';
import type { View } from '@/lib/model';
import type { Tag, Transfer } from '@/lib/types';
import styles from './trace.module.css';

const TAG_TEXT: Record<Tag, string> = {
  'fee-topup': 'Fee top-up',
  drain: 'Drain',
  sweep: 'Sweep into pool',
  move: 'Transfer',
  payout: 'Payout',
  deposit: 'FixedFloat order',
  convert: 'Converted to USDD',
  return: 'Returned',
};

const FILTERS: { id: string; label: string; keep: (transfer: Transfer) => boolean }[] = [
  { id: 'all', label: 'All movements', keep: () => true },
  { id: 'mine', label: 'Path of my funds', keep: (t) => t.path === 'mine' },
  { id: 'new', label: 'Not in the saved trace', keep: (t) => Boolean(t.discovered) },
  { id: 'drains', label: 'Fee top-ups and drains', keep: (t) => t.tag === 'fee-topup' || t.tag === 'drain' },
  { id: 'pools', label: 'Sweeps into pools', keep: (t) => t.tag === 'sweep' },
  { id: 'fixedfloat', label: 'FixedFloat orders', keep: (t) => t.tag === 'deposit' },
  { id: 'usdd', label: 'USDD conversions and moves', keep: (t) => t.tag === 'convert' || t.token === 'USDD' },
];

export default function Timeline({ view }: { view: View }) {
  const [filter, setFilter] = useState(view.discovered.length ? 'new' : 'all');
  const [newestFirst, setNewestFirst] = useState(true);

  const rows = useMemo(() => {
    const keep = FILTERS.find((item) => item.id === filter)!.keep;
    const kept = view.transfers.filter((transfer) => transfer.show !== 'graph' && keep(transfer));
    return newestFirst ? [...kept].reverse() : kept;
  }, [view, filter, newestFirst]);

  const party = (id: string) => {
    const wallet = view.wallets.get(id);
    if (!wallet) return id;
    return wallet.address ? (
      <a href={addressUrl(wallet.address)} target="_blank" rel="noreferrer">
        {wallet.name}
      </a>
    ) : (
      wallet.name
    );
  };

  return (
    <div>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <label>
            Show{' '}
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              {FILTERS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={newestFirst} onChange={(event) => setNewestFirst(event.target.checked)} />
            Newest first
          </label>
        </div>
        <p className={styles.hint}>
          {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </p>
      </div>
      {rows.length === 0 ? (
        <p>No movements match this filter.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Time (UTC)</th>
                <th scope="col">What</th>
                <th scope="col" className={styles.num}>
                  Amount
                </th>
                <th scope="col">From</th>
                <th scope="col">To</th>
                <th scope="col">Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((transfer) => (
                <tr key={transfer.id}>
                  <td className={styles.nowrap}>{formatTime(transfer.time).replace(' UTC', '')}</td>
                  <td>
                    {TAG_TEXT[transfer.tag]}
                    {transfer.discovered && <span className={styles.badge}>New</span>}
                    {transfer.note && <span className={styles.rowNote}>{transfer.note}</span>}
                  </td>
                  <td className={styles.num}>
                    {transfer.approx ? 'about ' : ''}
                    {formatAmount(transfer.amount, 'full')} {transfer.token}
                  </td>
                  <td>{party(transfer.from)}</td>
                  <td>{transfer.from === transfer.to ? 'USDD PSM' : party(transfer.to)}</td>
                  <td className={styles.nowrap}>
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
      )}
    </div>
  );
}
