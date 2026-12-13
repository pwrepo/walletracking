import { connection } from 'next/server';
import savedBridge from '@/data/bridge.json';
import savedSnapshot from '@/data/snapshot.json';
import savedTrace from '@/data/trace.json';
import { EthereumApi } from '@/lib/ethereum';
import { refreshBridge, refreshTrace } from '@/lib/refresh';
import { TronGrid } from '@/lib/tron';
import type { BridgeData, Snapshot, Trace } from '@/lib/types';

// The host may end a request at this many seconds. A check stops itself well before that.
// A normal check takes 20 to 30 seconds. The rest is room to pause when TronGrid says to slow down.
export const maxDuration = 100;
const TIME_BUDGET_MS = 75_000;

/** Repeat clicks inside this window get the last result instead of new requests to TronGrid. */
const MIN_GAP_MS = 20_000;
/** A shorter window after a check that could not read everything, so trying again is quick. */
const MIN_GAP_AFTER_PROBLEMS_MS = 5_000;
/** A longer one after TronGrid limited the check: asking again at once would keep its block in place. */
const MIN_GAP_AFTER_LIMIT_MS = 45_000;
let last: { at: number; snapshot: Snapshot } | null = null;
let running: Promise<Snapshot> | null = null;

function gapAfter(snapshot: Snapshot): number {
  if (snapshot.errors.some((problem) => problem.kind === 'rate-limit')) return MIN_GAP_AFTER_LIMIT_MS;
  // A cap is the check keeping itself small, not a read that failed: trying again at once would change nothing.
  return snapshot.errors.some((problem) => problem.kind !== 'cap') ? MIN_GAP_AFTER_PROBLEMS_MS : MIN_GAP_MS;
}

async function check(): Promise<Snapshot> {
  const startedAt = Date.now();
  const reader = new TronGrid({ deadline: startedAt + TIME_BUDGET_MS });
  const previous = last?.snapshot ?? (savedSnapshot as unknown as Snapshot);
  // Wallets on other blockchains are read from another service, so the two parts run side by side.
  const [snapshot, elsewhere] = await Promise.all([
    refreshTrace(savedTrace as unknown as Trace, previous, reader),
    refreshBridge(savedBridge as unknown as BridgeData, previous, { ethereum: new EthereumApi({ deadline: startedAt + TIME_BUDGET_MS }) }),
  ]);
  const { notes, ...stats } = reader.stats;
  const tookMs = Date.now() - startedAt;

  // These lines show up in the host's function logs. Addresses are public. The key is never logged, only whether one is set.
  const key = reader.usesKey ? (reader.keyLooksRight ? 'set' : 'set, but not shaped like a TronGrid key') : 'not set';
  console.log(
    `[refresh] ${snapshot.errors.some((problem) => problem.kind !== 'cap') ? 'incomplete' : 'complete'} in ${(tookMs / 1000).toFixed(1)} s: ` +
      `${stats.requests} requests sent, ${stats.answered} answered, ${stats.limited} limited, ${stats.notSent} not sent, ` +
      `paused ${(stats.waitedMs / 1000).toFixed(0)} s, pace ${stats.intervalMs} ms, key ${key}`,
  );
  for (const note of notes) console.warn(`[refresh] ${note}`);
  for (const problem of snapshot.errors) console.warn(`[refresh] ${problem.address} ${problem.what ?? ''}: ${problem.message}`);
  for (const problem of elsewhere.errors) console.warn(`[refresh] ${problem.network} ${problem.address} ${problem.what ?? ''}: ${problem.message}`);
  return { ...snapshot, elsewhere, usingApiKey: reader.usesKey, keyLooksRight: reader.keyLooksRight, stats: { ...stats, tookMs } };
}

/**
 * GET /api/refresh: read-only check of the watched wallets, on TRON and on the blockchains funds were bridged to.
 * It takes no input, so a caller cannot point it at other addresses or hosts.
 */
export async function GET() {
  await connection();
  if (last && Date.now() - last.at < gapAfter(last.snapshot)) return Response.json(last.snapshot);

  try {
    running ??= check();
    const snapshot = await running;
    last = { at: Date.now(), snapshot };
    return Response.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The check failed.';
    console.error(`[refresh] failed: ${message}`);
    return Response.json({ error: message }, { status: 502 });
  } finally {
    running = null;
  }
}
