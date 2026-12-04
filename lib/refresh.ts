/**
 * The on-demand check: read balances of the watched wallets and look for
 * movements that are not in the saved trace yet. Read-only.
 */
import { fromRaw } from './format';
import type { TronReader } from './tron';
import type { Balance, Snapshot, Trace, Transfer } from './types';

/** How long after a fee-wallet top-up a drain is expected. */
const DRAIN_WINDOW_MS = 120_000;
/** Top-ups are 0.6 TRX. Anything much larger is not the drain pattern. */
const TOPUP_MAX_SUN = 5_000_000n;

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export async function refreshTrace(
  trace: Trace,
  previous: Snapshot | null,
  reader: TronReader,
  now: Date = new Date(),
): Promise<Snapshot> {
  const known = new Set(trace.transfers.flatMap((t) => (t.hash ? [t.hash] : [])));
  const discovered = new Map<string, Transfer>();
  for (const transfer of previous?.discovered ?? []) {
    if (!known.has(transfer.id)) discovered.set(transfer.id, transfer);
  }
  const balances: Record<string, Balance> = {};
  const errors: Snapshot['errors'] = [];
  const tracedTo = Date.parse(trace.meta.tracedTo);

  /** The time of the latest saved transfer sent from this wallet, else the wallet's first saved transfer. */
  const lastSeen = (address: string): number => {
    let lastOut = 0;
    let first = tracedTo;
    for (const transfer of [...trace.transfers, ...discovered.values()]) {
      const time = Date.parse(transfer.time);
      if (transfer.from === address) lastOut = Math.max(lastOut, time);
      if (transfer.from === address || transfer.to === address) first = Math.min(first, time);
    }
    return lastOut || first;
  };

  const add = (transfer: Transfer) => {
    if (!known.has(transfer.id) && !discovered.has(transfer.id)) discovered.set(transfer.id, transfer);
  };

  for (const wallet of trace.wallets) {
    if (!wallet.watch || !wallet.address) continue;
    const address = wallet.address;
    try {
      const account = await reader.getAccount(address);
      if (account) {
        balances[address] = { usdt: fromRaw(account.usdtRaw), trx: fromRaw(account.trxRaw), source: 'account' };
      } else {
        // Not activated: no account record, so add up its USDT transfer history instead.
        const history = await reader.getUsdtTransfers(address, { max: 1000 });
        const net = history.reduce((total, t) => total + (t.to === address ? t.raw : 0n) - (t.from === address ? t.raw : 0n), 0n);
        balances[address] = { usdt: fromRaw(net), trx: '0', source: 'transfers' };
      }

      const since = lastSeen(address);

      if (wallet.role === 'fee') {
        const topups = await reader.getTrxTransfers(address, { direction: 'out', since, max: 200 });
        for (const topup of topups) {
          if (topup.raw > TOPUP_MAX_SUN) continue;
          add({
            id: topup.hash,
            hash: topup.hash,
            time: iso(topup.timestamp),
            from: topup.from,
            to: topup.to,
            amount: fromRaw(topup.raw),
            token: 'TRX',
            tag: 'fee-topup',
            discovered: true,
          });
          if (known.has(topup.hash)) continue;
          // The group's pattern: the topped-up wallet's USDT moves within seconds.
          const moved = await reader.getUsdtTransfers(topup.to, {
            direction: 'out',
            since: topup.timestamp,
            until: topup.timestamp + DRAIN_WINDOW_MS,
            max: 20,
          });
          for (const move of moved) {
            add({
              id: move.hash,
              hash: move.hash,
              time: iso(move.timestamp),
              from: move.from,
              to: move.to,
              amount: fromRaw(move.raw, move.decimals),
              token: 'USDT',
              tag: 'drain',
              discovered: true,
              note: `Moved ${Math.round((move.timestamp - topup.timestamp) / 1000)} seconds after a fee-wallet top-up.`,
            });
          }
        }
      } else {
        const outgoing = await reader.getUsdtTransfers(address, { direction: 'out', since, max: 200 });
        for (const move of outgoing) {
          add({
            id: move.hash,
            hash: move.hash,
            time: iso(move.timestamp),
            from: move.from,
            to: move.to,
            amount: fromRaw(move.raw, move.decimals),
            token: 'USDT',
            tag: 'move',
            discovered: true,
          });
        }
      }
    } catch (error) {
      errors.push({ address, message: error instanceof Error ? error.message : String(error) });
      // Keep the last good figure rather than showing nothing.
      if (previous?.balances[address]) balances[address] = previous.balances[address];
    }
  }

  return {
    checkedAt: iso(now.getTime()),
    balances,
    discovered: [...discovered.values()].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)),
    errors,
  };
}
