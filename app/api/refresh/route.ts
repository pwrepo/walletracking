import { connection } from 'next/server';
import savedSnapshot from '@/data/snapshot.json';
import savedTrace from '@/data/trace.json';
import { refreshTrace } from '@/lib/refresh';
import { TronGrid } from '@/lib/tron';
import type { Snapshot, Trace } from '@/lib/types';

// The host may end a request at this many seconds. A check stops itself well before that.
export const maxDuration = 60;
const TIME_BUDGET_MS = 40_000;

/** Repeat clicks inside this window get the last result instead of new requests to TronGrid. */
const MIN_GAP_MS = 20_000;
/** A shorter window after a check that could not read everything, so trying again is quick. */
const MIN_GAP_AFTER_PROBLEMS_MS = 5_000;
let last: { at: number; snapshot: Snapshot } | null = null;
let running: Promise<Snapshot> | null = null;

async function check(): Promise<Snapshot> {
  const reader = new TronGrid({ deadline: Date.now() + TIME_BUDGET_MS });
  const snapshot = await refreshTrace(savedTrace as unknown as Trace, last?.snapshot ?? (savedSnapshot as unknown as Snapshot), reader);
  // Shows up in the host's function logs. Addresses are public; no key is ever logged.
  for (const problem of snapshot.errors) console.warn(`[refresh] ${problem.address} ${problem.what ?? ''}: ${problem.message}`);
  return { ...snapshot, usingApiKey: reader.usesKey };
}

/**
 * GET /api/refresh: read-only check of the watched wallets.
 * It takes no input, so a caller cannot point it at other addresses or hosts.
 */
export async function GET() {
  await connection();
  if (last) {
    const gap = last.snapshot.errors.length ? MIN_GAP_AFTER_PROBLEMS_MS : MIN_GAP_MS;
    if (Date.now() - last.at < gap) return Response.json(last.snapshot);
  }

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
