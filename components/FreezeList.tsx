'use client';

import { useState } from 'react';
import { addressUrl, formatAmount, formatTime } from '@/lib/format';
import type { View, WalletView } from '@/lib/model';
import styles from './trace.module.css';

function Rows({ wallets }: { wallets: WalletView[] }) {
  return (
    <>
      {wallets.map((wallet) => (
        <tr key={wallet.id}>
          <td>{wallet.label}</td>
          <td className={styles.mono}>
            <a href={addressUrl(wallet.address!)} target="_blank" rel="noreferrer">
              {wallet.address}
            </a>
          </td>
          <td className={styles.num}>{formatAmount(wallet.balance!.usdt, 'full')}</td>
          <td className={styles.num}>{formatAmount(wallet.balance!.trx)}</td>
          <td className={styles.noteCell}>
            {wallet.balance!.asOf && <strong className={styles.staleNote}>Not read in the latest check. Figure from {formatTime(wallet.balance!.asOf, false)}.</strong>}
            {wallet.note}
          </td>
        </tr>
      ))}
    </>
  );
}

export default function FreezeList({ view }: { view: View }) {
  const [copied, setCopied] = useState(false);
  const group = view.holders.filter((wallet) => !wallet.uncertain);
  const uncertain = view.holders.filter((wallet) => wallet.uncertain);

  const text = [
    `USDT (TRC-20) in wallets run by the group. Checked ${formatTime(view.checkedAt, false)}.`,
    ...group.map(
      (wallet) =>
        `${wallet.address} - ${formatAmount(wallet.balance!.usdt, 'full')} USDT (${wallet.label}${wallet.balance!.asOf ? `; figure from ${formatTime(wallet.balance!.asOf, false)}, not re-read` : ''})`,
    ),
    `Total: ${formatAmount(view.groupTotal, 'full')} USDT in ${group.length} wallets.`,
  ].join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  if (view.holders.length === 0) {
    return <p>None of the watched wallets held USDT at the last check ({formatTime(view.checkedAt, false)}).</p>;
  }

  return (
    <div>
      <div className={styles.toolbar}>
        <p className={styles.hint}>
          Wallets the trace ties to the group that held USDT at {formatTime(view.checkedAt, false)}.{' '}
          {view.staleHolders.length > 0
            ? `${view.staleHolders.length} of the figures could not be re-read and ${view.staleHolders.length === 1 ? 'is' : 'are'} marked below. Check again before you send this list.`
            : 'Check again right before you send this list.'}
        </p>
        <button type="button" className={styles.secondary} onClick={copy}>
          {copied ? 'Copied' : 'Copy as text'}
        </button>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Wallet</th>
              <th scope="col">Address</th>
              <th scope="col" className={styles.num}>
                USDT
              </th>
              <th scope="col" className={styles.num}>
                TRX
              </th>
              <th scope="col">Why it is on the list</th>
            </tr>
          </thead>
          <tbody>
            <Rows wallets={group} />
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Total in {group.length} wallets
              </th>
              <td className={styles.num}>
                <strong>{formatAmount(view.groupTotal, 'full')}</strong>
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      {uncertain.length > 0 && (
        <>
          <h2 className={styles.h2}>Holding traced funds, owner uncertain</h2>
          <p className={styles.hint}>Left out of the total. {formatAmount(view.uncertainTotal, 'full')} USDT.</p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Wallet</th>
                  <th scope="col">Address</th>
                  <th scope="col" className={styles.num}>
                    USDT
                  </th>
                  <th scope="col" className={styles.num}>
                    TRX
                  </th>
                  <th scope="col">Why it is uncertain</th>
                </tr>
              </thead>
              <tbody>
                <Rows wallets={uncertain} />
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
