'use client';

import { addressUrl, formatAmount, formatTime, shortHash, txUrl } from '@/lib/format';
import type { View, WalletView } from '@/lib/model';
import styles from './trace.module.css';

/** "in the same second", or "6 seconds before". */
function before(earlier: string, later: string): string {
  const seconds = Math.round((Date.parse(later) - Date.parse(earlier)) / 1000);
  return seconds === 0 ? 'in the same second' : `${seconds} ${seconds === 1 ? 'second' : 'seconds'} before`;
}

function Address({ value }: { value: string }) {
  return (
    <a href={addressUrl(value)} target="_blank" rel="noreferrer" className={styles.mono}>
      {value}
    </a>
  );
}

function Tx({ hash }: { hash: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" className={`${styles.mono} ${styles.nowrap}`} title={hash}>
      {shortHash(hash)}
    </a>
  );
}

/** Tether has frozen the USDT in the wallet: when, and what it held when that was read. */
function Frozen({ wallet }: { wallet: WalletView }) {
  const { frozen } = wallet;
  if (!frozen) return null;
  return (
    <p>
      <strong>Frozen by Tether.</strong> The USDT contract reports this address as blacklisted
      {frozen.since ? ` since ${formatTime(frozen.since, false)}` : ''}
      {frozen.hash && (
        <>
          {' '}
          (<Tx hash={frozen.hash} />)
        </>
      )}
      , so nobody can move the USDT out of it. It held <strong>{formatAmount(frozen.usdt, 'full')} USDT</strong> when that was read, {formatTime(frozen.readAt, false)}. The freeze list names it apart and counts it in no total.
    </p>
  );
}

/** The keys of the wallet, or of the wallets in the group, were replaced by another address. */
function Takeovers({ wallet, view }: { wallet: WalletView; view: View }) {
  const takeovers = wallet.takeovers ?? [];
  if (takeovers.length === 0) return null;
  const feeFrom = (id: string) => view.wallets.get(id)?.name ?? id;

  // One wallet: a sentence says it all.
  if (wallet.address && takeovers.length === 1) {
    const [takeover] = takeovers;
    return (
      <p>
        <strong>Taken over.</strong> On {formatTime(takeover.time)} its keys were replaced by <Address value={takeover.keyHolder} />, in transaction <Tx hash={takeover.hash} />. Since then only the holder of
        that key can move what it holds.
        {takeover.fee && (
          <>
            {' '}
            {feeFrom(takeover.fee.from)} sent it the TRX for the fee of that change {before(takeover.fee.time, takeover.time)} (<Tx hash={takeover.fee.hash} />).
          </>
        )}
      </p>
    );
  }

  // A group: one row for each wallet in it.
  const all = takeovers.length === (wallet.members?.length ?? takeovers.length);
  const holders = new Set(takeovers.map((takeover) => takeover.keyHolder)).size;
  const first = formatTime(takeovers[0].time, false);
  const last = formatTime(takeovers[takeovers.length - 1].time, false);
  return (
    <>
      <p>
        <strong>Taken over.</strong> The keys of {all ? `all ${takeovers.length}` : `${takeovers.length} of these`} wallets were replaced by other addresses, {first === last ? `on ${first}` : `between ${first} and ${last}`}. Since
        then only the {holders === 1 ? 'holder of the new key' : `holders of the new keys, ${holders} addresses,`} can move what they hold.
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Keys replaced (UTC)</th>
              <th scope="col">Wallet</th>
              <th scope="col">Key now held by</th>
              <th scope="col">Tx</th>
              <th scope="col">TRX for the fee</th>
            </tr>
          </thead>
          <tbody>
            {takeovers.map((takeover) => (
              <tr key={takeover.wallet}>
                <td className={styles.nowrap}>{formatTime(takeover.time).replace(' UTC', '')}</td>
                <td>
                  <Address value={takeover.wallet} />
                </td>
                <td>
                  <Address value={takeover.keyHolder} />
                </td>
                <td>
                  <Tx hash={takeover.hash} />
                </td>
                <td>
                  {takeover.fee ? (
                    <>
                      {feeFrom(takeover.fee.from)}, {before(takeover.fee.time, takeover.time)} (<Tx hash={takeover.fee.hash} />)
                    </>
                  ) : (
                    'Not found'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The table behind one node: what the tooltip shows, whether the wallet was taken over or frozen, and its transfers. */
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
      <Frozen wallet={wallet} />
      {wallet.note && <p>{wallet.note}</p>}
      <Takeovers wallet={wallet} view={view} />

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
