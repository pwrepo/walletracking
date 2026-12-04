import TraceApp from '@/components/TraceApp';
import savedSnapshot from '@/data/snapshot.json';
import savedTrace from '@/data/trace.json';
import type { Snapshot, Trace } from '@/lib/types';

export default function Page() {
  // The saved files render straight away. "Check wallets now" then reads the chain live.
  return <TraceApp trace={savedTrace as unknown as Trace} snapshot={savedSnapshot as unknown as Snapshot} />;
}
