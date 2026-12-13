'use client';

import type { BridgeView } from '@/lib/bridge';
import { formatTime } from '@/lib/format';
import type { View } from '@/lib/model';
import styles from './trace.module.css';

/** The same for the wallets on other blockchains. Their reads go to another service, so they fail or succeed apart from TronGrid. */
function ElsewhereProblems({ bridge }: { bridge: BridgeView }) {
  const byWallet = new Map<string, { label: string; balance: boolean; movements: boolean; asOf?: string; messages: string[] }>();
  for (const problem of bridge.problems) {
    const wallet = bridge.wallets.find((item) => item.network === problem.network && item.address === problem.address);
    const key = `${problem.network}:${problem.address}`;
    const entry = byWallet.get(key) ?? { label: `${wallet?.label ?? problem.address} (${problem.network})`, balance: false, movements: false, asOf: wallet?.balance?.asOf, messages: [] };
    if (problem.what !== 'movements') entry.balance = true;
    if (problem.what !== 'balance') entry.movements = true;
    if (!entry.messages.includes(problem.message)) entry.messages.push(problem.message);
    byWallet.set(key, entry);
  }
  const entries = [...byWallet.values()];
  return (
    <div className={styles.alert} role="alert">
      <p>
        <strong>
          {entries.length} of {bridge.watched} watched {bridge.watched === 1 ? 'wallet' : 'wallets'} on {bridge.networks.join(' and ')} could not be read in full.
        </strong>{' '}
        Check again in a minute. A figure from an earlier check is marked in the freeze list.
      </p>
      <details>
        <summary>What could not be read</summary>
        <ul>
          {entries.map((entry) => (
            <li key={entry.label}>
              <strong>{entry.label}:</strong>{' '}
              {entry.balance ? (entry.asOf ? `balance not read, showing the figure from ${formatTime(entry.asOf, false)}` : 'balance not read') : 'balance read'}
              {entry.movements ? ', new movements not checked' : ''}. {entry.messages.join(' ')}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** Says plainly what the latest check could not read, why, and what to do about it. */
export default function CheckProblems({ view, bridge }: { view: View; bridge?: BridgeView }) {
  const { problems } = view;
  const elsewhere = bridge && bridge.problems.length > 0 ? <ElsewhereProblems bridge={bridge} /> : null;
  if (problems.length === 0) return elsewhere;

  const kinds = new Set(problems.flatMap((problem) => problem.kinds));
  const stale = problems.filter((problem) => problem.balance).length;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  let advice: string;
  if (kinds.has('rate-limit') && !view.usingApiKey) {
    advice =
      'TronGrid is limiting requests from this server because no API key is set. Add a free TronGrid key as TRONGRID_API_KEY in the hosting settings and redeploy. The README has the steps.';
  } else if (kinds.has('rate-limit') && !view.keyLooksRight) {
    advice =
      'TronGrid is limiting requests, and the value in TRONGRID_API_KEY is not shaped like a TronGrid key (five groups of letters and digits joined by hyphens). Check that the API Key itself was pasted into the hosting settings, then redeploy.';
  } else if (kinds.has('rate-limit')) {
    advice =
      'TronGrid kept limiting requests for this API key after the check slowed down and paused, so the check stopped asking to let the limit clear. Wait a minute, then check again.';
  } else if (kinds.has('out-of-time')) {
    advice = 'The check ran out of time. Check again to pick up the rest.';
  } else if (problems.every((problem) => !problem.balance && !problem.movements)) {
    // No read failed. The check left something out on purpose and says what (kind `cap`).
    advice =
      'Nothing failed. To keep the number of requests to TronGrid small, a check looks only into the wallets that were lent energy most recently. Follow what it left unread by hand.';
  } else {
    advice = 'TronGrid could not be reached or returned an error. Check again in a minute.';
  }

  return (
    <>
      <div className={styles.alert} role="alert">
        <p>
          <strong>
            {problems.length} of {count(view.watched, 'watched wallet', 'watched wallets')} could not be read in full.
          </strong>{' '}
          {stale > 0
            ? `${count(stale, 'balance is', 'balances are')} from an earlier check and ${stale === 1 ? 'is' : 'are'} marked in the freeze list.`
            : 'Every balance was read. Only the search for new movements is incomplete.'}
        </p>
        <p>{advice}</p>
        <details>
          <summary>What could not be read</summary>
          <ul>
            {problems.map((problem) => (
              <li key={problem.wallet.id}>
                <strong>{problem.wallet.name}:</strong>{' '}
                {problem.balance
                  ? problem.wallet.balance?.asOf
                    ? `balance not read, showing the figure from ${formatTime(problem.wallet.balance.asOf, false)}`
                    : 'balance not read'
                  : 'balance read'}
                {problem.movements ? ', new movements not checked' : ''}. {problem.messages.join(' ')}
              </li>
            ))}
          </ul>
        </details>
      </div>
      {elsewhere}
    </>
  );
}
