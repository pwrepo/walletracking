'use client';

import { useState } from 'react';
import { totalHeld, type BridgeView, type BridgeWalletView } from '@/lib/bridge';
import { payoutAddressUrl, payoutTxUrl } from '@/lib/explorers';
import { addressUrl, formatAmount, formatTime, shortHash, txUrl } from '@/lib/format';
import { freezeListText } from '@/lib/freeze';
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

/** An address or a transaction on another blockchain, linked to that blockchain's explorer where it has one. */
function Elsewhere({ href, children }: { href?: string; children: string }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}

function OtherRows({ wallets }: { wallets: BridgeWalletView[] }) {
  return (
    <>
      {wallets.map((wallet) => (
        <tr key={wallet.key}>
          <td>{wallet.label}</td>
          <td>{wallet.network}</td>
          <td className={styles.mono}>
            <Elsewhere href={wallet.url}>{wallet.address}</Elsewhere>
          </td>
          <td className={styles.num}>{formatAmount(wallet.balance!.usdt, 'full')}</td>
          <td className={styles.noteCell}>
            {wallet.balance!.asOf && <strong className={styles.staleNote}>Not read in the latest check. Figure from {formatTime(wallet.balance!.asOf, false)}.</strong>}
            {wallet.note}
          </td>
        </tr>
      ))}
    </>
  );
}

function OtherTable({ wallets, why, total }: { wallets: BridgeWalletView[]; why: string; total?: { label: string; usdt: string } }) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Wallet</th>
            <th scope="col">Blockchain</th>
            <th scope="col">Address</th>
            <th scope="col" className={styles.num}>
              USDT
            </th>
            <th scope="col">{why}</th>
          </tr>
        </thead>
        <tbody>
          <OtherRows wallets={wallets} />
        </tbody>
        {total && (
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                {total.label}
              </th>
              <td className={styles.num}>
                <strong>{formatAmount(total.usdt, 'full')}</strong>
              </td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const wallets = (n: number) => `${n} ${n === 1 ? 'wallet' : 'wallets'}`;

export default function FreezeList({ view, bridge }: { view: View; bridge?: BridgeView }) {
  const [copied, setCopied] = useState(false);
  const group = view.holders.filter((wallet) => !wallet.uncertain);
  const uncertain = view.holders.filter((wallet) => wallet.uncertain);
  const checked = formatTime(view.checkedAt, false);
  // The other blockchains only get a part of their own once something has been bridged.
  const bridged = bridge && bridge.crossings.length > 0 ? bridge : undefined;
  const elsewhere = bridged?.networks.join(' and ') ?? '';
  const stale = view.staleHolders.length + (bridged?.staleHolders.length ?? 0);

  async function copy() {
    try {
      await navigator.clipboard.writeText(freezeListText(view, bridge));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  if (view.holders.length === 0 && view.frozen.length === 0 && !bridged) {
    return <p>None of the watched wallets held USDT at the last check ({checked}).</p>;
  }

  return (
    <div>
      <div className={styles.toolbar}>
        <p className={styles.hint}>
          Wallets the trace ties to the group that held USDT at {checked}.{' '}
          {stale > 0 ? `${stale} of the figures could not be re-read and ${stale === 1 ? 'is' : 'are'} marked below. Check again before you send this list.` : 'Check again right before you send this list.'}
        </p>
        <button type="button" className={styles.secondary} onClick={copy}>
          {copied ? 'Copied' : 'Copy as text'}
        </button>
      </div>

      {bridged && <h2 className={styles.h2}>On TRON</h2>}
      {group.length > 0 ? (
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
                  Total in {wallets(group.length)}
                </th>
                <td className={styles.num}>
                  <strong>{formatAmount(view.groupTotal, 'full')}</strong>
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className={styles.hint}>None of the watched wallets on TRON that the trace ties to the group held USDT.</p>
      )}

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

      {view.frozen.length > 0 && (
        <>
          <h2 className={styles.h2}>Already frozen by Tether</h2>
          <p className={styles.hint}>
            The USDT contract reports {view.frozen.length === 1 ? 'this address' : 'these addresses'} as blacklisted, so nobody can move the USDT out. Left out of the total. {formatAmount(view.frozenTotal, 'full')} USDT.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Wallet</th>
                  <th scope="col">Address</th>
                  <th scope="col" className={styles.num}>
                    USDT
                  </th>
                  <th scope="col">Read</th>
                  <th scope="col">Frozen since</th>
                  <th scope="col">What is known</th>
                </tr>
              </thead>
              <tbody>
                {view.frozen.map((wallet) => (
                  <tr key={wallet.id}>
                    <td>{wallet.label}</td>
                    <td className={styles.mono}>
                      <a href={addressUrl(wallet.address!)} target="_blank" rel="noreferrer">
                        {wallet.address}
                      </a>
                    </td>
                    <td className={styles.num}>{formatAmount(wallet.frozen!.usdt, 'full')}</td>
                    <td>{formatTime(wallet.frozen!.readAt, false)}</td>
                    <td>
                      {wallet.frozen!.since ? formatTime(wallet.frozen!.since, false) : 'Not looked up'}
                      {wallet.frozen!.hash && (
                        <>
                          {' '}
                          <a href={txUrl(wallet.frozen!.hash)} target="_blank" rel="noreferrer" className={styles.mono} title={wallet.frozen!.hash}>
                            {shortHash(wallet.frozen!.hash)}
                          </a>
                        </>
                      )}
                    </td>
                    <td className={styles.noteCell}>
                      {wallet.takeovers && (
                        <strong className={styles.staleNote}>
                          Taken over: its keys were replaced on {formatTime(wallet.takeovers[0].time, false)}, so the holder of the new key cannot move this USDT.
                        </strong>
                      )}
                      {wallet.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {bridged && (
        <>
          <h2 className={styles.h2}>On {elsewhere}</h2>
          <p className={styles.hint}>
            Wallets that hold USDT bridged from this trace. Tether issues USDT on {elsewhere} too and can freeze it there in the same way. The crossings are listed in the Explanation and in Raw data.
          </p>
          {bridged.holders.length > 0 ? (
            <OtherTable wallets={bridged.holders} why="Why it is on the list" total={{ label: `Total in ${wallets(bridged.holders.length)} on ${elsewhere}`, usdt: bridged.heldTotal }} />
          ) : (
            <p className={styles.hint}>
              None of the {wallets(bridged.watched)} watched on {elsewhere} held USDT.
            </p>
          )}
          {bridged.holders.length > 0 && (
            <p>
              <strong>
                All together: {formatAmount(totalHeld(view, bridged), 'full')} USDT in {wallets(group.length + bridged.holders.length)}.
              </strong>
            </p>
          )}

          {bridged.uncertain.length > 0 && (
            <>
              <h2 className={styles.h2}>Holding bridged funds, owner uncertain</h2>
              <p className={styles.hint}>Left out of the totals. {formatAmount(bridged.uncertainTotal, 'full')} USDT.</p>
              <OtherTable wallets={bridged.uncertain} why="Why it is uncertain" />
            </>
          )}

          {bridged.discovered.length > 0 && (
            <>
              <h2 className={styles.h2}>New movements on {elsewhere}</h2>
              <p className={styles.hint}>USDT sent by a watched wallet that is not in the saved trace yet. To keep one, add it under &quot;moves&quot; in data/bridge.json.</p>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Time (UTC)</th>
                      <th scope="col">Blockchain</th>
                      <th scope="col" className={styles.num}>
                        USDT
                      </th>
                      <th scope="col">From</th>
                      <th scope="col">To</th>
                      <th scope="col">Transaction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bridged.discovered.map((move) => (
                      <tr key={move.hash}>
                        <td>{formatTime(move.time).replace(' UTC', '')}</td>
                        <td>{move.network}</td>
                        <td className={styles.num}>{formatAmount(move.amount, 'full')}</td>
                        <td>
                          <span className={styles.mono}>
                            <Elsewhere href={payoutAddressUrl(move.network, move.from)}>{move.from}</Elsewhere>
                          </span>
                          {bridged.nameOf(move.network, move.from) ? ` ${bridged.nameOf(move.network, move.from)}` : ''}
                        </td>
                        <td>
                          <span className={styles.mono}>
                            <Elsewhere href={payoutAddressUrl(move.network, move.to)}>{move.to}</Elsewhere>
                          </span>
                          {bridged.nameOf(move.network, move.to) ? ` ${bridged.nameOf(move.network, move.to)}` : ''}
                        </td>
                        <td className={styles.mono} title={move.hash}>
                          <Elsewhere href={payoutTxUrl(move.network, move.hash)}>{shortHash(move.hash)}</Elsewhere>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
