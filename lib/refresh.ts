/**
 * The on-demand check: read balances of the watched wallets and look for
 * movements that are not in the saved trace yet. Read-only.
 *
 * Balances are read first for every wallet, then movements. If the data
 * source starts refusing requests part-way through, the figures that matter
 * most are already in. The energy a wallet lent out is read last: it takes
 * the most requests, so it is capped as well.
 */
import { canRead, otherKey } from './bridge';
import type { EthereumReader } from './ethereum';
import { networkKey } from './explorers';
import { formatTime, fromRaw } from './format';
import type { EnergyDelegation, TronReader } from './tron';
import type { Balance, BridgeData, BridgeMove, CheckProblem, Elsewhere, EnergyRead, OtherProblem, ProblemKind, Snapshot, Trace, Transfer, Wallet } from './types';

/** How long after a fee-wallet top-up a drain is expected. */
const DRAIN_WINDOW_MS = 120_000;
/** Top-ups are 0.6 TRX. Anything much larger is not the drain pattern. */
const TOPUP_MAX_SUN = 5_000_000n;
/** How long after an energy delegation the receiving wallet's USDT is expected to move. */
const ENERGY_WINDOW_MS = 180_000;
/**
 * A delegation newer than this may still be followed by a transfer the data source has not confirmed yet.
 * It is not counted as read, so the next check looks at it again.
 */
const ENERGY_SETTLE_MS = ENERGY_WINDOW_MS + 120_000;
/** How many of a lender's newest transactions one check reads. One request, and a busy lender sends that many in half an hour. */
export const ENERGY_MAX_ROWS = 200;
/** How many receiving wallets one check looks into, newest first. One request each. */
export const ENERGY_MAX_LOOKUPS = 10;
/** How many transfers out of one receiving wallet are read. */
const ENERGY_MAX_MOVES = 20;
/** Kinds a failed read can carry. `cap` is set by the check itself, never by a reader. */
const KINDS: ProblemKind[] = ['rate-limit', 'out-of-time', 'http', 'network'];

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function problem(address: string, what: CheckProblem['what'], error: unknown): CheckProblem {
  const kind = (error as { kind?: ProblemKind } | null)?.kind;
  return {
    address,
    what,
    message: error instanceof Error ? error.message : String(error),
    ...(kind && KINDS.includes(kind) ? { kind } : {}),
  };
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
  const errors: CheckProblem[] = [];
  const tracedTo = Date.parse(trace.meta.tracedTo);
  const watched = trace.wallets.filter((wallet): wallet is Wallet & { address: string } => Boolean(wallet.watch && wallet.address));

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

  // 1. Balances.
  for (const { address } of watched) {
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
    } catch (error) {
      errors.push(problem(address, 'balance', error));
      // Keep the last good figure, marked with when it was read, rather than showing nothing.
      const last = previous?.balances[address];
      if (last && previous) balances[address] = { ...last, asOf: last.asOf ?? previous.checkedAt };
    }
  }

  // 2. Movements. The fee wallet goes first: a new top-up is the earliest sign of a new drain.
  const byPriority = [...watched].sort((a, b) => Number(b.role === 'fee') - Number(a.role === 'fee'));
  for (const wallet of byPriority) {
    const { address } = wallet;
    try {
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
      errors.push(problem(address, 'movements', error));
    }
  }

  // 3. Energy. A wallet marked `lendsEnergy` delegates energy to a wallet seconds before that wallet's USDT is moved,
  //    so each new delegation names a wallet to look into. Newest first, and only so many in one check.
  const energy: Record<string, EnergyRead> = {};
  const followedByHand = Number.isFinite(tracedTo) ? tracedTo : 0;
  // Step 2 has read everything these wallets sent.
  const readAlready = new Set(watched.filter((wallet) => wallet.role !== 'fee').map((wallet) => wallet.address));
  /** A saved row, or one found earlier, shows USDT leaving the wallet within the window after the delegation. */
  const explained = (delegation: EnergyDelegation) =>
    [...trace.transfers, ...discovered.values()].some((row) => {
      const after = Date.parse(row.time) - delegation.timestamp;
      return row.from === delegation.to && row.token === 'USDT' && after >= 0 && after <= ENERGY_WINDOW_MS;
    });
  const at = (ms: number) => formatTime(iso(ms));
  let lookupsLeft = ENERGY_MAX_LOOKUPS;

  for (const { address } of watched.filter((wallet) => wallet.lendsEnergy)) {
    const before = previous?.energy?.[address];
    const covered = Math.max(followedByHand, Date.parse(before?.readTo ?? '') || 0);
    let readTo = covered;
    // What earlier checks left unread stays reported until the trace has been followed past it by hand.
    let unreadTo = Date.parse(before?.unreadTo ?? '') || 0;
    if (unreadTo <= followedByHand) unreadTo = 0;
    const said: string[] = [];
    try {
      const list = await reader.getEnergyDelegations(address, { since: covered + 1, max: ENERGY_MAX_ROWS });
      const given = [...list.delegations].sort((a, b) => b.timestamp - a.timestamp);

      // One lookup for each receiving wallet. Delegations to one wallet within the window of each other share it.
      const lookups: EnergyDelegation[][] = [];
      const latest = new Map<string, EnergyDelegation[]>();
      for (const delegation of given) {
        if (readAlready.has(delegation.to) || explained(delegation)) continue;
        const group = latest.get(delegation.to);
        if (group && group[group.length - 1].timestamp - delegation.timestamp <= ENERGY_WINDOW_MS) {
          group.push(delegation);
        } else {
          const fresh = [delegation];
          lookups.push(fresh);
          latest.set(delegation.to, fresh);
        }
      }

      // The newest come first, so what the cap leaves out is the oldest.
      const skipped: number[] = [];
      for (const group of lookups) {
        if (lookupsLeft <= 0) {
          skipped.push(...group.map((delegation) => delegation.timestamp));
          continue;
        }
        lookupsLeft -= 1;
        const moved = await reader.getUsdtTransfers(group[0].to, {
          direction: 'out',
          since: group[group.length - 1].timestamp,
          until: group[0].timestamp + ENERGY_WINDOW_MS,
          max: ENERGY_MAX_MOVES,
        });
        for (const move of moved) {
          // The latest delegation before the transfer is the one that paid for it.
          const used = group.find((delegation) => delegation.timestamp <= move.timestamp);
          if (!used || move.timestamp - used.timestamp > ENERGY_WINDOW_MS) continue;
          add({
            id: move.hash,
            hash: move.hash,
            time: iso(move.timestamp),
            from: move.from,
            to: move.to,
            amount: fromRaw(move.raw, move.decimals),
            token: 'USDT',
            // Not `drain`: the same wallet lends energy to wallets the trace does not tie to the group. A person decides.
            tag: 'move',
            discovered: true,
            note: `Moved ${Math.round((move.timestamp - used.timestamp) / 1000)} seconds after the energy wallet delegated energy.`,
          });
        }
      }

      // A delegation of the last few minutes may still be followed by a transfer, so it does not count as read yet.
      readTo = Math.max(covered, Math.min(given[0]?.timestamp ?? covered, now.getTime() - ENERGY_SETTLE_MS));
      if (skipped.length) {
        const [first, last] = [Math.min(...skipped), Math.max(...skipped)];
        said.push(
          `One check looks into at most ${ENERGY_MAX_LOOKUPS} wallets, the ones lent energy most recently. ` +
            `${skipped.length} earlier ${skipped.length === 1 ? 'delegation was' : 'delegations were'} left unread, made ${first === last ? `on ${at(first)}` : `between ${at(first)} and ${at(last)}`}.`,
        );
      }
      if (list.unreadUpTo !== undefined) {
        said.push(`Only its newest ${ENERGY_MAX_ROWS} transactions were read, so energy it delegated before ${at(list.unreadUpTo)} was ${skipped.length ? 'also ' : ''}left unread.`);
      }
      // Only what the next check will not come back to is left unread for good.
      const passedOver = skipped.filter((time) => time <= readTo);
      if (list.unreadUpTo !== undefined && readTo > covered) passedOver.push(Math.min(list.unreadUpTo, readTo));
      unreadTo = Math.max(unreadTo, ...passedOver);
    } catch (error) {
      // Nothing counts as read, so the next check starts from the same place. What was found before the failure stays.
      errors.push(problem(address, 'movements', error));
    }
    if (said.length === 0 && unreadTo) said.push(`Earlier checks left energy delegations unread, the latest on ${at(unreadTo)}.`);
    if (said.length) errors.push({ address, what: 'movements', kind: 'cap', message: said.join(' ') });
    energy[address] = { readTo: iso(readTo), ...(unreadTo ? { unreadTo: iso(unreadTo) } : {}) };
  }

  return {
    checkedAt: iso(now.getTime()),
    balances,
    discovered: [...discovered.values()].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)),
    errors,
    ...(Object.keys(energy).length ? { energy } : {}),
  };
}

/** The readers for other blockchains. One per blockchain the check can read. */
export interface OtherReaders {
  ethereum?: EthereumReader;
}

/**
 * The same check for the wallets on other blockchains that bridge.json marks `"watch": true`:
 * the USDT each holds, and USDT it has sent that the file does not list yet. Read-only.
 */
export async function refreshBridge(bridge: BridgeData, previous: Snapshot | null, readers: OtherReaders): Promise<Elsewhere> {
  const known = new Set(bridge.moves.map((move) => move.hash.toLowerCase()));
  const discovered = new Map<string, BridgeMove>();
  for (const move of previous?.elsewhere?.discovered ?? []) {
    if (!known.has(move.hash.toLowerCase())) discovered.set(move.hash.toLowerCase(), move);
  }
  const balances: Elsewhere['balances'] = {};
  const errors: OtherProblem[] = [];
  const watched = bridge.wallets.filter((wallet) => wallet.watch);
  const readerFor = (network: string) => (networkKey(network) === 'ethereum' ? readers.ethereum : undefined);
  const failed = (network: string, address: string, what: OtherProblem['what'], error: unknown): OtherProblem => {
    const kind = (error as { kind?: ProblemKind } | null)?.kind;
    return { network, address, what, message: error instanceof Error ? error.message : String(error), ...(kind && KINDS.includes(kind) ? { kind } : {}) };
  };

  // 1. Balances first, as on TRON: they are the figures that matter most.
  for (const wallet of watched) {
    const key = otherKey(wallet.network, wallet.address);
    try {
      const reader = readerFor(wallet.network);
      if (!reader) throw new Error(canRead(wallet.network) ? `No reader is set up for ${wallet.network}.` : `The check cannot read ${wallet.network}.`);
      balances[key] = { usdt: fromRaw(await reader.getUsdtBalance(wallet.address)) };
    } catch (error) {
      errors.push(failed(wallet.network, wallet.address, 'balance', error));
      // Keep the last good figure, marked with when it was read.
      const last = previous?.elsewhere?.balances[key];
      if (last && previous) balances[key] = { ...last, asOf: last.asOf ?? previous.checkedAt };
    }
  }

  // 2. USDT each watched wallet has sent since the latest transfer the file has for it.
  for (const wallet of watched) {
    const reader = readerFor(wallet.network);
    if (!reader) continue;
    const key = otherKey(wallet.network, wallet.address);
    const sentBefore = [...bridge.moves, ...discovered.values()].filter((move) => otherKey(move.network, move.from) === key).map((move) => Date.parse(move.time));
    const since = sentBefore.length ? Math.max(...sentBefore) : 0;
    try {
      for (const sent of await reader.getUsdtSent(wallet.address, { since, max: 50 })) {
        if (known.has(sent.hash.toLowerCase()) || discovered.has(sent.hash.toLowerCase())) continue;
        discovered.set(sent.hash.toLowerCase(), { network: wallet.network, hash: sent.hash, time: iso(sent.timestamp), from: sent.from, to: sent.to, amount: fromRaw(sent.raw), discovered: true });
      }
    } catch (error) {
      errors.push(failed(wallet.network, wallet.address, 'movements', error));
    }
  }

  return { balances, discovered: [...discovered.values()].sort((a, b) => a.time.localeCompare(b.time) || a.hash.localeCompare(b.hash)), errors };
}
