'use client';

import { addressUrl, formatAmount, formatTime, shortHash, txUrl } from '@/lib/format';
import type { View, WalletView } from '@/lib/model';
import styles from './trace.module.css';

/** The table behind one node: everything the tooltip shows, plus its transfers. */
export default function WalletDetails({ wallet, view, onClose }: { wallet: WalletView; view: View; onClose: () => void }) {
  const rows = view.transfers.filter((transfer) => (transfer.from === wallet.id || transfer.to === wallet.id) && transfer.show !== 'graph');

  return (
    <section className={styles.details} aria-label={`Details for ${wallet.name}`}>
      <div className={styles.detailsHead}>
        <h2 className={styles.h2}>{wallet.name}</h2>
        <button type="button" className={styles.link} onClick={onClose}>
          Close
        </button>
      </div>
      {wallet.address && (
        <p className={styles.mono}>
          <a href={addressUrl(wallet.address)} target="_blank" rel="noreferrer">
            {wallet.address}
          </a>
        </p>
      )}
      {wallet.members && (
        <p className={styles.mono}>
          {wallet.members.map((member, i) => (
            <span key={member}>
              {i > 0 && ', '}
              <a href={addressUrl(member)} target="_blank" rel="noreferrer">
                {member}
              </a>
            </span>
          ))}
        </p>
      )}
      {wallet.balance && (
        <p>
          Holds <strong>{formatAmount(wallet.balance.usdt, 'full')} USDT</strong> and {formatAmount(wallet.balance.trx)} TRX{' '}
          {wallet.balance.asOf ? `as of ${formatTime(wallet.balance.asOf, false)}. It could not be read in the latest check.` : 'at the last check.'}
          {wallet.balance.source === 'transfers' && ' The USDT figure is added up from its transfers because the address is not activated.'}
        </p>
      )}
      {wallet.uncertain && <p>This wallet may not belong to the group, so it is left out of the freeze total.</p>}
      {wallet.note && <p>{wallet.note}</p>}

      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Time (UTC)</th>
                <th scope="col">Direction</th>
                <th scope="col">Other wallet</th>
                <th scope="col" className={styles.num}>
                  Amount
                </th>
                <th scope="col">Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((transfer) => {
                const out = transfer.from === wallet.id;
                const other = view.wallets.get(out ? transfer.to : transfer.from);
                return (
                  <tr key={transfer.id}>
                    <td>{formatTime(transfer.time).replace(' UTC', '')}</td>
                    <td>{transfer.from === transfer.to ? 'Converted' : out ? 'Out' : 'In'}</td>
                    <td>{transfer.from === transfer.to ? 'USDD PSM' : (other?.name ?? '')}</td>
                    <td className={styles.num}>
                      {formatAmount(transfer.amount, 'full')} {transfer.token}
                    </td>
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
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
