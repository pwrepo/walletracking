import { connection } from 'next/server';
import savedSnapshot from '@/data/snapshot.json';
import savedTrace from '@/data/trace.json';
import { refreshTrace } from '@/lib/refresh';
import { TronGrid } from '@/lib/tron';
import type { Snapshot, Trace } from '@/lib/types';

// A check makes a couple of requests per watched wallet, spaced out for the public rate limit.
export const maxDuration = 60;

/** Repeat clicks inside this window get the last result instead of new requests to TronGrid. */
const MIN_GAP_MS = 20_000;
let last: { at: number; snapshot: Snapshot } | null = null;
let running: Promise<Snapshot> | null = null;

/**
 * GET /api/refresh: read-only check of the watched wallets.
 * It takes no input, so a caller cannot point it at other addresses or hosts.
 */
export async function GET() {
  await connection();
  if (last && Date.now() - last.at < MIN_GAP_MS) return Response.json(last.snapshot);

  try {
    running ??= refreshTrace(savedTrace as unknown as Trace, last?.snapshot ?? (savedSnapshot as unknown as Snapshot), new TronGrid());
    const snapshot = await running;
    last = { at: Date.now(), snapshot };
    return Response.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The check failed.';
    return Response.json({ error: message }, { status: 502 });
  } finally {
    running = null;
  }
}
